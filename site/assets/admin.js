/* Espace admin : journée au local, réservations, inventaire, budget */
(function () {
  'use strict';
  var B = window.BDS, D = B.date, $ = B.$, $$ = B.$$, esc = B.esc;
  var main = $('[data-main]');
  var gate = $('[data-gate]');
  var shell = $('[data-shell]');
  var mqM = window.matchMedia('(max-width: 760px)');
  var STATES = ['Très bon', 'Bon', 'Correct', 'Mauvais', 'À réparer'];
  var st = { view: 'day', date: null, day: null, settings: null, list: null, q: '', status: '', tabM: 'retraits', confirmCancel: null };

  // ---------------------------------------------------------------- accès
  function start() {
    var s = B.session.get();
    if (!s) return showGate('login');
    if (!s.isAdmin) return showGate('denied');
    gate.hidden = true;
    shell.hidden = false;
    $('[data-me-email]').textContent = s.email;
    $('[data-me-initials]').textContent = B.initials(s.email.split('@')[0].replace(/[._-]+/g, ' '));
    var hadSoles = !!st.soles;
    loadSoles().then(function () { if (!hadSoles && st.view === 'day' && st.day && !busyEditing()) renderDay(); });
    if (!cache.list) fetchList().catch(noop); // la liste arrive pendant que la journée se charge
    if (!cache.budget) fetchBudget().catch(noop);
    B.settings().then(function (x) { st.settings = x; }).catch(function () {}).then(function () {
      st.date = st.date || defaultDay();
      go(st.view);
    });
  }

  function showGate(kind) {
    shell.hidden = true;
    gate.hidden = false;
    if (kind === 'denied') {
      var s = B.session.get();
      gate.innerHTML = '<div class="card card-lift"><div class="step-head"><span class="step-num" style="background:var(--amber-bg);color:var(--amber)">' + B.icon('lock', 16) +
        '</span><div class="step-titles"><h2>Espace réservé aux admins</h2><p>' + esc(s.email) + ' n’est pas dans la liste des admins du BDS (onglet Paramètres du Sheet).</p></div></div>' +
        '<div class="step-body" style="flex-direction:row;flex-wrap:wrap;gap:10px"><button type="button" class="btn btn-dark" data-logout>Changer d’adresse</button><a class="btn btn-light" href="index.html">Retour au site</a></div></div>';
      return;
    }
    gate.innerHTML = '<a class="logo" href="index.html" style="margin-bottom:28px"><img src="assets/logo-bds.png" alt="" width="48" height="52"><span class="logo-text"><span class="logo-title">Espace admin</span><span class="logo-sub">Pôle montagne · BDS Polytech Nice</span></span></a>' +
      '<div class="card card-lift"><div class="step-head"><span class="step-num" style="background:var(--acc);color:var(--ink)">' + B.icon('lock', 16) +
      '</span><div class="step-titles"><h2>Connexion admin</h2><p>Un code à 6 chiffres arrive par mail.</p></div></div><div class="step-body" data-login></div></div>';
    B.mountLogin($('[data-login]', gate), { onLogin: start, label: 'Ton adresse mail', placeholder: 'ton.adresse@gmail.com', hint: 'Seules les adresses inscrites comme admins dans le Sheet peuvent entrer.' });
  }

  // ---------------------------------------------------------------- navigation
  function defaultDay() {
    var t = D.today();
    var slots = (st.settings && st.settings.slots) || [];
    if (!slots.length || B.slots.isSlotDay(t, slots)) return t;
    for (var i = 1; i <= 7; i++) { var d = D.add(t, i); if (B.slots.isSlotDay(d, slots)) return d; }
    return t;
  }
  function stepDay(dir, from) {
    var slots = (st.settings && st.settings.slots) || [];
    var d = from || st.date;
    for (var i = 1; i <= 14; i++) {
      var x = D.add(d, dir * i);
      if (!slots.length || B.slots.isSlotDay(x, slots)) return x;
    }
    return D.add(d, dir);
  }
  function go(view) {
    st.view = view;
    $$('[data-view]').forEach(function (b) {
      var on = b.getAttribute('data-view') === view;
      if (b.closest('.admin-nav')) { if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
      else b.setAttribute('aria-pressed', String(on));
    });
    if (view === 'day' || view === 'stock') loadDay();
    else if (view === 'budget') loadBudget();
    else loadList();
  }

  function loading(msg) { main.innerHTML = '<p class="muted" style="padding:24px 0">' + esc(msg || 'Chargement…') + '</p>'; }
  function failed(e, retry) {
    main.innerHTML = '<div class="empty">' + B.icon('alert', 26) + '<h3>Impossible de charger</h3><p>' + esc(e.message) + '</p><button type="button" class="btn btn-dark" data-retry="' + retry + '">Réessayer</button></div>';
  }
  function handleAuth(e) {
    if (e.code === 'session') { start(); return true; }
    if (e.code === 'interdit') { showGate('denied'); return true; }
    return false;
  }

  // ---------------------------------------------------------------- données en mémoire
  // Tout l'espace admin est chargé dès l'arrivée (journée, créneaux voisins, liste des réservations) et gardé en
  // mémoire : une vue déjà chargée s'affiche tout de suite, puis se met à jour en arrière-plan si les données ont
  // changé. Après une action (sortie, retour, modification…), la mémoire est vidée et la vue se recharge.
  var cache = { days: {}, list: null, budget: null };
  var pending = { days: {}, list: null, budget: null }; // un même appel n'est jamais lancé deux fois en même temps
  var FRESH_MS = 15000;                  // une vue chargée il y a moins de 15 s ne se recharge pas
  function noop() {}
  function once(slot, key, run) {
    if (slot[key]) return slot[key];
    var p = run().then(function (v) { delete slot[key]; return v; }, function (e) { delete slot[key]; throw e; });
    slot[key] = p;
    return p;
  }
  function fetchDay(date) {
    var k = D.ymd(date);
    return once(pending.days, k, function () {
      return B.api('admin.day', { date: k }).then(function (d) {
        cache.days[k] = { d: d, sig: JSON.stringify(d), t: Date.now() };
        return d;
      });
    });
  }
  function fetchList() {
    return once(pending, 'list', function () {
      return B.api('admin.list', {}).then(function (d) {
        cache.list = { d: d.reservations, sig: JSON.stringify(d.reservations), t: Date.now() };
        return d.reservations;
      });
    });
  }
  function fetchBudget() {
    return once(pending, 'budget', function () {
      return B.api('admin.budget', {}).then(function (d) {
        cache.budget = { d: d, sig: JSON.stringify(d), t: Date.now() };
        return d;
      });
    });
  }
  function isFresh(hit) { return !!hit && Date.now() - hit.t < FRESH_MS; }
  function invalidate() { cache.days = {}; cache.list = null; cache.budget = null; } // un paiement change aussi le budget
  /** Un champ de la page est en cours de saisie : on ne redessine pas sous les doigts. */
  function busyEditing() {
    var a = document.activeElement;
    return !!a && main.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && !a.hasAttribute('data-q') && !a.hasAttribute('data-day-pick');
  }
  /** Créneaux voisins et liste des réservations chargés d'avance : le clic suivant s'affiche tout de suite. */
  function prefetch() {
    [stepDay(1), stepDay(-1)].forEach(function (d) { if (!cache.days[D.ymd(d)]) fetchDay(d).catch(noop); });
    if (!cache.list) fetchList().catch(noop);
  }

  // ---------------------------------------------------------------- journée
  function showDay(d) {
    st.day = d;
    if (d.sheetUrl) $$('[data-sheet]').forEach(function (a) { a.href = d.sheetUrl; a.hidden = false; });
    if (st.view === 'stock') renderStock(); else renderDay();
  }
  function loadDay(quiet) {
    var k = D.ymd(st.date);
    var hit = cache.days[k];
    if (hit) showDay(hit.d);
    else if (!quiet) loading('Chargement de la journée…');
    if (isFresh(hit)) { prefetch(); return Promise.resolve(); }
    return Promise.all([fetchDay(st.date), loadSoles()]).then(function () {
      if (D.ymd(st.date) !== k || (st.view !== 'day' && st.view !== 'stock')) return; // on est passé ailleurs entre-temps
      var fresh = cache.days[k];
      if (!hit || fresh.sig !== hit.sig) {
        if (busyEditing()) st.day = fresh.d; else showDay(fresh.d);
      }
      prefetch();
    }).catch(function (e) { if (!handleAuth(e) && !hit) failed(e, 'day'); });
  }

  /** Lien WhatsApp d'un numéro français (06…, +33 6…, 0033 6…) ou international (+…). */
  function waLink(phone) {
    var t = String(phone || '').trim();
    var d = t.replace(/\D/g, '');
    if (/^00/.test(d)) d = d.slice(2);
    else if (t.charAt(0) !== '+' && /^0\d{9}$/.test(d)) d = '33' + d.slice(1);
    return d.length >= 9 ? 'https://wa.me/' + d : '';
  }
  function person(r) {
    var contact = [r.email, r.phone].filter(Boolean).join(' · ');
    var wa = waLink(r.phone);
    return '<div class="person"><span class="circle">' + esc(B.initials(r.name)) + '</span><span class="person-text"><strong>' + esc(r.name) + '</strong><span title="' +
      esc(contact) + '">' + esc(contact) + '</span>' + (wa ? '<a class="wa-link" href="' + esc(wa) + '" target="_blank" rel="noopener">Écrire sur WhatsApp</a>' : '') +
      '</span></div>';
  }
  function chips(r) {
    return '<div class="chips">' + r.items.map(function (l) {
      var txt = (l.name && l.name !== l.categoryLabel ? l.name : l.categoryLabel) + (l.sizeLabel ? ' ' + l.sizeLabel.replace('Pointure ', 'P. ').replace('Taille ', '') : '');
      return '<span class="ichip" title="' + esc(l.id) + '">' + B.icon(B.catIcon(l.category), 14) + esc(txt) + '</span>';
    }).join('') + '</div>';
  }
  function skiLines(r) { return r.items.filter(function (l) { return l.category === 'skis'; }); }

  // ---------------------------------------------------------------- DIN conseillé (ISO 11088)
  // Tableau de réglage ISO 11088 des manuels techniques Marker 2017/18 (§ 11.1) et Armada 2022/23 (p. 68-69) :
  // mêmes valeurs dans les deux. Limité aux lignes H à O et aux semelles de 251 à 350 mm, le cas des étudiants et des
  // chaussures du pôle. Hors de ce domaine, le site ne propose rien : on règle avec le tableau papier.
  var DIN_CODES = ['H', 'I', 'J', 'K', 'L', 'M', 'N', 'O'];
  var DIN_WEIGHTS = ['42-48 kg', '49-57 kg', '58-66 kg', '67-78 kg', '79-94 kg', '95 kg et plus', '', ''];
  var DIN_HEIGHTS = ['148 cm et moins', '149-157 cm', '158-166 cm', '167-178 cm', '179-194 cm', '195 cm et plus', '', ''];
  var DIN_COLS = [[251, 270], [271, 290], [291, 310], [311, 330], [331, 350]];
  var DIN_TABLE = {
    H: [3.5, 3, 3, 2.75, 2.5],
    I: [4.5, 4, 3.5, 3.5, 3],
    J: [5.5, 5, 4.5, 4, 3.5],
    K: [6.5, 6, 5.5, 5, 4.5],
    L: [7.5, 7, 6.5, 6, 5.5],
    M: [null, 8.5, 8, 7, 6.5],
    N: [null, 10, 9.5, 8.5, 8],
    O: [null, 11.5, 11, 10, 9.5]
  };
  var DIN_TYPES = { debutant: 0, intermediaire: 1, confirme: 2 }; // types 1, 2 et 3 : 0, 1 ou 2 lignes plus bas
  var DIN_TYPE_INFO = [
    { label: 'Type 1 · débutant', shift: 'ligne de base', text: 'Skie prudemment, à vitesse modérée, sur des pistes faciles à moyennes. Réglage plus bas : la fixation déclenche plus facilement. À choisir aussi en cas de doute pour un débutant.' },
    { label: 'Type 2 · intermédiaire', shift: '1 ligne plus bas', text: 'Skie à des vitesses variées, sur tous les terrains, pistes difficiles comprises. Tous ceux qui ne sont ni type 1 ni type 3.' },
    { label: 'Type 3 · confirmé', shift: '2 lignes plus bas', text: 'Skie de façon engagée, vite, sur des pentes raides. Réglage plus haut : la fixation déchausse moins, mais déclenche moins facilement en cas de chute.' }
  ];
  function dinNum(v) { return String(v).replace('.', ','); }
  function weightCode(kg) { return kg < 42 ? -1 : kg < 49 ? 0 : kg < 58 ? 1 : kg < 67 ? 2 : kg < 79 ? 3 : kg < 95 ? 4 : 5; }
  function heightCode(cm) { return cm < 149 ? 0 : cm < 158 ? 1 : cm < 167 ? 2 : cm < 179 ? 3 : cm < 195 ? 4 : 5; }
  /**
   * Calcul du DIN de départ : o = { weight, height, type (0, 1, 2), older (moins de 10 ans ou 50 ans et plus), sole, boot }.
   * Renvoie { value, code, idx, wc, hc, base, col, steps } ou { reason } (donnée manquante ou hors du tableau simplifié).
   */
  function dinCompute(o) {
    var w = Number(String(o.weight || '').replace(',', '.')), h = Number(String(o.height || '').replace(',', '.'));
    var raw = String(o.sole === undefined || o.sole === null ? '' : o.sole).trim();
    var bootTxt = o.boot ? ' de ' + o.boot : '';
    if (!w || !h) return { reason: 'taille et poids à demander' };
    if (o.type === undefined || o.type === null) return { reason: 'niveau à demander' };
    if (!raw) return { reason: 'semelle' + bootTxt + ' inconnue' + (o.mondopoint ? ' (coque ' + o.mondopoint + ')' : '') + ' : relève-la sur le talon' };
    var mm = (raw.match(/\d{3}/g) || []).map(Number);
    if (!mm.length) return { reason: 'semelle' + bootTxt + ' illisible (« ' + raw + ' ») : relève-la sur le talon' };
    var cols = mm.map(function (x) { for (var i = 0; i < DIN_COLS.length; i++) if (x >= DIN_COLS[i][0] && x <= DIN_COLS[i][1]) return i; return -1; });
    if (cols.some(function (c) { return c < 0; })) return { reason: 'semelle de ' + raw + ' mm hors du tableau simplifié (251 à 350 mm) : tableau papier' };
    if (cols.some(function (c) { return c !== cols[0]; })) return { reason: 'semelle' + bootTxt + ' imprécise (' + raw + ' mm, à cheval sur deux colonnes) : relève-la sur le talon' };
    var wc = weightCode(w), hc = heightCode(h);
    if (wc < 0) return { reason: 'moins de 42 kg : hors du tableau simplifié, tableau papier' };
    var base = Math.min(wc, hc);
    var idx = base + o.type - (o.older ? 1 : 0);
    if (idx < 0) return { reason: 'ligne G ou plus haut : hors du tableau simplifié, tableau papier' };
    var code = DIN_CODES[idx];
    var row = DIN_TABLE[code];
    var col = cols[0];
    var value = row[col], note = '';
    if (value === null) { // case vide : on prend la valeur la plus proche sur la même ligne (règle du tableau)
      for (var d = 1; d < DIN_COLS.length && value === null; d++) {
        if (row[col + d] !== undefined && row[col + d] !== null) value = row[col + d];
        else if (row[col - d] !== undefined && row[col - d] !== null) value = row[col - d];
      }
      note = 'case vide du tableau : valeur la plus proche sur la ligne';
    }
    var t = DIN_TYPE_INFO[o.type];
    var afterType = DIN_CODES[base + o.type];
    return {
      value: value, code: code, idx: idx, wc: wc, hc: hc, base: base, col: col,
      steps: [w + ' kg → ' + DIN_CODES[wc], h + ' cm → ' + DIN_CODES[hc],
        (wc === hc ? 'même ligne : ' : 'ligne la plus haute des deux : ') + DIN_CODES[base],
        t.label.replace(' · ', ', ') + ' : ' + t.shift + (o.type ? ' → ' + afterType : ''),
        o.older ? 'moins de 10 ans ou 50 ans et plus : 1 ligne plus haut → ' + code : 'âge entre 10 et 49 ans : pas de changement',
        'semelle ' + raw + ' mm' + (o.boot ? ' (' + o.boot + ')' : '') + ' → colonne ' + DIN_COLS[col][0] + '-' + DIN_COLS[col][1]].concat(note ? [note] : [])
    };
  }
  /** Données de calcul d'une réservation : mesures, type d'après le niveau, chaussures du pôle et leur semelle. */
  function dinInput(r, soles) {
    var boots = r.items.filter(function (l) { return l.category === 'chaussures'; });
    var boot = boots.length === 1 ? boots[0] : null;
    var info = boot && soles ? soles[boot.id] : null;
    return {
      weight: r.weight, height: r.height, type: DIN_TYPES[B.norm(r.level)], older: false,
      boot: boot ? boot.id : '', sole: info ? info.sole : '', mondopoint: info ? info.mondopoint : '', boots: boots
    };
  }
  /** DIN conseillé pour une réservation d'une personne. Jamais enregistré sans un clic. */
  function dinAdvice(r, soles) {
    var skis = skiLines(r);
    var inp = dinInput(r, soles);
    if (skis.length !== 1) return { reason: 'plusieurs paires de skis : à calculer par personne' };
    if (inp.boots.length !== 1) return { reason: inp.boots.length ? 'plusieurs paires de chaussures : à calculer par personne' : 'pas de chaussures du pôle : semelle à relever' };
    if (!soles) return { reason: 'semelles en cours de chargement' };
    var a = dinCompute(inp);
    if (a.steps) a.steps.splice(4, 1, 'âge entre 10 et 49 ans supposé (sinon une ligne plus haut)');
    return a;
  }
  B.dinAdvice = dinAdvice; // pour les tests
  B.dinCompute = dinCompute;
  function calcBtn(r, item) {
    return '<button type="button" class="link-btn din-calc-btn" data-din-calc="' + esc(r.numero) + '"' + (item ? ' data-din-calc-item="' + esc(item) + '"' : '') +
      '>' + B.icon('sliders', 13) + 'Calculer à la main</button>';
  }
  function adviceLine(r) {
    var multi = skiLines(r).length > 1;
    var a = dinAdvice(r, st.soles);
    var calc = multi ? '' : ' ' + calcBtn(r);
    if (a.value === undefined) return '<span class="din-advice muted">DIN conseillé : ' + esc(a.reason) + '.' + calc + '</span>';
    return '<span class="din-advice">DIN conseillé : <strong>' + dinNum(a.value) + '</strong> <button type="button" class="link-btn" data-din-use="' + esc(r.numero) +
      '" data-din-value="' + dinNum(a.value) + '">Utiliser</button>' + calc + '</span>';
  }
  /** « 179 cm · 66 kg · Intermédiaire », avec des « ? » pour ce qui manque (réservation entrée à la main). */
  function measures(r) {
    return [r.height ? r.height + ' cm' : 'taille ?', r.weight ? r.weight + ' kg' : 'poids ?', r.level || 'niveau ?'].join(' · ');
  }
  /** Un champ DIN par réservation, ou un par paire de skis quand il y en a plusieurs (groupe). */
  function dinInputs(r, ph) {
    var skis = skiLines(r);
    if (skis.length <= 1) {
      return '<label class="din-field">DIN <input inputmode="decimal" value="' + esc((skis[0] || {}).din || '') + '" placeholder="' + ph + '" data-din="' + esc(r.numero) +
        '" aria-label="Réglage DIN pour ' + esc(r.name) + '"></label>';
    }
    return skis.map(function (l) {
      var tag = l.id + (l.sizeLabel ? ' · ' + l.sizeLabel : '');
      return '<span class="din-row"><label class="din-field"><span class="din-ski">' + esc(tag) + '</span>DIN <input inputmode="decimal" value="' + esc(l.din || '') + '" placeholder="' + ph +
        '" data-din="' + esc(r.numero) + '" data-din-item="' + esc(l.id) + '" aria-label="Réglage DIN des skis ' + esc(tag) + '"></label>' + calcBtn(r, l.id) + '</span>';
    }).join('');
  }
  function regBlock(r) {
    if (!skiLines(r).length) return '<span class="muted" style="font-size:13px">Pas de skis</span>';
    var missing = !r.height || !r.weight ? '<span class="hint">Taille et poids à demander au retrait</span>' : '';
    return '<div class="reg"><span class="reg-text">' + esc(measures(r)) + '</span>' + missing + dinInputs(r, 'à régler') + adviceLine(r) + '</div>';
  }
  /** Semelles des chaussures (onglet Chaussures), lues dans le catalogue public : le calcul du DIN en a besoin. */
  function loadSoles() {
    if (st.soles) return Promise.resolve(st.soles);
    return B.api('catalogue', {}, { method: 'GET' }).then(function (d) {
      var map = {};
      d.items.forEach(function (it) { if (it.category === 'chaussures') map[it.id] = { sole: it.sole || '', mondopoint: it.mondopoint || '' }; });
      st.soles = map;
      return map;
    }).catch(function () { return null; });
  }
  /** « R0003 · Sam. 30 janv. – mar. 2 févr. · 4 jours · retour jeu. 4 févr. » */
  function resaMeta(r, kind) {
    var s = D.parse(r.start), e = D.parse(r.end);
    var other = kind === 'retour'
      ? 'retrait ' + (r.pickupByAppointment ? 'sur rendez-vous' : r.pickup ? D.short(D.parse(r.pickup)).toLowerCase() : '?')
      : 'retour ' + (r.due ? D.short(D.parse(r.due)).toLowerCase() : '?');
    return '<p class="resa-meta"><strong>' + esc(r.numero) + '</strong> · ' + esc(s && e ? D.range(s, e) : '') + ' · ' + esc(D.days(r.days || 0)) + ' · ' + esc(other) + '</p>';
  }
  function editable(r) { return r.status === 'Confirmée' || r.status === 'Sortie'; }
  function viewBtn(r) {
    return '<span class="resa-links"><button type="button" class="link-btn view-btn" data-view-resa="' + esc(r.numero) + '">' + B.icon('expand', 14) + 'Voir en grand</button>' +
      (editable(r) ? '<button type="button" class="link-btn view-btn" data-edit-resa="' + esc(r.numero) + '">' + B.icon('wrench', 14) + 'Modifier</button>' : '') + '</span>';
  }
  function payCell(r) {
    if (!r.total) return '<span class="tag tag-ok">Gratuit</span>';
    if (r.paid) return '<span class="tag tag-ok">' + B.icon('check', 13, { sw: 2.4 }) + 'Payé' + (r.payment === 'HelloAsso' ? ' en ligne' : '') + '</span>';
    return '<button type="button" class="btn btn-light btn-sm" data-cash="' + esc(r.numero) + '">' + B.icon('euro', 15) + 'Encaisser ' + r.total + ' €</button>';
  }
  function noteLine(r) {
    return r.notes ? '<p class="hint" style="margin-top:6px;max-width:260px">' + esc(r.notes) + '</p>' : '';
  }
  function retraitAction(r) {
    if (r.status === 'Sortie') return '<span class="done-note">' + B.icon('check', 15, { sw: 2.2 }) + 'Sorti</span>';
    return '<span class="row-actions"><button type="button" class="btn btn-ghost btn-sm" data-remind="' + esc(r.numero) + '" data-kind="retrait" title="Renvoyer le rappel de retrait">' + B.icon('send', 15) +
      '</button><button type="button" class="btn btn-dark btn-sm" data-out="' + esc(r.numero) + '">' + B.icon('out', 15) + 'Marquer sorti</button></span>';
  }
  function dueCell(r) {
    var due = D.parse(r.due);
    if (r.late || (r.status === 'Sortie' && due < D.today() && due < st.date)) return '<span class="tag tag-warn">En retard · prévu le ' + esc(D.short(due).toLowerCase()) + '</span>';
    if (D.same(due, st.date)) return '<span class="tag">Prévu ce jour</span>';
    return '<span class="tag">' + esc(D.short(due)) + '</span>';
  }
  function stateSelect(r) {
    if (r.status === 'Rendue') {
      var st0 = (r.items[0] || {}).returnState || '';
      return '<span class="done-note">' + esc(st0 || '—') + '</span>';
    }
    return '<select class="mini-select" data-state="' + esc(r.numero) + '" aria-label="État au retour">' +
      STATES.map(function (s) { return '<option' + (s === 'Bon' ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select>';
  }
  function retourAction(r) {
    if (r.status === 'Rendue') return '<span class="done-note">' + B.icon('check', 15, { sw: 2.2 }) + 'Rendu</span>';
    var late = r.late;
    return '<span class="row-actions"><button type="button" class="btn btn-' + (late ? 'light' : 'ghost') + ' btn-sm" data-remind="' + esc(r.numero) + '" data-kind="retour" title="Envoyer un rappel par mail">' +
      B.icon('send', 15) + (late ? 'Relancer' : '') + '</button><button type="button" class="btn btn-dark btn-sm" data-back="' + esc(r.numero) + '">' + B.icon('return', 15) + 'Marquer rendu</button></span>';
  }

  function retoursList() {
    var d = st.day;
    var seen = {};
    return d.retours.concat(d.late).filter(function (r) { if (seen[r.numero]) return false; seen[r.numero] = true; return true; })
      .sort(function (a, b) { return (b.late ? 1 : 0) - (a.late ? 1 : 0); });
  }

  function renderDay() {
    var d = st.day;
    var slotTxt = d.slot ? 'Créneau au local · ' + D.hours(d.slot) : 'Pas de créneau ce jour-là';
    var retours = retoursList();
    var toOut = d.retraits.filter(function (r) { return r.status === 'Confirmée'; }).length;
    var toBack = retours.filter(function (r) { return r.status === 'Sortie'; }).length;
    var isToday = D.same(st.date, D.today());
    var head = '<div class="admin-top"><div><p class="eyebrow">' + esc(slotTxt) + '</p><h1>' + esc(d.label) + (isToday ? ' <span class="tag tag-acc" style="vertical-align:middle;font-size:13px">Aujourd’hui</span>' : '') + '</h1>' +
      '<p class="sub">' + B.plural(d.retraits.length, 'retrait', 'retraits') + ' · ' + B.plural(d.retours.length, 'retour', 'retours') + (d.late.length ? ' · ' + B.plural(d.late.length, 'retard', 'retards') : '') + '</p></div>' +
      '<div class="admin-tools"><div class="day-nav"><button type="button" class="icon-btn" data-day="-1" aria-label="Créneau précédent">' + B.icon('chev-left', 18) + '</button>' +
      '<label class="sr-only" for="day-pick">Choisir un jour</label><input id="day-pick" type="date" class="select-pill" style="padding-right:12px;background-image:none" value="' + D.ymd(st.date) + '" data-day-pick>' +
      '<button type="button" class="icon-btn" data-day="1" aria-label="Créneau suivant">' + B.icon('chev-right', 18) + '</button></div>' +
      (isToday ? '' : '<button type="button" class="btn btn-light" data-today>Aujourd’hui</button>') +
      '<button type="button" class="btn btn-light" data-din-calc-open>' + B.icon('sliders', 16) + 'Calculateur DIN</button>' +
      '<button type="button" class="btn btn-dark" data-new>' + B.icon('plus', 16, { sw: 2 }) + 'Nouvelle réservation</button></div></div>';
    var kpi = function (cls, icon, label, value, sub) {
      return '<div class="kpi ' + cls + '"><div class="kpi-head"><span>' + esc(label) + '</span><span class="circle">' + B.icon(icon, 17) + '</span></div><div><p class="kpi-value">' + value + '</p><p class="kpi-sub">' + esc(sub) + '</p></div></div>';
    };
    var kpis = '<div class="kpis">' +
      kpi('', 'out', 'À sortir', toOut, 'sur ' + B.plural(d.retraits.length, 'retrait', 'retraits')) +
      kpi('', 'return', 'À rendre', toBack, 'sur ' + B.plural(retours.length, 'retour', 'retours')) +
      kpi((d.late.length ? 'warn ' : '') + 'hide-m', 'alert', 'En retard', d.late.length, d.late.length ? 'à relancer' : 'aucun retard') +
      kpi('', 'euro', 'À encaisser', d.toCash.total + ' €', B.plural(d.toCash.count, 'réservation', 'réservations')) + '</div>';
    var late = d.late.length ? '<p class="late-banner">' + B.icon('alert', 18) + '<span><strong>' + B.plural(d.late.length, 'retour', 'retours') + ' en retard</strong> : ' +
      esc(d.late.map(function (r) { return r.name; }).join(', ')) + '. Relance depuis l’onglet Retours.</span></p>' : '';

    var rows1 = d.retraits.map(function (r) {
      return '<tr><td>' + person(r) + resaMeta(r, 'retrait') + noteLine(r) + viewBtn(r) + '</td><td>' + chips(r) + (r.pickupByAppointment ? '<span class="tag" style="margin-top:8px">Sur rendez-vous</span>' : '') + '</td><td>' + regBlock(r) + '</td><td>' + payCell(r) + '</td><td>' + retraitAction(r) + '</td></tr>';
    }).join('') || '<tr class="empty-row"><td colspan="5">Aucun retrait prévu ce jour-là.</td></tr>';
    var rows2 = retours.map(function (r) {
      return '<tr><td>' + person(r) + resaMeta(r, 'retour') + viewBtn(r) + '</td><td>' + chips(r) + '</td><td>' + dueCell(r) + (r.paid || !r.total ? '' : '<div style="margin-top:8px">' + payCell(r) + '</div>') + '</td><td>' + stateSelect(r) + '</td><td>' + retourAction(r) + '</td></tr>';
    }).join('') || '<tr class="empty-row"><td colspan="5">Aucun retour prévu ce jour-là.</td></tr>';

    var panel = function (title, count, cols, rows) {
      return '<section class="panel day-panel"><div class="panel-head"><h2>' + title + ' <span class="tag">' + count + '</span></h2></div><div class="table-wrap"><table class="table"><thead><tr>' +
        cols.map(function (c) { return '<th scope="col">' + c + '</th>'; }).join('') + '</tr></thead><tbody>' + rows + '</tbody></table></div></section>';
    };

    // cartes pour téléphone
    var cardsM = (st.tabM === 'retraits' ? d.retraits : retours).map(function (r) {
      var done = st.tabM === 'retraits' ? r.status === 'Sortie' : r.status === 'Rendue';
      var kind = st.tabM === 'retraits' ? 'retrait' : 'retour';
      if (done) {
        return '<article class="acard done"><div class="acard-top">' + person(r) + '<span class="done-note">' + B.icon('check', 15, { sw: 2.2 }) + (st.tabM === 'retraits' ? 'Sorti' : 'Rendu') + '</span></div>' +
          resaMeta(r, kind) + viewBtn(r) + '</article>';
      }
      var body = st.tabM === 'retraits'
        ? (skiLines(r).length ? '<div class="acard-reg' + (skiLines(r).length > 1 ? ' multi' : '') + '"><span class="reg-text">' + esc(measures(r)) + '</span>' + dinInputs(r, '?') + adviceLine(r) + '</div>' : '') +
          '<div class="acard-tags">' + (r.paid ? '<span class="tag tag-ok">Payé</span>' : r.total ? '<span class="tag tag-warn">À encaisser · ' + r.total + ' €</span>' : '') +
          (r.pickupByAppointment ? '<span class="tag">Sur rendez-vous</span>' : '') + '</div>' + (r.notes ? '<p class="hint" style="margin-top:8px">' + esc(r.notes) + '</p>' : '') +
          '<div class="acard-actions">' + (!r.paid && r.total ? '<button type="button" class="btn btn-light" data-cash="' + esc(r.numero) + '">Encaisser</button>' : '') +
          '<button type="button" class="btn btn-dark" data-out="' + esc(r.numero) + '">Marquer sorti</button></div>'
        : '<div class="acard-tags">' + dueCell(r) + (!r.paid && r.total ? '<span class="tag tag-warn">À encaisser · ' + r.total + ' €</span>' : '') + '</div>' +
          '<div class="acard-reg"><span class="reg-text">État au retour</span>' + stateSelect(r) + '</div>' +
          '<div class="acard-actions"><button type="button" class="btn btn-light" data-remind="' + esc(r.numero) + '" data-kind="retour">' + (r.late ? 'Relancer' : 'Rappel') + '</button>' +
          '<button type="button" class="btn btn-dark" data-back="' + esc(r.numero) + '">Marquer rendu</button></div>';
      return '<article class="acard"><div class="acard-top">' + person(r) + '</div>' + resaMeta(r, kind) + viewBtn(r) + chips(r) + body + '</article>';
    }).join('') || '<p class="empty" style="margin:0;padding:28px 16px">' + (st.tabM === 'retraits' ? 'Aucun retrait ce jour-là.' : 'Aucun retour ce jour-là.') + '</p>';
    var segM = '<div class="seg admin-seg-m" role="tablist"><button type="button" role="tab" data-tab-m="retraits" aria-pressed="' + (st.tabM === 'retraits') + '">Retraits · ' + d.retraits.length +
      '</button><button type="button" role="tab" data-tab-m="retours" aria-pressed="' + (st.tabM === 'retours') + '">Retours · ' + retours.length + '</button></div>';

    main.innerHTML = head + kpis + late + segM + '<div class="admin-cards">' + cardsM + '</div>' +
      panel('Retraits', d.retraits.length, ['Étudiant', 'Matériel', 'Réglage des fixations', 'Paiement', ''], rows1) +
      panel('Retours', retours.length, ['Étudiant', 'Matériel', 'Retour prévu', 'État au retour', ''], rows2) +
      '<section class="pc-only"><div class="section-head"><h2>Stock ce jour-là</h2><button type="button" class="link-btn" data-view="stock" style="font-size:13px">Voir l’inventaire</button></div>' + stockCards() + '</section>';
  }

  function stockCards() {
    return '<ul class="inv">' + st.day.stock.map(function (c) {
      var pct = function (n) { return c.total ? (n / c.total * 100) + '%' : '0'; };
      return '<li><div class="inv-head"><span class="circle">' + B.icon(B.catIcon(c.category), 16) + '</span><strong>' + esc(c.label) + '</strong><span>' + c.total + '</span></div>' +
        '<div class="inv-bar" aria-hidden="true"><span style="width:' + pct(c.available) + ';background:var(--acc)"></span><span style="width:' + pct(c.reserved) + ';background:#C3C9D0"></span>' +
        '<span style="width:' + pct(c.out) + ';background:var(--ink)"></span></div>' +
        '<div class="inv-legend"><span><i class="dot" style="background:var(--acc)"></i>' + c.available + ' dispo</span><span><i class="dot" style="background:#C3C9D0"></i>' + c.reserved +
        ' à sortir</span><span><i class="dot" style="background:var(--ink)"></i>' + c.out + ' sorti' + (c.out > 1 ? 's' : '') + '</span></div></li>';
    }).join('') + '</ul>';
  }

  function renderStock() {
    var d = st.day;
    main.innerHTML = '<div class="admin-top"><div><p class="eyebrow">Inventaire</p><h1>Le matériel</h1><p class="sub">Situation du ' + esc(d.label.toLowerCase()) + '</p></div>' +
      '<div class="admin-tools">' + ($('[data-sheet]').hidden ? '' : '<a class="btn btn-light" href="' + esc($('[data-sheet]').href) + '" target="_blank" rel="noopener">' + B.icon('external', 16) + 'Modifier dans le Sheet</a>') + '</div></div>' +
      stockCards() +
      '<div class="notice">' + B.icon('info', 18) + '<span>Pour ajouter un article, changer un prix ou mettre du matériel hors service, modifie directement son onglet dans le Google Sheet. ' +
      'Un article en « Réservé » avec des dates de sortie et de retour est bloqué sur le site pendant ces dates (pratique pour le voyage au ski).</span></div>';
  }

  // ---------------------------------------------------------------- liste
  /** Recherche et filtre faits dans la page, sur la liste complète gardée en mémoire. */
  function filtered() {
    var q = B.norm(st.q);
    return (cache.list ? cache.list.d : []).filter(function (r) {
      if (st.status && r.status !== st.status) return false;
      if (!q) return true;
      var hay = [r.numero, r.name, r.email, r.phone].concat(r.items.map(function (i) { return i.id + ' ' + (i.label || ''); })).join(' ');
      return B.norm(hay).indexOf(q) >= 0;
    });
  }
  function showList() {
    var inp = $('[data-q]', main);
    var focused = inp && document.activeElement === inp ? inp.selectionStart : null;
    st.list = filtered();
    renderList();
    if (focused !== null) {
      var again = $('[data-q]', main);
      if (again) { again.focus(); try { again.setSelectionRange(focused, focused); } catch (err) { /* champ de recherche */ } }
    }
  }
  function loadList(quiet) {
    var hit = cache.list;
    if (hit) showList();
    else if (!quiet) loading('Chargement des réservations…');
    if (isFresh(hit)) return Promise.resolve();
    return fetchList().then(function () {
      if (st.view !== 'list') return;
      if (!hit || cache.list.sig !== hit.sig) { if (!busyEditing()) showList(); }
    }).catch(function (e) { if (!handleAuth(e) && !hit) failed(e, 'list'); });
  }

  function renderList() {
    var statuses = ['', 'Confirmée', 'Sortie', 'Rendue', 'Annulée'];
    var head = '<div class="admin-top"><div><p class="eyebrow">Toutes les réservations</p><h1>Réservations</h1><p class="sub">' + B.plural(st.list.length, 'réservation', 'réservations') + (st.list.length >= 300 ? ' (les 300 plus récentes)' : '') + '</p></div>' +
      '<div class="admin-tools"><label class="search-pill">' + B.icon('search', 17) + '<input type="search" placeholder="Nom, mail, n° ou article" value="' + esc(st.q) + '" data-q aria-label="Rechercher"></label>' +
      '<select class="select-pill" data-status aria-label="Statut">' + statuses.map(function (s) { return '<option value="' + s + '"' + (s === st.status ? ' selected' : '') + '>' + (s || 'Tous les statuts') + '</option>'; }).join('') + '</select>' +
      '<button type="button" class="btn btn-dark" data-new>' + B.icon('plus', 16, { sw: 2 }) + 'Nouvelle</button></div></div>';
    if (!st.list.length) {
      main.innerHTML = head + '<div class="empty">' + B.icon('table', 26) + '<h3>Aucune réservation</h3><p>' + (st.q || st.status ? 'Rien ne correspond à ta recherche.' : 'Les réservations faites sur le site apparaîtront ici.') + '</p></div>';
      return;
    }
    var rows = st.list.map(function (r) {
      var s = D.parse(r.start), e = D.parse(r.end);
      var cancel = r.status === 'Confirmée' ? (st.confirmCancel === r.numero
        ? '<button type="button" class="btn btn-danger btn-sm" style="margin-top:8px" data-cancel="' + esc(r.numero) + '" data-confirm>Confirmer l’annulation</button>'
        : '<button type="button" class="link-btn" style="margin-top:8px;font-size:12.5px;color:var(--muted)" data-cancel="' + esc(r.numero) + '">Annuler</button>') : '';
      var tag = r.status === 'Annulée' ? '<span class="tag">Annulée</span>' : r.status === 'Rendue' ? '<span class="tag">Rendue</span>' :
        r.status === 'Sortie' ? '<span class="tag ' + (r.late ? 'tag-warn' : 'tag-dark') + '">' + (r.late ? 'En retard' : 'Sortie') + '</span>' : '<span class="tag tag-acc">Confirmée</span>';
      return '<tr><td><strong style="font-size:14px">' + esc(r.numero) + '</strong><br>' + viewBtn(r) + '</td><td>' + person(r) + '</td><td style="font-size:13.5px;white-space:nowrap">' +
        esc(s && e ? D.range(s, e) : '') + '<br><span class="muted" style="font-size:12.5px">retrait ' + esc(r.pickupByAppointment ? 'sur RDV' : D.short(D.parse(r.pickup)).toLowerCase()) + '</span></td><td>' + chips(r) + '</td>' +
        '<td style="white-space:nowrap">' + (r.total ? r.total + ' €' : 'Gratuit') + '<br>' + (r.paid || !r.total ? '<span class="tag tag-ok" style="margin-top:4px">Payé</span>' :
          (r.status === 'Annulée' ? '' : '<button type="button" class="link-btn" data-cash="' + esc(r.numero) + '" style="font-size:12.5px">Encaisser</button>')) + '</td>' +
        '<td><div style="display:flex;flex-direction:column;align-items:flex-end">' + tag + cancel + '</div></td></tr>';
    }).join('');
    main.innerHTML = head + '<section class="panel"><div class="table-wrap"><table class="table"><thead><tr><th>N°</th><th>Étudiant</th><th>Dates</th><th>Matériel</th><th>Total</th><th>Statut</th></tr></thead><tbody>' +
      rows + '</tbody></table></div></section>';
  }

  // ---------------------------------------------------------------- budget
  // Disponible = budget de départ + locations encaissées + ventes − achats faits ; trésorerie nette = disponible − achats prévus.
  // Tout est calculé par l'API (admin.budget) à partir du Sheet : Paramètres, Réservations, Ventes et Dépenses.
  var BUY = { PLANNED: 'Prévu', DONE: 'Acheté', DROPPED: 'Abandonné' };
  /** 1234.5 → « 1 234,50 € » ; signed ajoute le + ; le moins est un vrai signe moins. */
  function eur(n, signed) {
    var v = Math.round((Number(n) || 0) * 100) / 100;
    var a = Math.abs(v);
    var s = a.toLocaleString('fr-FR', { minimumFractionDigits: a % 1 ? 2 : 0, maximumFractionDigits: 2 });
    return (v < 0 ? '−' : signed && v > 0 ? '+' : '') + s + '\u00a0€';
  }
  /** Montant pour un champ de saisie : 12.9 → « 12,90 », 25 → « 25 ». */
  function numFr(v) {
    if (v === null || v === undefined || v === '') return '';
    var n = Number(v);
    return (isFinite(n) ? (n % 1 ? n.toFixed(2) : String(n)) : String(v)).replace('.', ',');
  }

  function loadBudget(quiet) {
    var hit = cache.budget;
    if (hit) renderBudget(hit.d);
    else if (!quiet) loading('Chargement du budget…');
    if (isFresh(hit)) return Promise.resolve();
    return fetchBudget().then(function (d) {
      if (st.view !== 'budget') return;
      if (!hit || cache.budget.sig !== hit.sig) { if (!busyEditing()) renderBudget(d); }
    }).catch(function (e) { if (!handleAuth(e) && !hit) failed(e, 'budget'); });
  }
  function findPurchase(id) {
    var b = cache.budget ? cache.budget.d : st.budget;
    return b ? b.purchases.filter(function (p) { return p.id === id; })[0] : null;
  }

  function buyImg(p, cls) {
    var img = p.image ? '<img src="' + esc(p.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer" data-buy-img>' : '';
    var inner = img + '<span class="buy-ph"' + (img ? ' hidden' : '') + '>' + B.icon('bag', 26) + '</span>';
    return p.url ? '<a class="' + cls + '" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" tabindex="-1" aria-hidden="true">' + inner + '</a>'
      : '<span class="' + cls + '">' + inner + '</span>';
  }
  function buyName(p) {
    return p.url ? '<a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">' + esc(p.name || 'Sans nom') + '</a>' : esc(p.name || 'Sans nom');
  }
  function buyQty(p) { return p.qty > 1 ? p.qty + ' × ' + eur(p.unitPrice) : ''; }
  function buyCard(p) {
    var meta = [p.shop, buyQty(p)].filter(Boolean).map(esc).join(' · ');
    return '<article class="buy-card">' + buyImg(p, 'buy-img') + '<div class="buy-body">' +
      '<div class="buy-top"><h3>' + buyName(p) + '</h3><span class="buy-price">' + eur(p.total) + '</span></div>' +
      (meta ? '<p class="buy-meta">' + meta + '</p>' : '') +
      (p.details ? '<p class="buy-details">' + esc(p.details) + '</p>' : '') +
      '<div class="buy-actions"><button type="button" class="btn btn-dark btn-sm" data-buy-done="' + esc(p.id) + '">' + B.icon('check', 15, { sw: 2 }) + 'Marquer acheté</button>' +
      '<button type="button" class="link-btn" data-buy-edit="' + esc(p.id) + '">Modifier</button>' +
      (p.url ? '<a class="link-btn buy-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">Voir en ligne' + B.icon('external', 13) + '</a>' : '') +
      '</div></div></article>';
  }
  function buyRow(p) {
    var when = p.status === BUY.DONE ? (p.dateLabel ? 'acheté le ' + p.dateLabel.toLowerCase() : 'acheté') : 'abandonné';
    var meta = [p.shop, buyQty(p), when].filter(Boolean).map(esc).join(' · ');
    return '<li class="buy-row">' + buyImg(p, 'buy-thumb') + '<div class="buy-row-text"><strong>' + buyName(p) + '</strong><span>' + meta + '</span></div>' +
      '<span class="buy-row-end"><span class="buy-price">' + (p.status === BUY.DROPPED ? '<s>' + eur(p.total) + '</s>' : eur(p.total)) + '</span>' +
      '<button type="button" class="link-btn" data-buy-edit="' + esc(p.id) + '">Modifier</button></span></li>';
  }

  function renderBudget(b) {
    st.budget = b;
    if (b.sheetUrl) $$('[data-sheet]').forEach(function (a) { a.href = b.sheetUrl; a.hidden = false; });
    var planned = b.purchases.filter(function (p) { return p.status === BUY.PLANNED; });
    var done = b.purchases.filter(function (p) { return p.status === BUY.DONE; })
      .sort(function (x, y) { return String(y.date || '').localeCompare(String(x.date || '')); });
    var dropped = b.purchases.filter(function (p) { return p.status === BUY.DROPPED; });
    var r = b.rentals;

    var head = '<div class="admin-top"><div><p class="eyebrow">Trésorerie du pôle</p><h1>Budget</h1>' +
      '<p class="sub">Budget de départ, recettes et achats, calculés d’après le Google Sheet</p></div>' +
      '<div class="admin-tools"><button type="button" class="btn btn-dark" data-buy-new>' + B.icon('plus', 16, { sw: 2 }) + 'Ajouter un achat</button></div></div>';
    var kpi = function (cls, icon, label, value, sub) {
      return '<div class="kpi ' + cls + '"><div class="kpi-head"><span>' + esc(label) + '</span><span class="circle">' + B.icon(icon, 17) + '</span></div><div><p class="kpi-value">' + value + '</p><p class="kpi-sub">' + esc(sub) + '</p></div></div>';
    };
    var income = Math.round((r.cashed + b.sales.total) * 100) / 100; // recettes encaissées depuis le début de la saison
    var kpis = '<div class="kpis budget-kpis">' +
      kpi('', 'euro', 'Disponible', eur(b.available), 'l’argent du pôle aujourd’hui') +
      kpi('', 'trend', 'Recettes totales', eur(income), 'locations ' + eur(r.cashed) + ' · ventes ' + eur(b.sales.total)) +
      kpi('', 'bag', 'Achats prévus', eur(b.planned), planned.length ? B.plural(planned.length, 'achat à faire', 'achats à faire') : 'aucun pour l’instant') +
      kpi(b.net < 0 ? 'warn' : 'kpi-main', 'check', 'Trésorerie nette', eur(b.net), b.net < 0 ? 'il manque ' + eur(-b.net) + ' pour tout acheter' : 'disponible moins achats prévus') +
      kpi('hide-m', 'clock', 'À encaisser', eur(r.toCash), r.toCashCount ? B.plural(r.toCashCount, 'location pas encore payée', 'locations pas encore payées') : 'tout est payé') + '</div>';

    var noBudget = !b.sources.length ? '<p class="notice notice-warn">' + B.icon('info', 18) + '<span>Aucun budget de départ : ajoute dans l’onglet Paramètres du Sheet une ligne « Budget de départ · matériel ski (€) » avec le montant en colonne B.</span></p>' : '';
    var sources = b.sources.map(function (s) {
      return '<li class="ledger-sub"><span>' + esc(s.label) + (s.note ? ' <em>(' + esc(s.note) + ')</em>' : '') + '</span><span>' + eur(s.amount) + '</span></li>';
    }).join('');
    var toCash = r.toCashList.map(function (x) {
      return '<li><span><strong>' + esc(x.numero) + '</strong> · ' + esc(x.name || 'Sans nom') + (x.label ? '<br><span class="muted">' + esc(x.label) + '</span>' : '') + '</span><span>' + eur(x.amount) + '</span></li>';
    }).join('');
    var ledger = '<section class="panel budget-ledger"><div class="panel-head"><h2>D’où vient le disponible</h2></div><ul class="ledger">' +
      '<li class="ledger-head"><span>Budget de départ</span><strong>' + eur(b.start) + '</strong></li>' + sources +
      '<li><span>Locations encaissées <span class="muted">· ' + B.plural(r.cashedCount, 'réservation', 'réservations') + '</span></span><strong>' + eur(r.cashed, true) + '</strong></li>' +
      '<li><span>Ventes de matériel <span class="muted">· ' + B.plural(b.sales.count, 'vente', 'ventes') + '</span></span><strong>' + eur(b.sales.total, true) + '</strong></li>' +
      '<li><span>Achats faits <span class="muted">· ' + B.plural(done.length, 'achat', 'achats') + '</span></span><strong>' + eur(-b.spent) + '</strong></li>' +
      '<li class="ledger-total"><span>Disponible</span><strong>' + eur(b.available) + '</strong></li>' +
      '<li><span>Achats prévus <span class="muted">· ' + B.plural(planned.length, 'achat', 'achats') + '</span></span><strong>' + eur(-b.planned) + '</strong></li>' +
      '<li class="ledger-total ledger-net"><span>Trésorerie nette</span><strong>' + eur(b.net) + '</strong></li>' +
      (r.toCash ? '<li class="ledger-after"><span>Une fois les ' + eur(r.toCash) + ' à encaisser payés</span><span>' + eur(b.forecast) + '</span></li>' : '') + '</ul>' +
      (toCash ? '<details class="ledger-more"><summary>À encaisser · ' + B.plural(r.toCashCount, 'location', 'locations') + '</summary><ul class="ledger">' + toCash + '</ul></details>' : '') +
      '<p class="hint budget-foot">Les cautions ne sont pas comptées : elles sont rendues au retour. Les ventes se notent dans l’onglet Ventes du Sheet.</p></section>';

    var plannedHtml = planned.length ? '<div class="buy-grid">' + planned.map(buyCard).join('') + '</div>'
      : '<div class="empty buy-empty">' + B.icon('bag', 26) + '<h3>Aucun achat prévu</h3><p>Ajoute le matériel à acheter avec le lien de sa page : le nom, la photo et le prix se remplissent tout seuls quand le site le permet.</p>' +
        '<button type="button" class="btn btn-dark" data-buy-new>' + B.icon('plus', 16, { sw: 2 }) + 'Ajouter un achat</button></div>';
    var doneHtml = '<section class="budget-done"><div class="section-head"><h2>Achats faits <span class="tag">' + done.length + '</span></h2></div>' +
      (done.length ? '<ul class="buy-rows">' + done.map(buyRow).join('') + '</ul>' : '<p class="hint" style="margin-top:10px">Rien d’acheté pour l’instant. Un remboursement ou une autre dépense s’ajoute aussi avec « Ajouter un achat ».</p>') +
      (dropped.length ? '<details class="buy-dropped"><summary>Abandonnés · ' + dropped.length + '</summary><ul class="buy-rows">' + dropped.map(buyRow).join('') + '</ul></details>' : '') + '</section>';

    main.innerHTML = head + kpis + noBudget +
      '<div class="budget-cols"><section class="budget-planned"><div class="section-head"><h2>Achats prévus <span class="tag">' + planned.length + '</span></h2>' +
      (planned.length ? '<span class="muted" style="font-size:14px">' + eur(b.planned) + ' au total</span>' : '') + '</div>' + plannedHtml + '</section>' + ledger + '</div>' + doneHtml;
  }
  // une photo de boutique qui ne se charge pas (lien mort, site qui bloque) laisse place à l'icône
  main.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-buy-img')) return;
    var ph = img.parentNode && img.parentNode.querySelector('.buy-ph');
    img.remove();
    if (ph) ph.hidden = false;
  }, true);

  /**
   * Ajouter ou modifier un achat. Le lien de la page remplit le nom, la photo, le prix et la boutique (admin.linkInfo) :
   * un champ déjà tapé à la main n'est jamais écrasé. markBought ouvre l'achat en « Acheté », daté du jour, pour noter le vrai prix.
   */
  function openPurchase(p, opts) {
    opts = opts || {};
    var lastFocus = document.activeElement;
    var isNew = !p;
    p = p || { name: '', unitPrice: '', qty: 1, status: BUY.PLANNED, url: '', imageSource: '', shop: '', details: '', date: null };
    var status = opts.markBought ? BUY.DONE : p.status;
    var date = p.date || D.ymd(D.today());
    var title = isNew ? 'Ajouter un achat' : opts.markBought ? 'Marquer acheté' : 'Modifier l’achat';
    var fld = function (id, label, inner, extra) { return '<div class="field"' + (extra || '') + '><label for="' + id + '">' + label + '</label><div class="input">' + inner + '</div></div>'; };
    var statuses = isNew ? [BUY.PLANNED, BUY.DONE] : [BUY.PLANNED, BUY.DONE, BUY.DROPPED];
    var stLabel = { 'Prévu': 'À acheter', 'Acheté': 'Déjà acheté', 'Abandonné': 'Abandonné' };
    var back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = '<form class="modal buy-modal" role="dialog" aria-modal="true" aria-labelledby="bu-title" novalidate>' +
      '<div class="modal-head"><h2 id="bu-title">' + esc(title) + (p.id ? ' <span class="muted" style="font-weight:500">' + esc(p.id) + '</span>' : '') + '</h2>' +
      '<button type="button" class="icon-btn icon-btn-sm" data-close aria-label="Fermer">' + B.icon('x', 16) + '</button></div>' +
      '<section class="ed-section"><h3>L’article en ligne</h3>' +
      '<div class="bu-link"><div class="input"><input id="bu-url" type="url" inputmode="url" autocomplete="off" placeholder="https://… (la page de l’article)" value="' + esc(p.url || '') + '" aria-label="Lien de l’article"></div>' +
      '<button type="button" class="btn btn-light" data-bu-fetch>' + B.icon('refresh', 16) + 'Récupérer les infos</button></div>' +
      '<p class="hint bu-msg" data-bu-msg aria-live="polite">Colle le lien de la page de l’article : le nom, la photo et le prix se remplissent tout seuls quand le site le permet.</p></section>' +
      '<section class="ed-section"><h3>L’article</h3><div class="bu-top"><div class="bu-img" data-bu-img></div><div class="bu-fields">' +
      fld('bu-name', 'Nom', '<input id="bu-name" autocomplete="off" maxlength="160" value="' + esc(p.name || '') + '">') +
      '<div class="grid-2">' + fld('bu-price', 'Prix unitaire (€)', '<input id="bu-price" inputmode="decimal" autocomplete="off" value="' + esc(numFr(p.unitPrice)) + '">') +
      fld('bu-qty', 'Quantité', '<input id="bu-qty" inputmode="numeric" autocomplete="off" value="' + esc(p.qty || 1) + '">') + '</div>' +
      fld('bu-shop', 'Boutique', '<input id="bu-shop" autocomplete="off" maxlength="80" value="' + esc(p.shop || '') + '">') +
      '</div></div>' +
      fld('bu-image', 'Lien de la photo <span class="muted">(rempli avec le lien de l’article)</span>', '<input id="bu-image" type="url" autocomplete="off" placeholder="https://…" value="' + esc(p.imageSource || '') + '">') +
      '<div class="field"><label for="bu-details">Détails <span class="muted">(taille, couleur, pour quoi faire…)</span></label><div class="input input-area"><textarea id="bu-details" rows="3" maxlength="600">' + esc(p.details || '') + '</textarea></div></div></section>' +
      '<section class="ed-section"><h3>Statut</h3><div class="seg seg-sm" role="radiogroup" aria-label="Statut">' +
      statuses.map(function (s) { return '<button type="button" role="radio" data-bu-status="' + s + '" aria-checked="' + (s === status) + '">' + stLabel[s] + '</button>'; }).join('') + '</div>' +
      '<div class="grid-2" data-bu-date-row>' + fld('bu-date', 'Date d’achat', '<input id="bu-date" type="date" value="' + esc(date) + '">') + '<span></span></div>' +
      '<p class="bu-total" data-bu-total></p></section>' +
      '<div class="notice notice-error form-error" data-bu-error role="alert"></div>' +
      '<div class="rm-actions"><button type="button" class="btn btn-light" data-close>Annuler</button><button type="submit" class="btn btn-dark" data-bu-save>' + (isNew ? 'Ajouter' : 'Enregistrer') + '</button></div></form>';
    document.body.appendChild(back);
    document.body.style.overflow = 'hidden';
    var form = $('form', back);
    var errBox = $('[data-bu-error]', back);
    var msgBox = $('[data-bu-msg]', back);
    var fetchBtn = $('[data-bu-fetch]', back);
    var touched = {};      // champs tapés à la main : la lecture du lien ne les écrase pas
    var lastFetched = '';  // lien déjà lu : coller deux fois le même lien ne relance rien

    var val = function (id) { return $('#' + id, back).value.trim(); };
    function showErr(m) { errBox.innerHTML = m ? B.icon('alert', 18) + '<span>' + esc(m) + '</span>' : ''; errBox.classList.toggle('show', !!m); }
    function msg(text, tone) { msgBox.textContent = text; msgBox.className = 'hint bu-msg' + (tone ? ' is-' + tone : ''); }
    function curStatus() { var b = $('[data-bu-status][aria-checked="true"]', back); return b ? b.getAttribute('data-bu-status') : BUY.PLANNED; }
    function price() { var n = Number(val('bu-price').replace(/\s/g, '').replace(',', '.')); return val('bu-price') && isFinite(n) ? n : null; }
    function qty() { var n = Number(val('bu-qty')); return val('bu-qty') ? n : 1; }
    function syncStatus() {
      $('[data-bu-date-row]', back).hidden = curStatus() !== BUY.DONE;
      var save = $('[data-bu-save]', back);
      if (!save.classList.contains('is-busy')) save.textContent = isNew ? 'Ajouter' : curStatus() === BUY.DONE && p.status !== BUY.DONE ? 'Marquer acheté' : 'Enregistrer';
    }
    function syncTotal() {
      var pr = price();
      var q = qty();
      $('[data-bu-total]', back).innerHTML = pr === null ? '<span class="muted">Indique le prix pour calculer le total.</span>' :
        'Total : <strong>' + (q > 1 ? q + ' × ' + eur(pr) + ' = ' : '') + eur(pr * (q > 0 ? q : 1)) + '</strong>';
    }
    function syncImg() {
      var u = val('bu-image');
      var box = $('[data-bu-img]', back);
      box.innerHTML = /^https?:\/\//i.test(u) ? '<img src="' + esc(u) + '" alt="Photo de l’article" referrerpolicy="no-referrer">' : '<span class="buy-ph">' + B.icon('bag', 30) + '</span>';
      var img = $('img', box);
      if (img) img.addEventListener('error', function () { box.innerHTML = '<span class="buy-ph">' + B.icon('alert', 22) + '<small>Photo introuvable</small></span>'; });
    }
    function fill(id, v) {
      if (v === undefined || v === null || v === '') return false;
      var el = $('#' + id, back);
      if (touched[id] && el.value.trim()) return false;
      el.value = v;
      return true;
    }
    function fetchInfo(auto) {
      var url = val('bu-url');
      if (!/^https?:\/\/[^\s\/]+\.\S+/i.test(url)) {
        if (!auto) msg('Colle d’abord le lien complet de la page, qui commence par https://', 'warn');
        return;
      }
      if (auto && url === lastFetched) return;
      lastFetched = url;
      B.busy(fetchBtn, true);
      msg('Lecture de la page…');
      B.api('admin.linkInfo', { url: url }).then(function (i) {
        fill('bu-name', i.name);
        fill('bu-shop', i.shop);
        if (i.price !== null) fill('bu-price', numFr(i.price));
        fill('bu-image', i.image);
        if (i.description && !val('bu-details')) $('#bu-details', back).value = i.description;
        syncImg();
        syncTotal();
        var found = [i.name && 'le nom', i.image && 'la photo', i.price !== null && 'le prix', i.shop && 'la boutique'].filter(Boolean);
        var missing = [!i.image && 'la photo', i.price === null && 'le prix'].filter(Boolean);
        msg('Trouvé : ' + found.join(', ') + '.' + (missing.length ? ' Pas trouvé : ' + missing.join(' ni ') + ', à remplir à la main.' : '') +
          (i.currency && i.currency !== 'EUR' ? ' Prix en ' + i.currency + ' : convertis-le en euros.' : ''), missing.length || (i.currency && i.currency !== 'EUR') ? 'warn' : 'ok');
      }).catch(function (e) {
        if (handleAuth(e)) return;
        msg(e.message, 'warn');
      }).then(function () { B.busy(fetchBtn, false); });
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      back.remove();
      document.body.style.overflow = '';
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    function onKey(ev) { if (ev.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);

    back.addEventListener('click', function (ev) {
      if (ev.target === back || ev.target.closest('[data-close]')) return close();
      var b = ev.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-bu-fetch')) fetchInfo(false);
      else if (b.hasAttribute('data-bu-status')) {
        $$('[data-bu-status]', back).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
        syncStatus();
      }
    });
    back.addEventListener('input', function (ev) {
      if (ev.target.id && ev.target.id !== 'bu-url') touched[ev.target.id] = true;
      if (ev.target.id === 'bu-price' || ev.target.id === 'bu-qty') syncTotal();
      if (ev.target.id === 'bu-image') syncImg();
    });
    $('#bu-url', back).addEventListener('paste', function () { setTimeout(function () { fetchInfo(true); }, 0); });
    $('#bu-url', back).addEventListener('change', function () { if (!val('bu-name')) fetchInfo(true); });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      showErr('');
      if (val('bu-name').length < 2) return showErr('Donne un nom à l’article.');
      if (price() === null || price() < 0) return showErr('Indique le prix unitaire en euros (0 si c’est gratuit).');
      if (!(qty() >= 1) || Math.round(qty()) !== qty()) return showErr('La quantité est un nombre entier, 1 au moins.');
      var s = curStatus();
      if (s === BUY.DONE && !val('bu-date')) return showErr('Indique la date d’achat.');
      var changes = {
        name: val('bu-name'), unitPrice: price(), qty: qty(), shop: val('bu-shop'), url: val('bu-url'), image: val('bu-image'),
        details: val('bu-details'), status: s, date: s === BUY.DONE ? val('bu-date') : ''
      };
      var save = $('[data-bu-save]', back);
      B.busy(save, true);
      B.api('admin.purchase', { id: isNew ? '' : p.id, changes: changes }).then(function (d) {
        close();
        var x = d.purchase;
        B.toast(isNew ? (x.status === BUY.DONE ? 'Achat noté : le disponible est à jour.' : 'Achat prévu ajouté.')
          : x.status === BUY.DONE && p.status !== BUY.DONE ? 'Marqué acheté : le disponible est à jour.' : 'Achat enregistré.');
        refresh();
      }).catch(function (e) {
        B.busy(save, false);
        if (!handleAuth(e)) showErr(e.message);
      });
    });
    syncStatus();
    syncTotal();
    syncImg();
    setTimeout(function () { var f = $(isNew ? '#bu-url' : opts.markBought ? '#bu-price' : '#bu-name', back); if (f) f.focus(); }, 30);
  }

  // ---------------------------------------------------------------- actions
  function update(numero, changes, btn, item) {
    if (btn) B.busy(btn, true);
    return B.api('admin.update', { numero: numero, changes: changes, item: item || '' }).then(function (d) {
      return refresh().then(function () { return d; });
    }).catch(function (e) {
      if (btn) B.busy(btn, false);
      if (!handleAuth(e)) B.toast(e.message, 'error', 6000);
      throw e;
    });
  }
  /** Après une action : mémoire vidée, la vue se recharge sans écran de chargement, le reste suit en arrière-plan. */
  function refresh() {
    invalidate();
    if (st.view === 'budget') return loadBudget(true);
    return st.view === 'list' ? loadList(true).then(function () { fetchDay(st.date).catch(noop); }) : loadDay(true);
  }
  function findResa(numero) {
    var pool = (st.view === 'list' ? (st.list || []) : st.day ? st.day.retraits.concat(st.day.retours, st.day.late) : [])
      .concat(cache.list ? cache.list.d : []);
    return pool.filter(function (r) { return r.numero === numero; })[0];
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('button, a');
    if (!t) return;
    if (t.hasAttribute('data-logout')) { B.session.clear(); return; }
    if (t.hasAttribute('data-view')) { e.preventDefault(); go(t.getAttribute('data-view')); return; }
    if (t.hasAttribute('data-retry')) { go(st.view); return; }
    if (t.hasAttribute('data-day')) { st.date = stepDay(Number(t.getAttribute('data-day'))); loadDay(); return; }
    if (t.hasAttribute('data-today')) { st.date = D.today(); loadDay(); return; }
    if (t.hasAttribute('data-tab-m')) { st.tabM = t.getAttribute('data-tab-m'); renderDay(); return; }
    if (t.hasAttribute('data-new')) { openNew(); return; }
    if (t.hasAttribute('data-view-resa')) { var vr = findResa(t.getAttribute('data-view-resa')); if (vr) openResa(vr); return; }
    if (t.hasAttribute('data-din-use')) { // le DIN conseillé n'est enregistré qu'à ce clic
      var ur = findResa(t.getAttribute('data-din-use'));
      if (ur) setDin(ur, null, t.getAttribute('data-din-value')).catch(function () {});
      return;
    }
    if (t.hasAttribute('data-din-calc')) {
      var openModal = t.closest('.modal-backdrop'); // depuis « Voir en grand » : on la ferme, une seule fenêtre à la fois
      if (openModal) { var closer = openModal.querySelector('[data-close]'); if (closer) closer.click(); }
      var cr = findResa(t.getAttribute('data-din-calc'));
      if (cr) openDinCalc(cr, t.getAttribute('data-din-calc-item'));
      return;
    }
    if (t.hasAttribute('data-din-calc-open')) { openDinCalc(null); return; }
    if (t.hasAttribute('data-buy-new')) { openPurchase(null); return; }
    if (t.hasAttribute('data-buy-edit') || t.hasAttribute('data-buy-done')) {
      var bp = findPurchase(t.getAttribute('data-buy-edit') || t.getAttribute('data-buy-done'));
      if (bp) openPurchase(bp, { markBought: t.hasAttribute('data-buy-done') });
      return;
    }
    if (t.hasAttribute('data-edit-resa')) {
      var em = t.closest('.modal-backdrop'); // depuis « Voir en grand » : une seule fenêtre à la fois
      if (em) { var ec = em.querySelector('[data-close]'); if (ec) ec.click(); }
      var er = findResa(t.getAttribute('data-edit-resa'));
      if (er) openEdit(er);
      return;
    }
    var n;
    if ((n = t.getAttribute('data-out'))) {
      update(n, { status: 'Sortie' }, t).then(function () { B.toast('Matériel sorti : l’inventaire du Sheet est à jour.'); }).catch(function () {});
    } else if ((n = t.getAttribute('data-cash'))) {
      update(n, { paid: true, payment: 'Sur place' }, t).then(function () { B.toast('Paiement enregistré.'); }).catch(function () {});
    } else if ((n = t.getAttribute('data-back'))) {
      var sel = $('[data-state="' + n + '"]', t.closest('tr, article') || main);
      var state = sel ? sel.value : 'Bon';
      update(n, { status: 'Rendue', returnState: state }, t).then(function () {
        B.toast(state === 'À réparer' ? 'Matériel rendu et mis hors service dans le Sheet.' : 'Matériel rendu, de nouveau disponible.');
      }).catch(function () {});
    } else if ((n = t.getAttribute('data-remind'))) {
      B.busy(t, true);
      B.api('admin.remind', { numero: n, kind: t.getAttribute('data-kind') }).then(function () {
        B.busy(t, false);
        B.toast('Mail de rappel envoyé.');
      }).catch(function (err) { B.busy(t, false); if (!handleAuth(err)) B.toast(err.message, 'error', 6000); });
    } else if ((n = t.getAttribute('data-cancel'))) {
      if (!t.hasAttribute('data-confirm')) {
        st.confirmCancel = n;
        renderList();
        setTimeout(function () { if (st.confirmCancel === n) { st.confirmCancel = null; if (st.view === 'list') renderList(); } }, 5000);
        return;
      }
      st.confirmCancel = null;
      update(n, { status: 'Annulée' }, t).then(function () { B.toast('Réservation ' + n + ' annulée : le matériel est libéré.'); }).catch(function () {});
    }
  });

  main.addEventListener('change', function (e) {
    var t = e.target;
    if (t.hasAttribute('data-din')) saveDin(t);
    else if (t.hasAttribute('data-day-pick')) { var d = D.parse(t.value); if (d) { st.date = d; loadDay(); } }
    else if (t.hasAttribute('data-status')) { st.status = t.value; showList(); }
  });
  main.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.hasAttribute('data-din')) { e.preventDefault(); e.target.blur(); }
  });
  main.addEventListener('input', function (e) {
    if (!e.target.hasAttribute('data-q')) return;
    st.q = e.target.value; // recherche instantanée, sans appel à l'API
    showList();
  });

  function saveDin(input) {
    var r = findResa(input.getAttribute('data-din'));
    if (r) setDin(r, input.getAttribute('data-din-item'), input.value.trim()).catch(function () {});
  }
  /** Enregistre un DIN : sur une paire précise (item) quand la réservation en a plusieurs, sinon sur ses skis. */
  function setDin(r, item, v) {
    var skis = skiLines(r).filter(function (l) { return !item || l.id === item; });
    var jobs = skis.map(function (l) { return B.api('admin.update', { numero: r.numero, item: l.id, changes: { din: v } }); });
    return Promise.all(jobs).then(function () {
      skis.forEach(function (l) { l.din = v; });
      var same = '[data-din="' + r.numero + '"]' + (item ? '[data-din-item="' + item + '"]' : ':not([data-din-item])');
      $$(same).forEach(function (i) { i.value = v; });
      B.toast('Réglage DIN enregistré pour ' + r.name + (item ? ' (' + item + ')' : '') + '.');
    }).catch(function (err) {
      if (!handleAuth(err)) B.toast(err.message, 'error', 6000);
      throw err;
    });
  }

  // ---------------------------------------------------------------- calcul du DIN à la main
  /**
   * Fenêtre de calcul : poids, taille, type de skieur, âge et semelle modifiables, avec chaque étape et le tableau.
   * Ouverte depuis une réservation (et une paire de skis pour un groupe), elle peut enregistrer le résultat.
   */
  function openDinCalc(r, item) {
    var lastFocus = document.activeElement;
    var inp = r ? dinInput(r, st.soles) : { weight: '', height: '', type: null, sole: '', boot: '', mondopoint: '' };
    var cur = { weight: inp.weight || '', height: inp.height || '', type: inp.type === undefined ? null : inp.type, older: false, sole: inp.sole || '', boot: inp.boot || '' };
    var skis = r ? skiLines(r) : [];
    var target = r && skis.length ? (item || (skis.length === 1 ? skis[0].id : null)) : null; // paire qui recevra le résultat
    var soles = st.soles || {};
    var mine = r ? r.items.filter(function (l) { return l.category === 'chaussures'; }).map(function (l) { return l.id; }) : [];
    var bootOpt = function (id) {
      var x = soles[id] || {};
      return '<option value="' + esc(id) + '"' + (id === cur.boot ? ' selected' : '') + '>' + esc(id + (x.sole ? ' · semelle ' + x.sole + ' mm' : ' · semelle inconnue') +
        (mine.indexOf(id) >= 0 ? ' (de la réservation)' : '')) + '</option>';
    };
    var who = r ? ' · ' + r.name + (target && skis.length > 1 ? ' (' + target + ')' : '') : '';

    var back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = '<div class="modal din-modal" role="dialog" aria-modal="true" aria-labelledby="dc-title">' +
      '<div class="modal-head"><h2 id="dc-title">Calcul du DIN' + esc(who) + '</h2><button type="button" class="icon-btn icon-btn-sm" data-close aria-label="Fermer">' + B.icon('x', 16) + '</button></div>' +
      '<p class="hint" style="margin-top:-8px">Méthode ISO 11088 : le poids et la taille donnent chacun une ligne du tableau (on garde la plus haute des deux), ' +
      'le type de skieur la fait descendre, l’âge la fait remonter, et la semelle de la chaussure donne la colonne.</p>' +
      '<div class="grid-2">' +
      '<div class="field"><label for="dc-weight">Poids (kg)</label><div class="input"><input id="dc-weight" inputmode="decimal" value="' + esc(cur.weight) + '"></div></div>' +
      '<div class="field"><label for="dc-height">Taille (cm)</label><div class="input"><input id="dc-height" inputmode="numeric" value="' + esc(cur.height) + '"></div></div></div>' +
      '<div class="grid-2">' +
      '<div class="field"><label for="dc-boot">Chaussures du pôle</label><div class="input"><select id="dc-boot" data-native><option value="">Autres chaussures</option>' +
      Object.keys(soles).sort().map(bootOpt).join('') + '</select></div></div>' +
      '<div class="field"><label for="dc-sole">Semelle (mm, gravée sur le talon)</label><div class="input"><input id="dc-sole" inputmode="numeric" value="' + esc(cur.sole) + '" placeholder="ex. 305"></div></div></div>' +
      '<div class="field"><span class="field-label">Type de skieur</span><div class="seg seg-sm dc-types" role="radiogroup" aria-label="Type de skieur">' +
      DIN_TYPE_INFO.map(function (t, i) { return '<button type="button" role="radio" data-dc-type="' + i + '" aria-checked="' + (cur.type === i) + '">' + esc(t.label) + '</button>'; }).join('') +
      '</div><p class="hint" data-dc-type-text></p></div>' +
      '<div class="field"><span class="field-label">Âge</span><div class="seg seg-sm" role="radiogroup" aria-label="Âge">' +
      '<button type="button" role="radio" data-dc-older="0" aria-checked="true">10 à 49 ans</button>' +
      '<button type="button" role="radio" data-dc-older="1" aria-checked="false">Moins de 10 ans ou 50 ans et plus</button></div></div>' +
      '<section class="rm-box" data-dc-result aria-live="polite"></section>' +
      '<div class="table-wrap dc-table-wrap" data-dc-table></div>' +
      '<p class="hint">Tableau ISO 11088 des manuels techniques Marker et Armada, lignes H à O et semelles de 251 à 350 mm. ' +
      'Une case « · » est vide dans le tableau : on prend la valeur la plus proche sur la même ligne. La valeur trouvée est un réglage de départ, à vérifier sur la fixation.</p>' +
      '<div class="rm-actions">' + (target ? '<button type="button" class="btn btn-dark" data-dc-use disabled>Utiliser</button>' : '') +
      '<button type="button" class="btn btn-light" data-close>Fermer</button></div></div>';
    document.body.appendChild(back);
    document.body.style.overflow = 'hidden';
    var useBtn = $('[data-dc-use]', back);
    var last = null;

    function table(a) {
      var head = '<tr><th scope="col">Ligne</th><th scope="col">Poids</th><th scope="col">Taille</th>' +
        DIN_COLS.map(function (c, j) { return '<th scope="col" class="' + (a.col === j ? 'is-col' : '') + '">' + c[0] + '-' + c[1] + ' mm</th>'; }).join('') + '</tr>';
      var rows = DIN_CODES.map(function (code, i) {
        var marks = [];
        if (a.wc === i) marks.push('poids');
        if (a.hc === i) marks.push('taille');
        if (a.base === i && a.idx !== i) marks.push('départ');
        if (a.idx === i) marks.push('résultat');
        return '<tr class="' + (a.idx === i ? 'is-row' : a.base === i ? 'is-base' : '') + '"><th scope="row">' + code +
          (marks.length ? '<span class="dc-marks">' + esc(marks.join(' · ')) + '</span>' : '') + '</th><td>' + esc(DIN_WEIGHTS[i] || 'par décalage') + '</td><td>' + esc(DIN_HEIGHTS[i] || '') + '</td>' +
          DIN_TABLE[code].map(function (v, j) {
            return '<td class="' + (a.col === j ? 'is-col' : '') + (a.idx === i && a.col === j ? ' is-hit' : '') + '">' + (v === null ? '·' : dinNum(v)) + '</td>';
          }).join('') + '</tr>';
      }).join('');
      return '<table class="table dc-table"><thead>' + head + '</thead><tbody>' + rows + '</tbody></table>';
    }
    function render() {
      cur.weight = $('#dc-weight', back).value.trim();
      cur.height = $('#dc-height', back).value.trim();
      cur.sole = $('#dc-sole', back).value.trim();
      var a = dinCompute({ weight: cur.weight, height: cur.height, type: cur.type, older: cur.older, sole: cur.sole, boot: cur.boot, mondopoint: (soles[cur.boot] || {}).mondopoint });
      last = a;
      var t = cur.type === null ? null : DIN_TYPE_INFO[cur.type];
      $('[data-dc-type-text]', back).textContent = t ? B.cap(t.shift) + '. ' + t.text : 'Choisis le type avec l’étudiant : il ne correspond pas toujours à son niveau.';
      $('[data-dc-result]', back).innerHTML = a.value === undefined
        ? '<p class="rm-notes">' + esc(B.cap(a.reason)) + '.</p>'
        : '<p class="rm-din">DIN : <strong>' + dinNum(a.value) + '</strong> <span class="muted">(ligne ' + esc(a.code) + ')</span></p><ol class="rm-steps">' +
          a.steps.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol>';
      $('[data-dc-table]', back).innerHTML = table(a.value === undefined ? {} : a);
      if (useBtn) {
        useBtn.disabled = a.value === undefined;
        useBtn.textContent = a.value === undefined ? 'Utiliser' : 'Utiliser ' + dinNum(a.value) + (skis.length > 1 ? ' pour ' + target : '');
      }
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      back.remove();
      document.body.style.overflow = '';
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    function onKey(ev) { if (ev.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    back.addEventListener('input', render);
    back.addEventListener('change', function (ev) {
      if (ev.target.id !== 'dc-boot') return;
      cur.boot = ev.target.value;
      if (cur.boot) $('#dc-sole', back).value = (soles[cur.boot] || {}).sole || '';
      render();
    });
    back.addEventListener('click', function (ev) {
      if (ev.target === back || ev.target.closest('[data-close]')) return close();
      var b = ev.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-dc-type')) {
        cur.type = Number(b.getAttribute('data-dc-type'));
        $$('[data-dc-type]', back).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
        render();
      } else if (b.hasAttribute('data-dc-older')) {
        cur.older = b.getAttribute('data-dc-older') === '1';
        $$('[data-dc-older]', back).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
        render();
      } else if (b.hasAttribute('data-dc-use') && last && last.value !== undefined) {
        B.busy(b, true);
        setDin(r, skis.length > 1 ? target : null, dinNum(last.value)).then(close).catch(function () { B.busy(b, false); });
      }
    });
    render();
    setTimeout(function () { var f = $('#dc-weight', back); if (f) f.focus(); }, 30);
  }

  // ---------------------------------------------------------------- réservation en grand
  /** Fenêtre avec toute la réservation : étudiant, dates, matériel, paiement, remarques. */
  function openResa(r) {
    var lastFocus = document.activeElement;
    var s = D.parse(r.start), e = D.parse(r.end), pk = D.parse(r.pickup), due = D.parse(r.due);
    var created = r.createdAt ? new Date(r.createdAt) : null;
    if (created && isNaN(created)) created = null;
    var deposit = st.settings && st.settings.deposit;
    var wa = waLink(r.phone);
    var row = function (label, value) { return '<dt>' + esc(label) + '</dt><dd>' + value + '</dd>'; };
    var box = function (title, body) { return '<section class="rm-box"><h3>' + esc(title) + '</h3>' + body + '</section>'; };
    var tag = r.status === 'Annulée' ? '<span class="tag">Annulée</span>' : r.status === 'Rendue' ? '<span class="tag">Rendue</span>' :
      r.status === 'Sortie' ? '<span class="tag ' + (r.late ? 'tag-warn' : 'tag-dark') + '">' + (r.late ? 'En retard' : 'Matériel sorti') + '</span>' : '<span class="tag tag-acc">Confirmée</span>';

    var who = '<dl>' + row('Nom', esc(r.name)) +
      row('Mail', r.email ? '<a href="mailto:' + esc(r.email) + '">' + esc(r.email) + '</a>' : '<span class="muted">à demander</span>') +
      row('Téléphone', r.phone ? esc(r.phone) + (wa ? ' · <a href="' + esc(wa) + '" target="_blank" rel="noopener">WhatsApp</a>' : '') : '<span class="muted">non renseigné</span>') +
      (skiLines(r).length ? row('Mesures', esc(measures(r))) : '') + '</dl>';
    var when = '<dl>' + row('Dates', esc(s && e ? D.range(s, e) : '?') + ' · ' + esc(D.days(r.days || 0))) +
      row('Retrait', r.pickupByAppointment ? 'Sur rendez-vous' + (s ? ', avant le ' + esc(D.short(s).toLowerCase()) : '') : esc(pk ? D.long(pk) : '?') + (r.pickupSlot ? ', ' + esc(D.hours(r.pickupSlot)) : '')) +
      row('Retour prévu', esc(due ? D.long(due) : '?') + (r.dueSlot ? ', ' + esc(D.hours(r.dueSlot)) : '') + (r.late ? ' <span class="tag tag-warn">en retard</span>' : '')) +
      (created ? row('Créée le', esc(created.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) + ' à ' +
        created.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))) : '') + '</dl>';
    var items = '<ul class="rm-items">' + r.items.map(function (l) {
      var extra = [];
      if (l.category === 'skis') extra.push('DIN ' + (l.din || 'à régler'));
      if (l.returnState) extra.push('rendu : ' + l.returnState);
      if (l.status && l.status !== r.status) extra.push(l.status);
      return '<li><span class="rm-item-name">' + B.icon(B.catIcon(l.category), 15) + '<span><strong>' + esc(l.label || l.id) + '</strong><span class="muted">' + esc(l.id) +
        (extra.length ? ' · ' + esc(extra.join(' · ')) : '') + '</span></span></span><span class="rm-price">' + (l.price ? l.price + ' €' : 'Offert') + '</span></li>';
    }).join('') + '</ul>';
    var fix = '';
    if (skiLines(r).length) {
      var a = dinAdvice(r, st.soles);
      fix = a.value === undefined
        ? '<p class="rm-notes">DIN conseillé : ' + esc(a.reason) + '.</p>'
        : '<p class="rm-din">DIN conseillé : <strong>' + dinNum(a.value) + '</strong> <span class="muted">(code ' + esc(a.code) + ')</span></p>' +
          '<ul class="rm-steps">' + a.steps.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
      fix += '<p class="hint" style="margin-top:10px">Valeur de départ selon ISO 11088 (tableaux des manuels techniques Marker et Armada). ' +
        'Le type de skieur se décide avec l’étudiant, et le réglage se vérifie sur la fixation avant de partir.</p>' +
        '<div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:8px">' + skiLines(r).map(function (l) {
          return '<button type="button" class="btn btn-light btn-sm" data-din-calc="' + esc(r.numero) + '" data-din-calc-item="' + esc(l.id) + '">' + B.icon('sliders', 15) +
            'Recalculer à la main' + (skiLines(r).length > 1 ? ' · ' + esc(l.id) : '') + '</button>';
        }).join('') + '</div>';
    }
    var pay = '<dl>' + row('Total', '<strong>' + (r.total ? r.total + ' €' : 'Gratuit') + '</strong>') +
      row('Paiement', esc(r.payment || 'Sur place') + ' · ' + (r.paid || !r.total ? '<span class="tag tag-ok">Payé</span>' : '<span class="tag tag-warn">À encaisser</span>')) +
      (deposit > 0 ? row('Caution', deposit + ' € à laisser au retrait') : '') + '</dl>';

    var back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = '<div class="modal resa-modal" role="dialog" aria-modal="true" aria-labelledby="rm-title">' +
      '<div class="modal-head"><h2 id="rm-title">Réservation ' + esc(r.numero) + ' ' + tag + '</h2><button type="button" class="icon-btn icon-btn-sm" data-close aria-label="Fermer">' + B.icon('x', 16) + '</button></div>' +
      '<div class="rm-grid">' + box('Étudiant', who) + box('Dates', when) + '</div>' +
      box('Matériel · ' + B.plural(r.items.length, 'article', 'articles'), items) +
      (fix ? box('Réglage des fixations', fix) : '') +
      '<div class="rm-grid">' + box('Paiement', pay) + (r.notes ? box('Remarques', '<p class="rm-notes">' + esc(r.notes) + '</p>') : '') + '</div>' +
      '<div class="rm-actions">' + (wa ? '<a class="btn btn-light" href="' + esc(wa) + '" target="_blank" rel="noopener">' + B.icon('phone', 16) + 'Écrire sur WhatsApp</a>' : '') +
      (r.email ? '<a class="btn btn-light" href="mailto:' + esc(r.email) + '">' + B.icon('mail', 16) + 'Envoyer un mail</a>' : '') +
      (editable(r) ? '<button type="button" class="btn btn-light" data-edit-resa="' + esc(r.numero) + '">' + B.icon('wrench', 16) + 'Modifier</button>' : '') +
      '<button type="button" class="btn btn-dark" data-close>Fermer</button></div></div>';
    document.body.appendChild(back);
    document.body.style.overflow = 'hidden';
    function close() {
      document.removeEventListener('keydown', onKey);
      back.remove();
      document.body.style.overflow = '';
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    function onKey(ev) { if (ev.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    back.addEventListener('click', function (ev) { if (ev.target === back || ev.target.closest('[data-close]')) close(); });
    setTimeout(function () { var c = $('[data-close]', back); if (c) c.focus(); }, 30);
  }

  // ---------------------------------------------------------------- nouvelle réservation (au local)
  // ---------------------------------------------------------------- modifier une réservation
  /**
   * Fenêtre de modification : étudiant, mesures, dates, retrait, matériel (ajout, retrait, prix), paiement, remarques.
   * Dates et matériel seulement tant que la réservation est confirmée : une fois le matériel sorti, l'API refuse.
   */
  function openEdit(r) {
    var lastFocus = document.activeElement;
    var locked = r.status !== 'Confirmée';
    var rdv = !!r.pickupByAppointment;
    var LEVELS = ['Débutant', 'Intermédiaire', 'Confirmé'];
    var notes = String(r.notes || '').replace(/Retrait sur rendez-vous\s*(·\s*)?/i, '').trim();
    var lines = r.items.map(function (l) { return { id: l.id, label: l.label || l.id, category: l.category, price: l.price || 0 }; });
    var catalog = [];
    var num = function (v) { return String(v).replace('.', ','); };
    var fld = function (id, label, inner, extra) { return '<div class="field"' + (extra || '') + '><label for="' + id + '">' + label + '</label><div class="input">' + inner + '</div></div>'; };
    var back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = '<form class="modal edit-modal" role="dialog" aria-modal="true" aria-labelledby="ed-title" novalidate>' +
      '<div class="modal-head"><h2 id="ed-title">Modifier la réservation ' + esc(r.numero) + '</h2><button type="button" class="icon-btn icon-btn-sm" data-close aria-label="Fermer">' + B.icon('x', 16) + '</button></div>' +
      '<section class="ed-section"><h3>Étudiant</h3>' +
      '<div class="grid-2">' + fld('ed-name', 'Prénom et nom', '<input id="ed-name" autocomplete="off" value="' + esc(r.name) + '">') +
      fld('ed-email', 'Mail <span class="muted">(vide si pas encore connu)</span>', '<input id="ed-email" type="email" autocomplete="off" value="' + esc(r.email || '') + '">') + '</div>' +
      '<div class="grid-2">' + fld('ed-phone', 'Téléphone', '<input id="ed-phone" type="tel" autocomplete="off" value="' + esc(r.phone || '') + '">') +
      fld('ed-level', 'Niveau', '<select id="ed-level"><option value="">Non renseigné</option>' + LEVELS.map(function (l) { return '<option' + (r.level === l ? ' selected' : '') + '>' + l + '</option>'; }).join('') + '</select>') + '</div>' +
      '<div class="grid-2">' + fld('ed-height', 'Taille (cm)', '<input id="ed-height" inputmode="numeric" value="' + esc(r.height || '') + '">') +
      fld('ed-weight', 'Poids (kg)', '<input id="ed-weight" inputmode="decimal" value="' + esc(r.weight || '') + '">') + '</div></section>' +
      '<section class="ed-section"><h3>Dates et retrait</h3>' +
      (locked ? '<p class="notice">' + B.icon('info', 18) + '<span>Le matériel est sorti : les dates et le matériel ne se changent plus. Marque-le rendu, puis fais une nouvelle réservation si besoin.</span></p>' : '') +
      '<div class="grid-2">' + fld('ed-start', 'Premier jour', '<input id="ed-start" type="date" value="' + esc(r.start || '') + '"' + (locked ? ' disabled' : '') + '>') +
      fld('ed-end', 'Dernier jour', '<input id="ed-end" type="date" value="' + esc(r.end || '') + '"' + (locked ? ' disabled' : '') + '>') + '</div>' +
      '<div class="seg seg-sm" role="radiogroup" aria-label="Retrait"><button type="button" role="radio" data-ed-pick="creneau" aria-checked="' + !rdv + '"' + (locked ? ' disabled' : '') + '>Au créneau</button>' +
      '<button type="button" role="radio" data-ed-pick="rdv" aria-checked="' + rdv + '"' + (locked ? ' disabled' : '') + '>Sur rendez-vous</button></div>' +
      '<p class="hint" data-ed-period></p></section>' +
      '<section class="ed-section"><h3>Matériel <span class="muted" data-ed-total></span></h3><ul class="ed-items" data-ed-items></ul>' +
      (locked ? '' : '<div class="ed-add"><div class="input"><select data-ed-add data-native aria-label="Article à ajouter"><option value="">Ajouter un article…</option></select></div>' +
        '<button type="button" class="btn btn-light btn-sm" data-ed-add-btn>' + B.icon('plus', 15, { sw: 2 }) + 'Ajouter</button></div>') +
      '<button type="button" class="link-btn" data-ed-reprice style="font-size:13px;align-self:flex-start">Recalculer les prix au tarif</button></section>' +
      '<section class="ed-section"><h3>Paiement et remarques</h3><div class="grid-2">' +
      fld('ed-pay', 'Paiement', '<select id="ed-pay"><option value="Sur place"' + (r.payment !== 'HelloAsso' ? ' selected' : '') + '>Sur place</option><option value="HelloAsso"' + (r.payment === 'HelloAsso' ? ' selected' : '') + '>HelloAsso</option></select>') +
      fld('ed-paid', 'Payé', '<select id="ed-paid"><option value="0"' + (r.paid ? '' : ' selected') + '>Non</option><option value="1"' + (r.paid ? ' selected' : '') + '>Oui</option></select>') + '</div>' +
      '<div class="field"><label for="ed-notes">Remarques</label><div class="input input-area"><textarea id="ed-notes" rows="3" maxlength="400">' + esc(notes) + '</textarea></div></div>' +
      '<label class="ed-check"><input type="checkbox" data-ed-notify> Envoyer le récapitulatif à jour par mail à l’étudiant</label></section>' +
      '<div class="notice notice-error form-error" data-ed-error role="alert"></div>' +
      '<div class="rm-actions"><button type="button" class="btn btn-light" data-close>Annuler</button><button type="submit" class="btn btn-dark" data-ed-save>Enregistrer</button></div></form>';
    document.body.appendChild(back);
    document.body.style.overflow = 'hidden';
    var form = $('form', back);
    var errBox = $('[data-ed-error]', back);
    var notify = $('[data-ed-notify]', back);

    function showErr(m) { errBox.innerHTML = m ? B.icon('alert', 18) + '<span>' + esc(m) + '</span>' : ''; errBox.classList.toggle('show', !!m); }
    function pickMode() { var b = $('[data-ed-pick][aria-checked="true"]', back); return b ? b.getAttribute('data-ed-pick') : 'creneau'; }
    function total() { return lines.reduce(function (a, l) { return a + (Number(l.price) || 0); }, 0); }
    function renderItems(bad) {
      $('[data-ed-items]', back).innerHTML = lines.map(function (l) {
        return '<li class="ed-item' + (bad && bad.indexOf(l.id) >= 0 ? ' is-bad' : '') + '"><span class="rm-item-name">' + B.icon(B.catIcon(l.category), 15) + '<span><strong>' + esc(l.label) +
          '</strong><span class="muted">' + esc(l.id) + (bad && bad.indexOf(l.id) >= 0 ? ' · déjà pris sur ces dates' : '') + '</span></span></span>' +
          '<label class="ed-price"><input inputmode="decimal" value="' + esc(num(l.price)) + '" data-ed-price="' + esc(l.id) + '" aria-label="Prix de ' + esc(l.label) + '"> €</label>' +
          (locked ? '' : '<button type="button" class="remove-x" data-ed-remove="' + esc(l.id) + '" aria-label="Retirer ' + esc(l.label) + '">' + B.icon('x', 16) + '</button>') + '</li>';
      }).join('') || '<li class="hint">Aucun article : ajoute-en au moins un.</li>';
      $('[data-ed-total]', back).textContent = '· ' + B.plural(lines.length, 'article', 'articles') + ', ' + num(total()) + ' €';
      var sel = $('[data-ed-add]', back);
      if (sel) {
        var have = lines.map(function (l) { return l.id; });
        sel.innerHTML = '<option value="">Ajouter un article…</option>' + catalog.filter(function (it) { return have.indexOf(it.id) < 0; }).map(function (it) {
          var off = it.available === false;
          return '<option value="' + esc(it.id) + '"' + (off ? ' disabled' : '') + '>' + esc(it.id + ' · ' + it.label + (it.periodPrice !== undefined ? ' · ' + it.periodPrice + ' €' : '') + (off ? ' · pris sur ces dates' : '')) + '</option>';
        }).join('');
      }
    }
    /** Matériel du pôle pour la période choisie : disponibilités, prix, et dates de retrait et de retour. */
    function loadCatalog() {
      var p = { start: $('#ed-start', back).value, end: $('#ed-end', back).value, pickup: pickMode() };
      var line = $('[data-ed-period]', back);
      line.textContent = 'Calcul du retrait et du retour…';
      return B.api('catalogue', p, { method: 'GET' }).then(function (d) {
        catalog = d.items;
        var pr = d.period;
        line.textContent = pr ? D.days(pr.days) + ' · retrait ' + (pr.mode === 'rdv' || pr.tooLate ? 'sur rendez-vous' : D.short(D.parse(pr.pickup)).toLowerCase() + (pr.pickupSlot ? ', ' + D.hours(pr.pickupSlot) : '')) +
          ' · retour ' + D.short(D.parse(pr.due)).toLowerCase() + (pr.dueSlot ? ', ' + D.hours(pr.dueSlot) : '') : '';
        renderItems();
      }).catch(function (e) {
        line.textContent = locked ? '' : e.message;
        return B.api('catalogue', {}, { method: 'GET' }).then(function (d) { catalog = d.items; renderItems(); }).catch(noop);
      });
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      back.remove();
      document.body.style.overflow = '';
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    function onKey(ev) { if (ev.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    function syncNotify() { var has = !!$('#ed-email', back).value.trim(); notify.disabled = !has; if (!has) notify.checked = false; }

    back.addEventListener('click', function (ev) {
      if (ev.target === back || ev.target.closest('[data-close]')) return close();
      var b = ev.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-ed-pick')) {
        $$('[data-ed-pick]', back).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
        loadCatalog();
      } else if (b.hasAttribute('data-ed-remove')) {
        var id = b.getAttribute('data-ed-remove');
        lines = lines.filter(function (l) { return l.id !== id; });
        renderItems();
      } else if (b.hasAttribute('data-ed-add-btn')) {
        var v = $('[data-ed-add]', back).value;
        var it = catalog.filter(function (x) { return x.id === v; })[0];
        if (!it) return;
        lines.push({ id: it.id, label: it.label, category: it.category, price: it.periodPrice !== undefined ? it.periodPrice : it.price });
        renderItems();
      } else if (b.hasAttribute('data-ed-reprice')) {
        B.busy(b, true);
        B.api('quote', { start: $('#ed-start', back).value, end: $('#ed-end', back).value, pickup: pickMode(), items: lines.map(function (l) { return l.id; }) }).then(function (d) {
          d.lines.forEach(function (q) { lines.forEach(function (l) { if (l.id === q.id && q.price !== undefined) l.price = q.price; }); });
          renderItems();
          showErr('');
        }).catch(function (e) { showErr('Prix au tarif impossibles à calculer : ' + e.message); }).then(function () { B.busy(b, false); });
      }
    });
    back.addEventListener('input', function (ev) {
      var id = ev.target.getAttribute('data-ed-price');
      if (id) {
        lines.forEach(function (l) { if (l.id === id) l.price = Number(String(ev.target.value).replace(',', '.')) || 0; });
        $('[data-ed-total]', back).textContent = '· ' + B.plural(lines.length, 'article', 'articles') + ', ' + num(total()) + ' €';
      }
      if (ev.target.id === 'ed-email') syncNotify();
    });
    back.addEventListener('change', function (ev) { if (ev.target.id === 'ed-start' || ev.target.id === 'ed-end') loadCatalog(); });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      showErr('');
      if (!lines.length) return showErr('Il faut au moins un article. Pour tout retirer, annule la réservation.');
      var changes = {
        name: $('#ed-name', back).value.trim(), email: $('#ed-email', back).value.trim(), phone: $('#ed-phone', back).value.trim(),
        level: $('#ed-level', back).value, height: $('#ed-height', back).value.trim(), weight: $('#ed-weight', back).value.trim().replace(',', '.'),
        notes: $('#ed-notes', back).value.trim(), payment: $('#ed-pay', back).value, paid: $('#ed-paid', back).value === '1', notify: notify.checked,
        items: lines.map(function (l) { return { id: l.id, price: Number(l.price) || 0 }; })
      };
      if (!locked) { changes.start = $('#ed-start', back).value; changes.end = $('#ed-end', back).value; changes.pickup = pickMode(); }
      var save = $('[data-ed-save]', back);
      B.busy(save, true);
      B.api('admin.edit', { numero: r.numero, changes: changes }).then(function (d) {
        close();
        B.toast('Réservation ' + r.numero + ' modifiée' + (d.mailed ? ', récapitulatif envoyé par mail.' : '.'));
        refresh();
      }).catch(function (e) {
        B.busy(save, false);
        if (handleAuth(e)) return;
        if (e.code === 'indisponible' && e.details && e.details.items) renderItems(e.details.items);
        showErr(e.message);
      });
    });
    syncNotify();
    renderItems();
    loadCatalog();
    setTimeout(function () { var f = $('#ed-name', back); if (f) f.focus(); }, 30);
  }

  function openNew() {
    var back = document.createElement('div');
    back.className = 'modal-backdrop';
    var s = st.settings || {};
    var t0 = D.today(), sat = t0;
    while (sat.getDay() !== 6) sat = D.add(sat, 1);
    back.innerHTML = '<form class="modal" role="dialog" aria-modal="true" aria-labelledby="new-title" novalidate>' +
      '<div class="modal-head"><h2 id="new-title">Nouvelle réservation</h2><button type="button" class="icon-btn icon-btn-sm" data-close aria-label="Fermer">' + B.icon('x', 16) + '</button></div>' +
      '<p class="hint" style="margin-top:-8px">Pour un étudiant passé au local ou qui a écrit au BDS. Il reçoit le mail de confirmation.</p>' +
      '<div class="grid-2">' + fld('n-email', 'Mail de l’étudiant', '<input id="n-email" type="email" autocomplete="off" required>') + fld('n-name', 'Prénom et nom', '<input id="n-name" autocomplete="off" required>') + '</div>' +
      '<div class="grid-2">' + fld('n-start', 'Premier jour', '<input id="n-start" type="date" value="' + D.ymd(sat) + '" min="' + D.ymd(t0) + '">') +
      fld('n-end', 'Dernier jour', '<input id="n-end" type="date" value="' + D.ymd(D.add(sat, 1)) + '" min="' + D.ymd(t0) + '">') + '</div>' +
      '<div class="field"><span class="field-label">Retrait</span><div class="seg seg-sm" role="radiogroup"><button type="button" role="radio" aria-checked="true" data-n-pick="creneau">Au créneau</button>' +
      '<button type="button" role="radio" aria-checked="false" data-n-pick="rdv">Sur rendez-vous</button></div></div>' +
      '<div class="field"><span class="field-label">Matériel <span class="muted" data-n-total></span></span><div class="pick-list" data-n-items><p class="hint" style="padding:14px">Chargement…</p></div></div>' +
      '<div class="grid-2" data-n-ski hidden>' + fld('n-height', 'Taille (cm)', '<input id="n-height" inputmode="numeric">') + fld('n-weight', 'Poids (kg)', '<input id="n-weight" inputmode="numeric">') + '</div>' +
      '<div class="field" data-n-ski hidden><span class="field-label">Niveau</span><div class="seg seg-sm" role="radiogroup">' +
      ['Débutant', 'Intermédiaire', 'Confirmé'].map(function (l) { return '<button type="button" role="radio" aria-checked="false" data-n-level="' + l + '">' + l + '</button>'; }).join('') + '</div></div>' +
      '<div class="grid-2">' + fld('n-phone', 'Téléphone (facultatif)', '<input id="n-phone" type="tel">') +
      '<div class="field"><label for="n-pay">Paiement</label><div class="input"><select id="n-pay"><option value="surplace">À payer au local</option><option value="paye">Déjà payé</option></select></div></div></div>' +
      '<div class="notice notice-error form-error" data-n-error role="alert"></div>' +
      '<div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap"><button type="button" class="btn btn-light" data-close>Annuler</button><button type="submit" class="btn btn-dark" data-n-submit>Créer la réservation</button></div></form>';
    document.body.appendChild(back);
    document.body.style.overflow = 'hidden';
    var form = $('form', back);
    var pick = 'creneau', level = '', catalog = [];
    var close = function () { back.remove(); document.body.style.overflow = ''; };
    var err = function (m) { var b = $('[data-n-error]', back); b.innerHTML = B.icon('alert', 18) + '<span>' + esc(m) + '</span>'; b.classList.add('show'); };

    function loadItems() {
      var start = $('#n-start', back).value, end = $('#n-end', back).value;
      var box = $('[data-n-items]', back);
      if (!start || !end) { box.innerHTML = '<p class="hint" style="padding:14px">Choisis les dates.</p>'; return; }
      box.innerHTML = '<p class="hint" style="padding:14px">Chargement…</p>';
      B.api('catalogue', { start: start, end: end, pickup: pick }, { method: 'GET' }).then(function (d) {
        catalog = d.items;
        var checked = {};
        $$('[data-n-item]:checked', back).forEach(function (c) { checked[c.value] = true; });
        box.innerHTML = d.items.map(function (it) {
          var off = it.available === false;
          return '<label class="' + (off ? 'off' : '') + '"><input type="checkbox" data-n-item value="' + esc(it.id) + '"' + (off ? ' disabled' : '') + (checked[it.id] && !off ? ' checked' : '') + '>' +
            B.icon(B.catIcon(it.category), 15) + '<span>' + esc(B.item.fullName(it)) + (it.sizeLabel ? ' · ' + esc(it.sizeLabel) : '') + ' <span class="muted">' + esc(it.id) + (off ? ' · déjà pris' : '') + '</span></span>' +
            '<span class="price">' + (off ? '' : B.price(it.periodPrice)) + '</span></label>';
        }).join('');
        sync();
      }).catch(function (e) { box.innerHTML = '<p class="error-text" style="padding:14px">' + esc(e.message) + '</p>'; });
    }
    function selected() { return $$('[data-n-item]:checked', back).map(function (c) { return c.value; }); }
    function sync() {
      var ids = selected();
      var items = catalog.filter(function (it) { return ids.indexOf(it.id) >= 0; });
      var hasSkis = items.some(function (it) { return it.category === 'skis'; });
      $$('[data-n-ski]', back).forEach(function (el) { el.hidden = !hasSkis; });
      var total = items.reduce(function (a, it) { return a + (it.periodPrice || 0); }, 0);
      $('[data-n-total]', back).textContent = items.length ? '· ' + B.plural(items.length, 'article', 'articles') + ', ' + total + ' €' : '';
    }
    back.addEventListener('click', function (e) {
      if (e.target === back) return close();
      var b = e.target.closest('button');
      if (!b) return;
      if (b.hasAttribute('data-close')) close();
      if (b.hasAttribute('data-n-pick')) {
        pick = b.getAttribute('data-n-pick');
        $$('[data-n-pick]', back).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
        loadItems();
      }
      if (b.hasAttribute('data-n-level')) {
        level = b.getAttribute('data-n-level');
        $$('[data-n-level]', back).forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
      }
    });
    back.addEventListener('change', function (e) {
      if (e.target.id === 'n-start' || e.target.id === 'n-end') {
        if (e.target.id === 'n-start' && $('#n-end', back).value < e.target.value) $('#n-end', back).value = e.target.value;
        loadItems();
      }
      if (e.target.hasAttribute('data-n-item')) sync();
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      $('[data-n-error]', back).classList.remove('show');
      var ids = selected();
      if (!ids.length) return err('Coche au moins un article.');
      var payload = {
        email: $('#n-email', back).value.trim(), name: $('#n-name', back).value.trim(), phone: $('#n-phone', back).value.trim(),
        start: $('#n-start', back).value, end: $('#n-end', back).value, pickup: pick, items: ids, payment: 'surplace',
        height: $('#n-height', back).value, weight: $('#n-weight', back).value, level: level, remarks: 'Créée par un admin'
      };
      var paid = $('#n-pay', back).value === 'paye';
      var btn = $('[data-n-submit]', back);
      B.busy(btn, true);
      B.api('admin.create', payload).then(function (d) {
        var num = d.reservation.numero;
        return (paid ? B.api('admin.update', { numero: num, changes: { paid: true } }) : Promise.resolve()).then(function () {
          close();
          B.toast('Réservation ' + num + ' créée, mail envoyé à l’étudiant.');
          refresh();
        });
      }).catch(function (e2) { B.busy(btn, false); if (!handleAuth(e2)) err(e2.message); });
    });
    document.addEventListener('keydown', function esc2(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc2); } });
    loadItems();
    setTimeout(function () { $('#n-email', back).focus(); }, 30);
  }
  function fld(id, label, inner) { return '<div class="field"><label for="' + id + '">' + label + '</label><div class="input">' + inner + '</div></div>'; }

  B.on('session', function (s) { if (!s) start(); });
  start();
})();
