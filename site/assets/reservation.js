/* Finaliser une réservation : connexion par code, infos, paiement */
(function () {
  'use strict';
  var B = window.BDS, D = B.date, $ = B.$, $$ = B.$$, esc = B.esc;
  var root = $('[data-content]');
  var LEVELS = ['Débutant', 'Intermédiaire', 'Confirmé'];

  var st = {
    settings: null, cat: null, period: null, byId: {}, lines: [], poles: [], total: 0,
    payment: B.store.get('bds.payment', 'helloasso'), detailsOpen: false, busyItems: [], submitting: false
  };
  var profile = B.store.get('bds.profile', {}) || {};

  function saveProfile() { B.store.set('bds.profile', profile); }
  function isRdv() { return B.cart.get().pickup === 'rdv' || !!(st.period && st.period.tooLate); }
  /** Numéro joignable sur WhatsApp : au moins 9 chiffres (même règle que l'API). */
  function validPhone(v) {
    var t = String(v || '').trim();
    if (!/^\+?[\d\s.\-()]+$/.test(t)) return false;
    var n = t.replace(/\D/g, '').length;
    return n >= 9 && n <= 15;
  }
  function nameFromEmail(email) {
    var local = String(email || '').split('@')[0].replace(/[0-9]+/g, '');
    return local.split(/[._-]+/).filter(Boolean).map(B.cap).join(' ');
  }

  // ---------------------------------------------------------------- données
  function load() {
    var cart = B.cart.get();
    if (!cart.items.length) return renderEmpty('cart');
    Promise.all([B.settings(), cart.start && cart.end ? B.api('catalogue', { start: cart.start, end: cart.end, pickup: cart.pickup }, { method: 'GET' }) : null])
      .then(function (res) {
        st.settings = res[0];
        if (!res[1]) return renderEmpty('dates');
        var cat = res[1];
        st.period = cat.period;
        st.byId = {};
        cat.items.forEach(function (it) { st.byId[it.id] = it; });
        if (st.period.tooLate && cart.pickup !== 'rdv') { B.cart.setPickup('rdv'); return load(); }
        compute();
        render();
        // l'autre mode de retrait est chargé d'avance : le changer devient instantané
        if (!st.period.tooLate && !B.slots.pickupSlot(cart.start, st.settings.slots).passed) B.prefetchCatalogue({ start: cart.start, end: cart.end, pickup: cart.pickup === 'rdv' ? 'creneau' : 'rdv' });
      })
      .catch(function (e) { renderError(e); });
  }

  function compute() {
    var cart = B.cart.get();
    st.lines = cart.items.map(function (id) { return st.byId[id] || { id: id, missing: true, category: '', price: 0, periodPrice: 0 }; });
    var skis = st.lines.filter(function (it) { return it.category === 'skis' && !it.missing && it.available !== false; }).length;
    var freePoles = Object.keys(st.byId).map(function (k) { return st.byId[k]; })
      .filter(function (it) { return it.category === 'batons' && it.available !== false; })
      .sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    st.poles = cart.poles ? freePoles.slice(0, skis) : [];
    st.polesShort = cart.poles && freePoles.length < skis;
    st.skis = skis;
    st.total = st.lines.reduce(function (a, it) { return a + (it.missing || it.available === false ? 0 : it.periodPrice); }, 0);
  }

  // ---------------------------------------------------------------- affichages simples
  function renderEmpty(kind) {
    var cart = B.cart.get();
    var dates = kind === 'dates';
    root.innerHTML = '<div class="checkout"><div class="checkout-steps"><div class="card card-lift"><div class="empty" style="margin:0;background:none;padding:24px 8px">' +
      B.icon(dates ? 'calendar' : 'bag', 28) + '<h3>' + (dates ? 'Choisis tes dates' : 'Ton panier est vide') + '</h3><p>' +
      (dates ? 'Indique quand tu pars : on vérifie que ton matériel est libre et on calcule le prix.' : 'Ajoute des skis, des chaussures ou un casque depuis le catalogue.') + '</p>' +
      (dates ? '<button type="button" class="btn btn-dark btn-lg" data-dates>Choisir mes dates</button>' : '<a class="btn btn-dark btn-lg" href="index.html#materiel">Voir le matériel</a>') +
      '</div></div></div></div>';
    if (dates && cart.items.length) {
      $('[data-dates]', root).addEventListener('click', openDates);
    }
  }

  function renderError(e) {
    root.innerHTML = '<div class="checkout"><div class="checkout-steps"><div class="card"><div class="empty" style="margin:0;background:none">' + B.icon('alert', 26) +
      '<h3>Impossible de charger ta réservation</h3><p>' + esc(e.message) + '</p><button type="button" class="btn btn-dark" data-retry>Réessayer</button></div></div></div></div>';
    $('[data-retry]', root).addEventListener('click', load);
  }

  function openDates() {
    var cart = B.cart.get();
    var s = st.settings || {};
    B.datePicker({
      start: cart.start, end: cart.end, maxDays: s.maxDays || 14, slots: s.slots || [],
      onApply: function (start, end) { var c = B.cart.get(); c.start = start; c.end = end; c.pickup = 'creneau'; B.cart.save(c); st.busyItems = []; load(); }
    });
  }

  // ---------------------------------------------------------------- page complète
  function render() {
    var session = B.session.get();
    var hasSkis = st.skis > 0;
    $('[data-secure]') && ($('[data-secure]').hidden = !st.settings.onlinePayment);
    root.innerHTML =
      '<div class="checkout">' +
      '<section class="mobile-summary card card-lift" aria-label="Récapitulatif">' + mobileSummary() + '</section>' +
      '<div class="checkout-steps">' +
      '<section class="card step ' + (session ? 'done' : 'active') + '" data-step="1" aria-labelledby="t-step1">' +
      stepHead(1, 'Ton adresse étudiante', session ? 'Tu es connecté avec ton adresse étudiante.' : 'On t’envoie un code pour vérifier que tu es bien étudiant.', 't-step1') +
      '<div class="step-body" data-login></div></section>' +
      '<section class="card step' + (session ? ' active' : '') + '" data-step="2" aria-labelledby="t-step2">' +
      stepHead(2, hasSkis ? 'Tes infos et tes fixations' : 'Tes infos', hasSkis ? 'Pour te prévenir et régler tes skis à ta taille, ton poids et ton niveau.' : 'Pour te prévenir si besoin.', 't-step2') +
      '<div class="step-body">' + infoFields(hasSkis) + '</div></section>' +
      '<section class="card step" data-step="3" aria-labelledby="t-step3">' +
      stepHead(3, 'Paiement', payDesc(), 't-step3') + '<div class="step-body">' + payBlock() + '</div></section>' +
      '<p class="commit" data-commit>' + commitText() + '</p>' +
      '<div class="notice notice-error form-error" data-form-error role="alert"></div>' +
      '<button type="button" class="btn btn-dark btn-xl btn-block" data-submit></button>' +
      '</div>' +
      '<aside class="checkout-aside card card-lift" aria-label="Récapitulatif">' + summary() + '</aside>' +
      '</div>';
    renderLogin();
    updateSubmit();
  }

  function stepHead(n, title, desc, id) {
    return '<div class="step-head"><span class="step-num">' + n + '</span><div class="step-titles"><h2 id="' + id + '">' + esc(title) + '</h2><p>' + esc(desc) + '</p></div></div>';
  }

  function renderLogin() {
    var box = $('[data-login]', root);
    var s = B.session.get();
    if (s) {
      box.innerHTML = '<div class="connected"><span class="circle">' + B.icon('check', 15, { sw: 2.4 }) + '</span><span style="flex:1;min-width:0">Connecté avec <strong>' +
        esc(s.email) + '</strong></span><button type="button" class="link-btn" data-logout>Changer d’adresse</button></div>';
      $('[data-logout]', box).addEventListener('click', function () { B.session.clear(); render(); });
      if (!profile.name) {
        profile.name = nameFromEmail(s.email);
        var n = $('#f-name', root);
        if (n && !n.value) n.value = profile.name;
      }
      return;
    }
    B.mountLogin(box, {
      email: profile.email,
      onCodeSent: function (email) { profile.email = email; saveProfile(); },
      onLogin: function (sess) {
        if (!profile.name) profile.name = nameFromEmail(sess.email);
        saveProfile();
        B.toast('C’est bon, tu es connecté.');
        render();
        var next = $('#f-name', root);
        if (next) next.focus();
      }
    });
  }

  function infoFields(hasSkis) {
    var html = '<div class="grid-2">' +
      field('f-name', 'Ton prénom et ton nom', '<input id="f-name" autocomplete="name" value="' + esc(profile.name || '') + '" placeholder="Léa Martin">') +
      field('f-phone', isRdv() ? 'Ton numéro WhatsApp' : 'Téléphone <span class="muted">(facultatif)</span>',
        '<input id="f-phone" type="tel" inputmode="tel" autocomplete="tel" value="' + esc(profile.phone || '') + '" placeholder="06 12 34 56 78">') +
      '</div>';
    if (hasSkis) {
      html += '<div class="grid-2">' +
        field('f-height', 'Ta taille', '<input id="f-height" inputmode="numeric" value="' + esc(profile.height || '') + '" placeholder="170"><span class="unit">cm</span>') +
        field('f-weight', 'Ton poids', '<input id="f-weight" inputmode="numeric" value="' + esc(profile.weight || '') + '" placeholder="65"><span class="unit">kg</span>') +
        '</div>' +
        '<div class="field"><span class="field-label" id="lbl-level">Ton niveau</span><div class="seg" role="radiogroup" aria-labelledby="lbl-level">' +
        LEVELS.map(function (l) {
          return '<button type="button" role="radio" aria-checked="' + (profile.level === l) + '" data-level="' + l + '">' + l + '</button>';
        }).join('') + '</div><p class="error-text" data-err="level" hidden></p></div>';
    }
    html += '<p class="lock-note">' + B.icon('lock', 15) + (hasSkis ? 'Ces infos servent uniquement à ta location et au réglage de tes fixations.' : 'Ces infos servent uniquement à ta location.') + '</p>';
    return html;
  }

  function field(id, label, inner) {
    return '<div class="field"><label for="' + id + '">' + label + '</label><div class="input">' + inner + '</div><p class="error-text" data-err="' + id + '" hidden></p></div>';
  }

  function payDesc() {
    if (!st.total) return 'Rien à payer pour cette location.';
    var what = st.skis ? 'pour tout le matériel, bâtons compris.' : 'pour tout le matériel.';
    return st.total + ' € ' + what;
  }

  function pickupDayText() {
    if (st.period.mode === 'rdv' || st.period.tooLate) return 'Au local, au moment du retrait';
    return 'Au local, le ' + D.long(D.parse(st.period.pickup)).toLowerCase();
  }

  function payBlock() {
    if (!st.total) return '<div class="notice">' + B.icon('info', 18) + '<span>Pas de paiement : il ne reste qu’à confirmer.</span></div>';
    if (!st.settings.onlinePayment) {
      st.payment = 'surplace';
      return '<div class="notice">' + B.icon('euro', 18) + '<span><strong>' + esc(pickupDayText()) + '.</strong> Tu paies ' + st.total + ' € au moment de récupérer ton matériel.</span></div>';
    }
    var opt = function (val, title, sub) {
      return '<label class="pay-opt"><input type="radio" name="paiement" value="' + val + '"' + (st.payment === val ? ' checked' : '') + '>' +
        '<span><strong>' + title + '</strong><span>' + esc(sub) + '</span></span></label>';
    };
    return '<div class="pay-opts" role="radiogroup" aria-label="Moyen de paiement">' +
      opt('helloasso', 'En ligne', 'Par carte bancaire, avec HelloAsso') + opt('surplace', 'Au retrait', pickupDayText()) + '</div>';
  }

  function commitText() {
    var due = D.parse(st.period.due);
    return 'En confirmant, tu t’engages à rendre le matériel le <strong>' + esc(D.long(due).toLowerCase()) + '</strong>' +
      (st.period.dueSlot ? ', ' + esc(B.slots.when(st.period.dueSlot)) : '') + '.';
  }

  // ---------------------------------------------------------------- récapitulatif
  function itemRow(it, size) {
    var off = it.missing || it.available === false || st.busyItems.indexOf(it.id) >= 0;
    var details = it.missing ? 'N’est plus proposé' : off ? 'Déjà réservé sur ces dates' : B.item.details(it);
    var price = off ? '' : it.category === 'batons' ? '<span class="tag tag-ok">Offert</span>' : '<span class="price">' + it.periodPrice + ' €</span>';
    var name = it.missing ? it.id : B.item.fullName(it);
    return '<li class="sum-item' + (off ? ' is-off' : '') + '">' + (it.missing ? '<span class="thumb" style="width:' + size + 'px;height:' + size + 'px"></span>' : B.thumb(it, size)) +
      '<span class="sum-item-text"><strong>' + esc(name) + '</strong><span>' + esc(details) + '</span></span>' + price +
      '<button type="button" class="remove-x" data-remove="' + esc(it.id) + '" aria-label="Retirer ' + esc(name) + '">' + B.icon('x', 16) + '</button></li>';
  }

  function polesRow(size) {
    if (!st.skis) return '';
    var cart = B.cart.get();
    if (!cart.poles) return '<li><button type="button" class="link-btn" data-poles="on" style="font-size:14px">+ Ajouter des bâtons (offerts)</button></li>';
    if (!st.poles.length) return '<li class="hint">Plus de bâtons libres sur ces dates, désolé.</li>';
    var label = st.poles.length > 1 ? st.poles.length + ' paires de bâtons' : 'Bâtons';
    return '<li class="sum-item">' + B.thumb({ category: 'batons' }, size) +
      '<span class="sum-item-text"><strong>' + label + '</strong><span>' + (st.polesShort ? 'Il n’en reste pas assez pour toutes les paires' : 'Avec les skis') + '</span></span>' +
      '<span class="tag tag-ok">Offert</span><button type="button" class="remove-x" data-poles="off" aria-label="Retirer les bâtons">' + B.icon('x', 16) + '</button></li>';
  }

  function pickupInfo() {
    if (st.period.mode === 'rdv' || st.period.tooLate) return { day: 'Sur rendez-vous', hours: 'On t’écrit sur WhatsApp pour fixer le moment' };
    var d = D.parse(st.period.pickup);
    return { day: D.short(d), hours: D.hours(st.period.pickupSlot) };
  }

  function pickupChoice(where) {
    var cart = B.cart.get();
    var rid = 'f-rdv-' + where;
    // créneau calculé ici : en mode rendez-vous, period.pickup de l'API est la veille du départ, pas le jour du créneau
    var ps = B.slots.pickupSlot(st.period.start, st.settings.slots);
    var passed = st.period.tooLate || ps.passed;
    var rdv = passed || cart.pickup === 'rdv';
    var head = passed
      ? '<p class="hint" style="margin-top:14px">Le créneau du ' + esc(D.long(ps.date).toLowerCase()) + ' est passé : on s’arrange pour un rendez-vous.</p>'
      : '<div class="seg seg-sm pickup-choice" role="radiogroup" aria-label="Retrait du matériel">' +
        '<button type="button" role="radio" data-pickup="creneau" aria-checked="' + !rdv + '">' + esc(D.short(ps.date)) + '</button>' +
        '<button type="button" role="radio" data-pickup="rdv" aria-checked="' + rdv + '">Sur rendez-vous</button></div>';
    return head + (rdv ? '<div class="field" style="margin-top:12px"><label for="' + rid + '">Tes disponibilités pour le retrait</label><div class="input"><input id="' + rid + '" data-rdv value="' +
      esc(profile.rdv || '') + '" placeholder="Ex. mardi après 18 h"></div></div>' + rdvNote() : '');
  }

  /** Rendez-vous : on écrit sur WhatsApp après la confirmation, et le lien de la communauté du BDS s'il est réglé. */
  function rdvNote() {
    var link = st.settings && st.settings.community;
    return '<p class="hint rdv-note">' + B.icon('info', 15) + '<span>Après la confirmation, un membre du pôle t’écrit sur WhatsApp pour fixer le moment.' +
      (link ? ' Pas encore dans la communauté WhatsApp du BDS ? <a href="' + esc(link) + '" target="_blank" rel="noopener">Rejoins-la</a>.' : '') + '</span></p>';
  }

  function summary() {
    var s = D.parse(st.period.start), e = D.parse(st.period.end);
    var count = st.lines.length + st.poles.length;
    var pk = pickupInfo();
    var ret = D.parse(st.period.due);
    return '<div class="sum-head"><h2>Ta réservation</h2><span class="muted" style="font-size:14px">' + B.plural(count, 'article', 'articles') + '</span></div>' +
      '<div class="sum-dates"><span class="circle">' + B.icon('calendar', 18) + '</span><span class="sum-dates-text"><strong>' + esc(D.range(s, e)) +
      '</strong><span>' + D.days(st.period.days) + ' d’utilisation</span></span><button type="button" class="link-btn" data-change-dates style="font-size:13px">Modifier</button></div>' +
      '<ul class="sum-list">' + st.lines.map(function (it) { return itemRow(it, 72); }).join('') + polesRow(72) + '</ul>' +
      '<div class="divider"></div>' +
      '<div class="info-lines">' + infoLine('pin', 'Retrait au local', pk.day + (pk.hours && st.period.mode !== 'rdv' ? ', ' + pk.hours : '')) +
      infoLine('return', 'Retour au local', D.short(ret) + (st.period.dueSlot ? ', ' + D.hours(st.period.dueSlot) : '')) + '</div>' +
      pickupChoice('a') +
      '<div class="divider"></div>' +
      '<div class="total-row"><span>Total</span><span data-total>' + st.total + ' €</span></div>' +
      '<p class="hint" style="margin-top:6px">Calculé pour ' + D.days(st.period.days) + ' d’utilisation.</p>' + depositNote();
  }

  function depositNote() {
    var d = st.settings && st.settings.deposit;
    if (!(d > 0)) return '';
    return '<p class="deposit-note">' + B.icon('lock', 17) + '<span><strong>Caution : ' + d + ' €</strong> à laisser au retrait, en espèces, ' +
      'par chèque ou avec HelloAsso. Elle t’est rendue au retour du matériel. S’il revient visiblement plus abîmé qu’au retrait, ' +
      'une partie peut en être retenue.</span></p>';
  }

  function mobileSummary() {
    var all = st.lines.concat(st.poles.length ? [{ category: 'batons', id: 'poles' }] : []);
    var pk = pickupInfo();
    var ret = D.parse(st.period.due);
    var s = D.parse(st.period.start), e = D.parse(st.period.end);
    return '<div style="display:flex;align-items:center;gap:10px"><div style="display:flex;gap:6px">' +
      all.slice(0, 3).map(function (it) { return it.missing ? '' : B.thumb(it, 56, 12); }).join('') + '</div>' +
      '<div style="margin-left:auto;text-align:right"><p style="font-size:26px;font-weight:600;line-height:1.1;letter-spacing:-.03em">' + st.total + ' €</p>' +
      '<p class="hint" style="margin-top:2px;font-size:12.5px">' + B.plural(st.lines.length + st.poles.length, 'article', 'articles') + '</p></div></div>' +
      '<div class="info-lines" style="margin-top:18px;gap:12px">' +
      infoLine('calendar', 'Dates · ' + D.days(st.period.days), D.range(s, e), true) +
      infoLine('pin', 'Retrait au local', pk.day + (pk.hours && st.period.mode !== 'rdv' ? ', ' + pk.hours : '')) +
      infoLine('return', 'Retour au local', D.short(ret) + (st.period.dueSlot ? ', ' + D.hours(st.period.dueSlot) : '')) + '</div>' +
      pickupChoice('m') + depositNote() +
      '<div data-m-details' + (st.detailsOpen ? '' : ' hidden') + '><div class="divider" style="margin:18px 0"></div><ul class="sum-list" style="margin:0">' +
      st.lines.map(function (it) { return itemRow(it, 56); }).join('') + polesRow(56) + '</ul></div>' +
      '<button type="button" class="btn btn-ghost btn-block" data-toggle-details style="margin-top:10px">' + (st.detailsOpen ? 'Masquer le détail' : 'Voir le détail') + ' ' +
      B.icon('chevron', 16) + '</button>';
  }

  function infoLine(icon, label, value, withLink) {
    return '<div class="info-line"><span class="circle">' + B.icon(icon, 17) + '</span><span class="info-line-text"><span>' + esc(label) + '</span><span>' + esc(value) +
      (withLink ? ' <button type="button" class="link-btn" data-change-dates style="font-size:13px;margin-left:4px">Modifier</button>' : '') + '</span></span></div>';
  }

  function updateSubmit() {
    var btn = $('[data-submit]', root);
    if (!btn) return;
    var online = st.settings.onlinePayment && st.total > 0 && st.payment === 'helloasso';
    btn.innerHTML = (online ? 'Confirmer et payer ' + st.total + ' €' : 'Confirmer la réservation') + ' ' + B.icon('arrow', 18, { sw: 2 });
  }

  function showError(msg, extraHtml) {
    var box = $('[data-form-error]', root);
    box.innerHTML = B.icon('alert', 18) + '<span>' + esc(msg) + (extraHtml || '') + '</span>';
    box.classList.add('show');
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function fieldError(id, msg) {
    var p = $('[data-err="' + id + '"]', root);
    if (p) { p.textContent = msg || ''; p.hidden = !msg; }
    var inp = $('#' + id, root);
    if (inp) inp.closest('.input').classList.toggle('is-invalid', !!msg);
  }

  // ---------------------------------------------------------------- interactions
  root.addEventListener('input', function (e) { onInput(e); });
  root.addEventListener('change', function (e) { onChange(e); });
  function onInput(e) {
    var t = e.target;
    var map = { 'f-name': 'name', 'f-phone': 'phone', 'f-height': 'height', 'f-weight': 'weight' };
    if (t.hasAttribute('data-rdv')) { profile.rdv = t.value; saveProfile(); return; }
    if (map[t.id]) { profile[map[t.id]] = t.value; saveProfile(); fieldError(t.id, ''); }
  }
  function onChange(e) {
    if (e.target.name === 'paiement') {
      st.payment = e.target.value;
      B.store.set('bds.payment', st.payment);
      updateSubmit();
    }
  }

  root.addEventListener('click', function (e) {
    var t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-level')) {
      profile.level = t.getAttribute('data-level');
      saveProfile();
      $$('[data-level]', root).forEach(function (b) { b.setAttribute('aria-checked', String(b === t)); });
      fieldError('level', '');
    } else if (t.hasAttribute('data-remove')) {
      B.cart.remove(t.getAttribute('data-remove'));
      st.busyItems = st.busyItems.filter(function (x) { return x !== t.getAttribute('data-remove'); });
      if (!B.cart.get().items.length) return renderEmpty('cart');
      compute(); render();
    } else if (t.hasAttribute('data-poles')) {
      B.cart.setPoles(t.getAttribute('data-poles') === 'on');
      compute(); render();
    } else if (t.hasAttribute('data-pickup')) {
      var mode = t.getAttribute('data-pickup');
      if ((B.cart.get().pickup === 'rdv' ? 'rdv' : 'creneau') === mode) return;
      B.cart.setPickup(mode);
      // le bouton bascule tout de suite, le reste suit dès que le catalogue est là
      $$('[data-pickup]', root).forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-pickup') === mode)); });
      $$('.pickup-choice', root).forEach(function (g) { g.classList.add('is-loading'); });
      load();
    } else if (t.hasAttribute('data-change-dates')) {
      openDates();
    } else if (t.hasAttribute('data-toggle-details')) {
      st.detailsOpen = !st.detailsOpen;
      $('.mobile-summary', root).innerHTML = mobileSummary();
    } else if (t.hasAttribute('data-submit')) {
      submit(t);
    } else if (t.hasAttribute('data-drop-busy')) {
      var c = B.cart.get();
      c.items = c.items.filter(function (id) { return st.busyItems.indexOf(id) < 0; });
      B.cart.save(c);
      st.busyItems = [];
      if (!c.items.length) return renderEmpty('cart');
      load();
    }
  });

  function submit(btn) {
    if (st.submitting) return;
    $('[data-form-error]', root).classList.remove('show');
    var session = B.session.get();
    if (!session) {
      showError('Connecte-toi d’abord avec ton adresse étudiante (étape 1).');
      var m = $('[data-login] input', root);
      if (m) setTimeout(function () { m.focus(); }, 400);
      return;
    }
    var bad = st.lines.filter(function (it) { return it.missing || it.available === false || st.busyItems.indexOf(it.id) >= 0; });
    if (bad.length) {
      st.busyItems = bad.map(function (it) { return it.id; });
      return showError('Certains articles ne sont plus libres sur ces dates.', ' <button type="button" class="link-btn" data-drop-busy>Les retirer</button>');
    }
    var ok = true;
    var name = ($('#f-name', root).value || '').trim();
    if (name.length < 2) { fieldError('f-name', 'Indique ton prénom et ton nom.'); ok = false; }
    if (isRdv() && !validPhone($('#f-phone', root).value)) {
      fieldError('f-phone', 'Indique ton numéro WhatsApp : on t’écrit pour fixer le rendez-vous.');
      ok = false;
    }
    var payload = {
      start: st.period.start, end: st.period.end, pickup: B.cart.get().pickup === 'rdv' || st.period.tooLate ? 'rdv' : 'creneau',
      items: st.lines.map(function (it) { return it.id; }).concat(st.poles.map(function (p) { return p.id; })),
      name: name, phone: ($('#f-phone', root).value || '').trim(),
      payment: st.settings.onlinePayment && st.total > 0 ? st.payment : 'surplace'
    };
    if (payload.pickup === 'rdv' && profile.rdv) payload.remarks = 'Disponibilités : ' + profile.rdv;
    if (st.skis) {
      var h = Number(String($('#f-height', root).value).replace(',', '.'));
      var w = Number(String($('#f-weight', root).value).replace(',', '.'));
      if (!(h >= 100 && h <= 230)) { fieldError('f-height', 'Ta taille en centimètres, par exemple 170.'); ok = false; }
      if (!(w >= 25 && w <= 160)) { fieldError('f-weight', 'Ton poids en kilos, par exemple 65.'); ok = false; }
      if (LEVELS.indexOf(profile.level) < 0) { fieldError('level', 'Choisis ton niveau.'); ok = false; }
      payload.height = h; payload.weight = w; payload.level = profile.level;
    }
    if (!ok) {
      var first = $('.is-invalid input, [data-err]:not([hidden])', root);
      if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    st.submitting = true;
    B.busy(btn, true);
    B.api('reservation.create', payload).then(function (d) {
      var r = d.reservation;
      B.store.set('bds.last', { numero: r.numero, paymentError: d.paymentError || '', fresh: true }, sessionStorage);
      B.cart.clear();
      if (d.payment && d.payment.redirectUrl) {
        btn.innerHTML = 'Redirection vers HelloAsso…';
        location.href = d.payment.redirectUrl;
      } else {
        location.href = 'confirmation.html?resa=' + encodeURIComponent(r.numero);
      }
    }).catch(function (e) {
      st.submitting = false;
      B.busy(btn, false);
      if (e.code === 'indisponible') {
        st.busyItems = (e.details && e.details.items) || [];
        $('.checkout-aside', root).innerHTML = summary();
        $('.mobile-summary', root).innerHTML = mobileSummary();
        showError(e.message, ' <button type="button" class="link-btn" data-drop-busy>Les retirer du panier</button>');
      } else if (e.code === 'session') {
        render();
        showError(e.message);
      } else if (e.code === 'telephone') {
        fieldError('f-phone', e.message);
        showError(e.message);
      } else if (e.code === 'trop_tard') {
        B.cart.setPickup('rdv');
        load();
        B.toast(e.message, 'warn', 6000);
      } else {
        showError(e.message);
      }
    });
  }

  B.on('session', function () { if (st.period && !st.submitting) render(); });
  load();
})();
