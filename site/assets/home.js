/* Accueil et catalogue */
(function () {
  'use strict';
  var B = window.BDS, D = B.date, $ = B.$, $$ = B.$$, esc = B.esc;

  var CATS = [
    { key: 'skis', label: 'Skis', unit: 'paires', one: 'paire' },
    { key: 'chaussures', label: 'Chaussures', unit: 'paires', one: 'paire' },
    { key: 'snowboards', label: 'Snowboard', unit: 'snowboards', one: 'snowboard' },
    { key: 'casques', label: 'Casques', unit: 'casques', one: 'casque' }
  ];
  var GAMME_ORDER = ['haut de gamme', 'moyenne gamme', 'moyenne a bas de gamme', 'bas de gamme', 'tres bas de gamme'];
  var ETATS = [['tres bon', 'Très bon'], ['bon', 'Bon'], ['correct', 'Correct'], ['mauvais', 'Usé']];
  var mq = window.matchMedia('(max-width: 760px)');

  var state = {
    settings: null, items: [], byId: {}, period: null, loading: true, error: null,
    cat: B.store.get('bds.cat', 'skis', sessionStorage) || 'skis', sort: 'size', dir: 1, view: 'grid', showAll: false,
    f: freshFilters(), pendingAdd: null, req: 0
  };
  if (!CATS.some(function (c) { return c.key === state.cat; })) state.cat = 'skis';

  function freshFilters() { return { gammes: {}, etats: {}, min: null, max: null, hideBusy: false }; }
  function catInfo(k) { return CATS.filter(function (c) { return c.key === k; })[0] || CATS[0]; }
  function sizeNum(it) { var n = parseFloat(String(it.size).replace(',', '.')); return isNaN(n) ? null : n; }
  function gammeRank(it) { var i = GAMME_ORDER.indexOf(B.norm(it.gamme)); return i < 0 ? 9 : i; }
  function priceOf(it) { return state.period && typeof it.periodPrice === 'number' ? it.periodPrice : it.price; }
  function hasRange(cat) { return cat === 'skis' || cat === 'chaussures' || cat === 'snowboards'; }

  // ---------------------------------------------------------------- chargement
  function load() {
    var cart = B.cart.get();
    var params = cart.start && cart.end ? { start: cart.start, end: cart.end, pickup: cart.pickup } : {};
    var req = ++state.req;
    state.loading = true;
    state.error = null;
    if (!state.items.length) renderGrid();
    return B.api('catalogue', params, { method: 'GET' }).then(function (d) {
      if (req !== state.req) return;
      state.items = d.items;
      state.byId = {};
      d.items.forEach(function (it) { state.byId[it.id] = it; });
      state.period = d.period;
      state.loading = false;
      if (d.period && d.period.tooLate && cart.pickup !== 'rdv') {
        B.cart.setPickup('rdv');
        B.toast('Le retrait du ' + D.long(D.parse(d.period.pickup)).toLowerCase() + ' est passé : ce sera sur rendez-vous.', 'warn', 5200);
        return load();
      }
      reconcileCart();
      render();
      // l'autre mode de retrait est chargé d'avance : le changer devient instantané
      var slotPassed = d.period && (d.period.tooLate || (state.settings && B.slots.pickupSlot(d.period.start, state.settings.slots).passed));
      if (params.start && !slotPassed) B.prefetchCatalogue({ start: params.start, end: params.end, pickup: cart.pickup === 'rdv' ? 'creneau' : 'rdv' });
      if (state.pendingAdd) {
        var it = state.byId[state.pendingAdd];
        if (it && it.available !== false) B.cart.add(it.id);
        else if (it) B.toast(B.item.fullName(it) + ' est déjà réservé sur ces dates.', 'warn');
        state.pendingAdd = null;
      }
    }).catch(function (e) {
      if (req !== state.req) return;
      state.loading = false;
      state.error = e;
      render();
    });
  }

  /** Retire du panier ce qui n'existe plus ou n'est plus libre sur les dates choisies. */
  function reconcileCart() {
    var cart = B.cart.get();
    var gone = cart.items.filter(function (id) {
      var it = state.byId[id];
      return !it || (state.period && it.available === false);
    });
    if (!gone.length) return;
    cart.items = cart.items.filter(function (id) { return gone.indexOf(id) < 0; });
    B.cart.save(cart);
    var names = gone.map(function (id) { return state.byId[id] ? B.item.fullName(state.byId[id]) : id; });
    B.toast((names.length > 1 ? names.join(', ') + ' ne sont plus libres' : names[0] + ' n’est plus libre') + ' sur ces dates : retiré du panier.', 'warn', 5200);
  }

  // ---------------------------------------------------------------- affichage
  function render() {
    renderDates();
    renderTabs();
    renderFilters();
    renderGrid();
    renderCartbar();
  }

  function renderDates() {
    var cart = B.cart.get();
    var s = D.parse(cart.start), e = D.parse(cart.end);
    var label = $('[data-dates-label]');
    var chip = $('[data-date-chip-text]');
    var sub = $('[data-catalog-sub]');
    if (s && e) {
      var days = D.diff(s, e) + 1;
      label.textContent = D.range(s, e);
      label.classList.remove('is-empty');
      chip.innerHTML = esc(D.range(s, e)) + ' <span class="muted">· ' + D.days(days) + '</span> <span class="muted"><u>Modifier</u></span>';
      sub.innerHTML = 'Prix pour ' + (D.isWeekend(s, e) ? 'le week-end ' : D.days(days) + ', ') + esc(D.rangeWords(s, e)) +
        ' · <button type="button" class="link-btn" data-open-dates>Modifier</button>';
    } else {
      label.textContent = 'Choisis tes dates';
      label.classList.add('is-empty');
      chip.innerHTML = 'Choisis tes dates <span class="muted">· pour voir les prix exacts</span>';
      sub.innerHTML = 'Prix pour un week-end · <button type="button" class="link-btn" data-open-dates>Choisir mes dates</button>';
    }
    var sel = $('[data-search-pickup]');
    var settings = state.settings;
    var first = sel.options[0];
    // créneau calculé ici : en mode rendez-vous, period.pickup de l'API est la veille du départ, pas le jour du créneau
    var ps = state.period && settings ? B.slots.pickupSlot(state.period.start, settings.slots) : null;
    if (state.period && (ps || state.period.mode !== 'rdv')) {
      var passed = !!(state.period.tooLate || (ps && ps.passed));
      var pd = ps ? ps.date : D.parse(state.period.pickup);
      first.textContent = passed ? B.cap(D.JOURS[pd.getDay()]) + ' passé : sur rendez-vous' : D.short(pd) + ', ' + D.hours(ps ? ps.slot : state.period.pickupSlot);
      first.disabled = passed;
    } else if (settings && settings.slots.length) {
      first.textContent = B.cap(B.slots.text(settings.slots, 'pickup'));
      first.disabled = false;
    }
    sel.value = cart.pickup;
    $('[data-search-cat]').value = state.cat;
  }

  function renderTabs() {
    var counts = {};
    state.items.forEach(function (it) { counts[it.category] = (counts[it.category] || 0) + 1; });
    $('[data-tabs]').innerHTML = CATS.map(function (c) {
      var on = c.key === state.cat;
      return '<button type="button" role="tab" class="tab" aria-selected="' + on + '" data-cat="' + c.key + '">' + B.icon(B.catIcon(c.key), 17) +
        esc(c.label) + (counts[c.key] ? ' <span class="count">' + counts[c.key] + '</span>' : '') + '</button>';
    }).join('');
  }

  function itemsOfCat() { return state.items.filter(function (it) { return it.category === state.cat; }); }

  function bounds(list) {
    var nums = list.map(sizeNum).filter(function (n) { return n !== null; });
    if (nums.length < 2) return null;
    var lo = Math.min.apply(null, nums), hi = Math.max.apply(null, nums);
    return lo === hi ? null : { lo: Math.floor(lo), hi: Math.ceil(hi) };
  }

  function renderFilters() {
    var list = itemsOfCat();
    var f = state.f;
    var gammes = {};
    var etats = {};
    list.forEach(function (it) {
      if (it.gamme) gammes[it.gamme] = (gammes[it.gamme] || 0) + 1;
      var e = B.norm(it.etat);
      if (e) etats[e] = (etats[e] || 0) + 1;
    });
    var gKeys = Object.keys(gammes).sort(function (a, b) { return GAMME_ORDER.indexOf(B.norm(a)) - GAMME_ORDER.indexOf(B.norm(b)); });
    var html = '<div class="filters-head"><h3>Filtres</h3><button type="button" class="link-btn muted" data-clear-filters style="font-size:13px;color:var(--muted)">Tout effacer</button></div>';
    if (gKeys.length > 1) {
      html += '<fieldset><legend>Gamme</legend>' + gKeys.map(function (g) {
        var on = !Object.keys(f.gammes).length || f.gammes[g];
        return '<label class="check"><input type="checkbox" data-gamme="' + esc(g) + '"' + (on ? ' checked' : '') + '>' + esc(B.cap(g)) +
          '<span class="n">' + gammes[g] + '</span></label>';
      }).join('') + '</fieldset>';
    }
    var bd = hasRange(state.cat) ? bounds(list) : null;
    if (bd) {
      var lo = f.min === null ? bd.lo : f.min, hi = f.max === null ? bd.hi : f.max;
      var unit = state.cat === 'chaussures' ? '' : ' cm';
      var name = state.cat === 'chaussures' ? 'Pointure' : 'Taille';
      html += '<div role="group" aria-label="' + name + '"><div class="range-head"><span class="filter-title">' + name + '</span><span data-range-label>' +
        lo + ' – ' + hi + unit + '</span></div>' +
        '<div class="range"><div class="range-track"><span class="range-fill" data-range-fill></span></div>' +
        '<input type="range" data-range="min" min="' + bd.lo + '" max="' + bd.hi + '" step="1" value="' + lo + '" aria-label="' + name + ' minimale">' +
        '<input type="range" data-range="max" min="' + bd.lo + '" max="' + bd.hi + '" step="1" value="' + hi + '" aria-label="' + name + ' maximale"></div>' +
        '<div class="range-ends"><span>' + bd.lo + unit + '</span><span>' + bd.hi + unit + '</span></div></div>';
    }
    var eKeys = ETATS.filter(function (x) { return etats[x[0]]; });
    if (eKeys.length > 1) {
      html += '<fieldset><legend>État</legend><div class="chips-row">' + eKeys.map(function (x) {
        var label = x[0] === 'mauvais' ? (state.cat === 'chaussures' ? 'Usées' : state.cat === 'skis' ? 'Usés' : 'Usé') : x[1];
        return '<button type="button" class="chip" data-etat="' + x[0] + '" aria-pressed="' + !!f.etats[x[0]] + '">' + label + '</button>';
      }).join('') + '</div></fieldset>';
    }
    if (state.period) {
      html += '<div class="switch-row"><span id="lbl-hide">Masquer le matériel réservé</span><button type="button" class="switch" role="switch" aria-labelledby="lbl-hide" aria-checked="' + f.hideBusy + '" data-hide-busy></button></div>';
    }
    if (state.cat === 'skis') {
      html += '<div class="poles-card">' + B.render({ category: 'batons' }).replace('<svg class="render poles"', '<svg width="30" class="render poles"') +
        '<div><p>Bâtons offerts</p><p>Avec chaque paire de skis, tant qu’il en reste.</p></div></div>';
    }
    html += '<div class="filters-foot"><button type="button" class="btn btn-dark btn-block btn-lg" data-close-filters></button></div>';
    var box = $('[data-filters]');
    box.innerHTML = html;
    updateRangeFill();
    updateFilterFoot();
  }

  function updateRangeFill() {
    var min = $('[data-range="min"]'), max = $('[data-range="max"]'), fill = $('[data-range-fill]');
    if (!min || !fill) return;
    var lo = Number(min.min), hi = Number(min.max);
    var a = (Number(min.value) - lo) / (hi - lo) * 100, b = (Number(max.value) - lo) / (hi - lo) * 100;
    fill.style.left = a + '%';
    fill.style.right = (100 - b) + '%';
    $('[data-range-label]').textContent = min.value + ' – ' + max.value + (state.cat === 'chaussures' ? '' : ' cm');
  }

  function filtered() {
    var f = state.f;
    var gSel = Object.keys(f.gammes).filter(function (k) { return f.gammes[k]; });
    var eSel = Object.keys(f.etats).filter(function (k) { return f.etats[k]; });
    var list = itemsOfCat().filter(function (it) {
      if (Object.keys(f.gammes).length && gSel.indexOf(it.gamme) < 0) return false;
      if (eSel.length && eSel.indexOf(B.norm(it.etat)) < 0) return false;
      var n = sizeNum(it);
      if (n !== null && f.min !== null && n < f.min) return false;
      if (n !== null && f.max !== null && n > f.max) return false;
      if (f.hideBusy && state.period && it.available === false && !B.cart.has(it.id)) return false;
      return true;
    });
    var cmp = {
      size: function (a, b) { return (sizeNum(a) || 0) - (sizeNum(b) || 0) || priceOf(a) - priceOf(b); },
      price: function (a, b) { return priceOf(a) - priceOf(b) || (sizeNum(a) || 0) - (sizeNum(b) || 0); },
      gamme: function (a, b) { return gammeRank(a) - gammeRank(b) || (sizeNum(a) || 0) - (sizeNum(b) || 0); }
    }[state.sort];
    return list.sort(function (a, b) { return cmp(a, b) * state.dir; });
  }

  function perLabel() {
    if (!state.period) return 'le week-end';
    var s = D.parse(state.period.start), e = D.parse(state.period.end);
    return D.isWeekend(s, e) ? 'le week-end' : 'pour ' + D.days(state.period.days);
  }

  function card(it) {
    var inCart = B.cart.has(it.id);
    var off = !!state.period && it.available === false && !inCart;
    var name = B.item.fullName(it) + (it.sizeLabel ? ', ' + it.sizeLabel : '');
    var badge = off ? '<span class="tile-badge dark">Réservé ces dates</span>' :
      inCart ? '<span class="tile-badge acc">Dans ton panier</span>' :
      B.item.worn(it) ? '<span class="tile-badge">' + esc(B.item.wornBadge(it)) + '</span>' : '';
    var btn = off ? '<button type="button" class="tile-add" disabled aria-label="' + esc(name) + ', déjà réservé pour ces dates">' + B.icon('lock', 17) + '</button>' :
      inCart ? '<button type="button" class="tile-add on" data-toggle="' + esc(it.id) + '" aria-label="Retirer ' + esc(name) + ' du panier">' + B.icon('check', 18, { sw: 2.2 }) + '</button>' :
      '<button type="button" class="tile-add" data-toggle="' + esc(it.id) + '" aria-label="Ajouter ' + esc(name) + ' au panier">' + B.icon('plus', 18, { sw: 2 }) + '</button>';
    var sub = esc(B.item.gamme(it)) + (it.etat ? '<span class="pc-only"> · ' + esc(B.item.etat(it)) + '</span>' : '');
    return '<li class="pcard' + (off ? ' is-off' : '') + '">' +
      '<div class="tile' + (inCart ? ' in-cart' : '') + '">' + badge + B.render(it) +
      (it.sizeLabel ? '<span class="tile-size">' + esc(it.sizeLabel) + '</span>' : '') + btn + '</div>' +
      '<div class="pcard-text"><div class="pcard-line"><h3>' + esc(B.item.title(it)) + '</h3><span class="price">' + priceOf(it) + ' €</span></div>' +
      '<div class="pcard-line"><span class="sub">' + sub + '</span><span class="per">' + perLabel() + '</span></div></div></li>';
  }

  function renderGrid() {
    var grid = $('[data-grid]');
    var msg = $('[data-catalog-msg]');
    var more = $('[data-more]');
    grid.classList.toggle('as-list', state.view === 'list');
    if (state.loading && !state.items.length) {
      msg.innerHTML = '';
      more.hidden = true;
      $('[data-count]').textContent = 'Chargement du matériel…';
      grid.innerHTML = new Array(mq.matches ? 4 : 6).join('.').split('.').map(function () {
        return '<li class="pcard ghost" aria-hidden="true"><div class="tile skeleton"></div><div class="line skeleton" style="width:70%"></div><div class="line skeleton" style="width:45%"></div></li>';
      }).join('');
      return;
    }
    if (state.error) {
      grid.innerHTML = '';
      more.hidden = true;
      $('[data-count]').textContent = '';
      var closedErr = state.error.code === 'ferme'; // dates gardées dans le panier qui tombent pendant une fermeture du local
      msg.innerHTML = '<div class="empty">' + B.icon(closedErr ? 'calendar' : 'alert', 26) + '<h3>' + (closedErr ? 'Le local est fermé ces jours-là' : 'Le catalogue ne répond pas') +
        '</h3><p>' + esc(state.error.message) + '</p>' + (closedErr ? '<button type="button" class="btn btn-dark" data-open-dates>Changer mes dates</button>'
        : '<button type="button" class="btn btn-dark" data-retry>Réessayer</button>') + '</div>';
      return;
    }
    msg.innerHTML = '';
    var list = filtered();
    var info = catInfo(state.cat);
    var total = itemsOfCat().length;
    var priceTxt = state.period ? 'prix pour ' + D.days(state.period.days) : 'prix pour un week-end';
    $('[data-count]').innerHTML = '<strong>' + B.plural(list.length, info.one, info.unit) + '</strong>' +
      (list.length < total ? ' sur ' + total : '') + ' · ' + priceTxt;
    if (!list.length) {
      grid.innerHTML = '';
      more.hidden = true;
      msg.innerHTML = '<div class="empty"><h3>Rien ne correspond à tes filtres</h3><p>Élargis la taille ou la gamme pour voir plus de matériel.</p>' +
        '<button type="button" class="btn btn-light" data-clear-filters>Effacer les filtres</button></div>';
      return;
    }
    var limit = mq.matches ? 6 : 9;
    var shown = state.showAll || list.length <= limit + 1 ? list : list.slice(0, limit);
    grid.innerHTML = shown.map(card).join('');
    more.hidden = shown.length === list.length;
    var rest = list.length - shown.length;
    $('[data-more-btn]').innerHTML = (mq.matches ? 'Voir les ' + B.plural(list.length, info.one, info.unit) : 'Afficher ' + (rest > 1 ? 'les ' + rest + ' autres ' + info.unit : 'l’autre ' + info.one)) + ' ' + B.icon('chevron', 17);
    updateFilterFoot();
  }

  function updateFilterFoot() {
    var btn = $('[data-close-filters]');
    if (btn && !state.loading) btn.textContent = 'Voir ' + B.plural(filtered().length, 'résultat', 'résultats');
  }

  function renderCartbar() {
    var bar = $('[data-cartbar]');
    var cart = B.cart.get();
    var items = cart.items.map(function (id) { return state.byId[id]; }).filter(Boolean);
    bar.classList.toggle('show', items.length > 0);
    if (!items.length) return;
    var total = items.reduce(function (a, it) { return a + priceOf(it); }, 0);
    $('[data-cartbar-thumbs]').innerHTML = items.slice(0, 3).map(function (it) { return B.thumb(it, 44, 12); }).join('');
    $('[data-cartbar-title]').textContent = B.plural(items.length, 'article', 'articles') + ' · ' + total + ' €';
    var s = D.parse(cart.start), e = D.parse(cart.end);
    var sub = s && e ? D.range(s, e) : 'Choisis tes dates';
    if (state.period) sub += state.period.mode === 'rdv' || state.period.tooLate ? ' · retrait sur rendez-vous' : ' · retrait ' + D.short(D.parse(state.period.pickup)).toLowerCase();
    if (items.some(function (it) { return it.category === 'skis'; }) && cart.poles) sub += ' · bâtons offerts';
    $('[data-cartbar-sub]').textContent = sub;
  }

  // ---------------------------------------------------------------- actions
  function openDates(hint, scroll) {
    var cart = B.cart.get();
    var s = state.settings || {};
    B.datePicker({
      start: cart.start, end: cart.end, maxDays: s.maxDays || 14, slots: s.slots || [{ day: 4, from: '13:30', to: '17:30' }],
      onApply: function (start, end) {
        var c = B.cart.get();
        var changed = c.start !== start || c.end !== end;
        c.start = start; c.end = end;
        if (changed) c.pickup = 'creneau';
        B.cart.save(c);
        renderDates();
        load().then(function () {
          if (scroll !== false) $('#materiel').scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    });
    if (hint) B.toast(hint);
  }

  function setCat(k) {
    if (k === state.cat) return;
    state.cat = k;
    state.f = freshFilters();
    state.showAll = false;
    B.store.set('bds.cat', k, sessionStorage);
    render();
  }

  function toggle(id) {
    var cart = B.cart.get();
    if (B.cart.has(id)) { B.cart.remove(id); return; }
    if (!cart.start || !cart.end) {
      state.pendingAdd = id;
      openDates('Choisis d’abord tes dates : on vérifie que ce matériel est libre.', false);
      return;
    }
    var it = state.byId[id];
    if (!it || it.available === false) return;
    B.cart.add(id);
  }

  function openFilters(open) {
    var f = $('[data-filters]');
    f.classList.toggle('open', open);
    $('[data-sheet-backdrop]').classList.toggle('show', open);
    document.body.style.overflow = open ? 'hidden' : '';
    if (open) f.focus();
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest('button, a');
    if (!t) return;
    if (t.hasAttribute('data-open-dates')) { e.preventDefault(); openDates(null, !t.closest('#materiel')); }
    else if (t.hasAttribute('data-cat')) setCat(t.getAttribute('data-cat'));
    else if (t.hasAttribute('data-toggle')) toggle(t.getAttribute('data-toggle'));
    else if (t.hasAttribute('data-retry')) load();
    else if (t.hasAttribute('data-more-btn')) { state.showAll = true; renderGrid(); }
    else if (t.hasAttribute('data-view')) {
      state.view = t.getAttribute('data-view');
      $$('[data-view]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === t)); });
      renderGrid();
    } else if (t.hasAttribute('data-clear-filters')) { state.f = freshFilters(); renderFilters(); renderGrid(); }
    else if (t.hasAttribute('data-etat')) {
      var k = t.getAttribute('data-etat');
      state.f.etats[k] = !state.f.etats[k];
      t.setAttribute('aria-pressed', String(!!state.f.etats[k]));
      renderGrid();
    } else if (t.hasAttribute('data-hide-busy')) {
      state.f.hideBusy = !state.f.hideBusy;
      t.setAttribute('aria-checked', String(state.f.hideBusy));
      renderGrid();
    } else if (t.hasAttribute('data-open-filters')) openFilters(true);
    else if (t.hasAttribute('data-close-filters')) openFilters(false);
    else if (t.hasAttribute('data-cat-link')) setCat(t.getAttribute('data-cat-link'));
    else if (t.hasAttribute('data-search-go')) {
      var c = B.cart.get();
      if (!c.start) { e.preventDefault(); openDates(); }
    }
  });
  $('[data-sheet-backdrop]').addEventListener('click', function () { openFilters(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('[data-filters]').classList.contains('open')) openFilters(false); });

  $('[data-filters]').addEventListener('change', function (e) {
    var t = e.target;
    if (t.hasAttribute('data-gamme')) {
      var boxes = $$('[data-gamme]');
      var all = boxes.every(function (b) { return b.checked; });
      state.f.gammes = {};
      if (!all) boxes.forEach(function (b) { if (b.checked) state.f.gammes[b.getAttribute('data-gamme')] = true; });
      if (!all && !Object.keys(state.f.gammes).length) state.f.gammes = { '__aucune__': true };
      renderGrid();
    }
  });
  $('[data-filters]').addEventListener('input', function (e) {
    var t = e.target;
    if (!t.hasAttribute('data-range')) return;
    var min = $('[data-range="min"]'), max = $('[data-range="max"]');
    if (Number(min.value) > Number(max.value)) {
      if (t === min) min.value = max.value; else max.value = min.value;
    }
    state.f.min = Number(min.value) === Number(min.min) ? null : Number(min.value);
    state.f.max = Number(max.value) === Number(max.max) ? null : Number(max.value);
    updateRangeFill();
    renderGrid();
  });
  $$('[data-sort]').forEach(function (sel) {
    sel.addEventListener('change', function () {
      state.sort = sel.value;
      $$('[data-sort]').forEach(function (o) { o.value = state.sort; });
      renderGrid();
    });
  });
  // ordre croissant / décroissant, pour les trois tris
  $$('[data-sort-dir]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.dir = -state.dir;
      var desc = state.dir < 0;
      $$('[data-sort-dir]').forEach(function (b) {
        b.classList.toggle('is-desc', desc);
        b.setAttribute('aria-label', (desc ? 'Ordre décroissant' : 'Ordre croissant') + '. Inverser l’ordre');
        var t = b.querySelector('[data-sort-dir-text]');
        if (t) t.textContent = desc ? 'Décroissant' : 'Croissant';
      });
      renderGrid();
    });
  });
  $('[data-search-cat]').addEventListener('change', function (e) { setCat(e.target.value); });
  $('[data-search-pickup]').addEventListener('change', function (e) {
    B.cart.setPickup(e.target.value);
    if (B.cart.get().start) load();
  });
  B.on('cart', function () { if (!state.loading) { renderGrid(); renderCartbar(); } });
  mq.addEventListener ? mq.addEventListener('change', function () { renderGrid(); }) : mq.addListener(function () { renderGrid(); });

  // ---------------------------------------------------------------- démarrage
  B.settings().then(function (s) {
    state.settings = s;
    var slot = (s.slots || []).filter(function (x) { return x.forPickup !== false; })[0];
    if (slot) {
      var day = D.JOURS[slot.day];
      $('[data-step3-title]').textContent = 'Passe au local le ' + day;
      $('[data-step3-text]').textContent = B.cap(B.slots.when(slot)) + '. On règle tes fixations sur place.';
      $('[data-local-text]').textContent = 'Tu récupères ton matériel ' + B.slots.sentence(s.slots, 'pickup') +
        '. Tu le rapportes au premier créneau de retour après ta location : ' + B.slots.sentence(s.slots, 'return') +
        '. Un empêchement ? Choisis le retrait sur rendez-vous, on s’arrange sur WhatsApp.';
    }
    if (!s.onlinePayment) $('[data-pay-feature]').textContent = 'Au local, au retrait';
    renderDates();
  }).catch(function () {});
  renderDates();
  renderTabs();
  load();
})();
