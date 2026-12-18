/* =====================================================================
   BDS Montagne · location de matériel
   Code commun à toutes les pages : API, session, panier, dates, dessins, composants.
   ===================================================================== */
(function () {
  'use strict';

  var CFG = Object.assign({ API_URL: '', LOCAL_ADDRESS: '', INSTAGRAM_URL: '', SHEET_URL: '' }, window.BDS_CONFIG || {});
  var BDS = window.BDS = { CFG: CFG };

  // ------------------------------------------------------------------ outils
  var $ = BDS.$ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = BDS.$$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var esc = BDS.esc = function (s) {
    return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
  var norm = BDS.norm = function (s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  };
  BDS.cap = function (s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  BDS.price = function (n) { return n ? n + ' €' : 'Offert'; };
  BDS.plural = function (n, one, many) { return n + ' ' + (n > 1 ? many : one); };
  BDS.initials = function (name) {
    var p = String(name || '').trim().split(/\s+/);
    return ((p[0] || '').charAt(0) + (p.length > 1 ? p[p.length - 1].charAt(0) : '')).toUpperCase() || '?';
  };
  BDS.param = function (k) { return new URLSearchParams(location.search).get(k); };

  var listeners = {};
  BDS.on = function (evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); };
  BDS.emit = function (evt, data) { (listeners[evt] || []).forEach(function (fn) { fn(data); }); };

  var store = BDS.store = {
    get: function (k, def, area) {
      try { var v = (area || localStorage).getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; }
    },
    set: function (k, v, area) { try { (area || localStorage).setItem(k, JSON.stringify(v)); } catch (e) { /* stockage bloqué */ } },
    del: function (k, area) { try { (area || localStorage).removeItem(k); } catch (e) { /* stockage bloqué */ } }
  };

  // ------------------------------------------------------------------ dates
  var JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  var JOURS_C = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  var MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  var MOIS_C = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  var D = BDS.date = {
    JOURS: JOURS, MOIS: MOIS,
    parse: function (s) {
      var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
      return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
    },
    ymd: function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); },
    add: function (d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); },
    today: function () { var n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); },
    diff: function (a, b) { return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5); },
    same: function (a, b) { return !!a && !!b && a.getTime() === b.getTime(); },
    short: function (d) { return BDS.cap(JOURS_C[d.getDay()]) + ' ' + d.getDate() + ' ' + MOIS_C[d.getMonth()]; },
    long: function (d) { return BDS.cap(JOURS[d.getDay()]) + ' ' + d.getDate() + ' ' + MOIS[d.getMonth()]; },
    dayMonth: function (d) { return d.getDate() + ' ' + MOIS[d.getMonth()]; },
    range: function (a, b) {
      if (D.same(a, b)) return D.short(a);
      var left = BDS.cap(JOURS_C[a.getDay()]) + ' ' + a.getDate() + (a.getMonth() !== b.getMonth() ? ' ' + MOIS_C[a.getMonth()] : '');
      return left + ' – ' + JOURS_C[b.getDay()] + ' ' + b.getDate() + ' ' + MOIS_C[b.getMonth()];
    },
    rangeWords: function (a, b) {
      if (D.same(a, b)) return 'le ' + D.dayMonth(a);
      return 'du ' + a.getDate() + (a.getMonth() !== b.getMonth() ? ' ' + MOIS[a.getMonth()] : '') + ' au ' + D.dayMonth(b);
    },
    hours: function (slot) {
      if (!slot || (!slot.from && !slot.to)) return '';
      var f = function (t) { return String(t).replace(':', 'h').replace(/h00$/, 'h'); };
      if (!slot.from) return 'avant ' + f(slot.to);
      if (!slot.to) return 'à partir de ' + f(slot.from);
      return f(slot.from) + '–' + f(slot.to);
    },
    days: function (n) { return n + (n > 1 ? ' jours' : ' jour'); },
    isWeekend: function (a, b) { return a.getDay() === 6 && D.diff(a, b) === 1; },
    monthTitle: function (d) { return MOIS[d.getMonth()] + ' ' + d.getFullYear(); }
  };

  /**
   * Créneaux au local : retrait au dernier créneau de retrait avant le début, retour au premier créneau de retour
   * après la fin. kind : 'pickup', 'return', ou rien pour n'importe quel créneau (un créneau sans précision sert aux deux).
   */
  function serves(x, kind) {
    if (kind === 'pickup') return x.forPickup !== false;
    if (kind === 'return') return x.forReturn !== false;
    return true;
  }
  function ofKind(slots, kind) {
    return (slots || []).filter(function (x) { return serves(x, kind); })
      .sort(function (a, b) { return (a.day + 6) % 7 - (b.day + 6) % 7; });
  }
  /**
   * Fermetures du local (lignes « Local fermé » de Paramètres, renvoyées par settings) : { from, to, label }.
   * Remplies au chargement des réglages : ces jours-là, pas de créneau ni de location (même règle que l'API).
   */
  BDS.closures = [];
  BDS.closureOn = function (d) {
    var k = D.ymd(d);
    return BDS.closures.filter(function (c) { return c.from <= k && k <= c.to; })[0] || null;
  };
  BDS.slots = {
    isSlotDay: function (d, slots, kind) { return !BDS.closureOn(d) && (slots || []).some(function (s) { return s.day === d.getDay() && serves(s, kind); }); },
    slotOf: function (d, slots, kind) {
      var s = (slots || []).filter(function (x) { return x.day === d.getDay() && serves(x, kind); })[0];
      return s ? { from: s.from, to: s.to } : null;
    },
    // 60 jours de recherche : une fermeture de vacances peut sauter plusieurs semaines de créneaux
    pickupFor: function (start, slots) {
      for (var i = 0; i <= 60; i++) { var d = D.add(start, -i); if (BDS.slots.isSlotDay(d, slots, 'pickup')) return d; }
      return D.add(start, -1);
    },
    returnFor: function (end, slots) {
      for (var i = 1; i <= 60; i++) { var d = D.add(end, i); if (BDS.slots.isSlotDay(d, slots, 'return')) return d; }
      return D.add(end, 1);
    },
    /**
     * Créneau de retrait au local d'une location qui commence le jour start (AAAA-MM-JJ) : { date, slot, passed }.
     * À utiliser plutôt que period.pickup de l'API, qui vaut la veille du départ (ou aujourd'hui) en mode rendez-vous.
     */
    pickupSlot: function (start, slots) {
      var d = BDS.slots.pickupFor(D.parse(start), slots);
      return { date: d, slot: BDS.slots.slotOf(d, slots, 'pickup'), passed: d < D.today() };
    },
    /** « le jeudi, 13h30–17h30 ou le lundi, avant 18h » */
    text: function (slots, kind) {
      return ofKind(slots, kind).map(function (s) { return 'le ' + JOURS[s.day] + ', ' + D.hours(s); }).join(' ou ') || 'sur rendez-vous';
    },
    /** « entre 13h30 et 17h30 », « avant 18h » */
    when: function (slot) {
      if (!slot) return '';
      return slot.from && slot.to ? 'entre ' + D.hours(slot).replace('–', ' et ') : D.hours(slot);
    },
    /** « le lundi avant 18h ou le jeudi entre 13h30 et 17h30 » */
    sentence: function (slots, kind) {
      return ofKind(slots, kind).map(function (s) { return 'le ' + JOURS[s.day] + ' ' + BDS.slots.when(s); }).join(' ou ');
    }
  };

  // ------------------------------------------------------------------ session et API
  BDS.session = {
    get: function () {
      var s = store.get('bds.session', null);
      if (!s || !s.token || (s.expiresAt && s.expiresAt * 1000 < Date.now())) return null;
      return s;
    },
    set: function (s) { store.set('bds.session', s); BDS.emit('session', s); },
    clear: function () { store.del('bds.session'); BDS.emit('session', null); }
  };

  function apiError(code, message, details) {
    var e = new Error(message);
    e.code = code;
    e.details = details || null;
    return e;
  }

  function rawApi(action, params, opts) {
    params = params || {};
    opts = opts || {};
    var get = opts.method === 'GET';
    var body = Object.assign({ action: action }, params);
    if (!get) {
      var s = BDS.session.get();
      if (s && !body.token) body.token = s.token;
    }
    var call;
    if (window.BDS_TRANSPORT) {
      call = Promise.resolve().then(function () { return window.BDS_TRANSPORT(body, get); });
    } else if (!CFG.API_URL) {
      return Promise.reject(apiError('config', 'Le site n’est pas encore relié à son API : renseigne API_URL dans config.js.'));
    } else {
      var req;
      if (get) {
        var q = new URLSearchParams();
        Object.keys(body).forEach(function (k) { if (body[k] !== undefined && body[k] !== null && body[k] !== '') q.set(k, body[k]); });
        req = fetch(CFG.API_URL + (CFG.API_URL.indexOf('?') >= 0 ? '&' : '?') + q.toString());
      } else {
        req = fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
      }
      call = req.then(function (res) { return res.json(); }, function () {
        throw apiError('reseau', 'Connexion impossible. Vérifie ta connexion internet et réessaie.');
      }).catch(function (e) {
        if (e && e.code) throw e;
        throw apiError('reseau', 'Le serveur a répondu de façon inattendue. Réessaie dans un instant.');
      });
    }
    return call.then(function (json) {
      if (!json || !json.ok) {
        var err = (json && json.error) || {};
        var e = apiError(err.code || 'serveur', err.message || 'Erreur du serveur. Réessaie dans un instant.', err.details);
        if (e.code === 'session') BDS.session.clear();
        throw e;
      }
      return json.data;
    });
  }

  /**
   * Réveille l'API par un appel léger (ping), au plus une fois toutes les 45 s. Après un moment sans visite,
   * le premier appel à Apps Script prend plusieurs secondes : autant que ce ne soit pas la demande de code.
   */
  var lastWake = 0;
  BDS.wakeApi = function () {
    if (!CFG.API_URL || window.BDS_TRANSPORT || Date.now() - lastWake < 45000) return;
    lastWake = Date.now();
    fetch(CFG.API_URL + (CFG.API_URL.indexOf('?') >= 0 ? '&' : '?') + 'action=ping').catch(function () { /* simple réveil */ });
  };

  // Le catalogue d'une période est gardé 60 s, en mémoire et dans l'onglet (sessionStorage) : passer du créneau
  // au rendez-vous ne refait pas d'appel, et la page de réservation reprend le catalogue de l'accueil.
  // Toute écriture (réservation, admin…) vide ce cache. La réservation est de toute façon vérifiée par l'API.
  var CAT_MS = 60000;
  var catCache = {};
  function catKey(p) { return [p.start || '', p.end || '', p.pickup === 'rdv' ? 'rdv' : 'creneau'].join('|'); }
  function clearCatalogue() { catCache = {}; store.del('bds.catcache', sessionStorage); }
  function savedCatalogue(k) {
    var all = store.get('bds.catcache', {}, sessionStorage) || {};
    var e = all[k];
    return e && Date.now() - e.t < CAT_MS ? e : null;
  }
  function saveCatalogue(k, t, v) {
    var all = store.get('bds.catcache', {}, sessionStorage) || {};
    Object.keys(all).forEach(function (x) { if (Date.now() - all[x].t >= CAT_MS) delete all[x]; });
    all[k] = { t: t, v: v };
    store.set('bds.catcache', all, sessionStorage);
  }
  BDS.api = function (action, params, opts) {
    params = params || {};
    var get = !!(opts && opts.method === 'GET');
    if (get && action === 'catalogue') {
      var k = catKey(params), hit = catCache[k];
      if (hit && Date.now() - hit.t < CAT_MS) return hit.p;
      var saved = savedCatalogue(k);
      if (saved) {
        catCache[k] = { t: saved.t, p: Promise.resolve(saved.v) };
        return catCache[k].p;
      }
      var t = Date.now();
      var p = rawApi(action, params, opts);
      catCache[k] = { t: t, p: p };
      p.then(function (v) { if (catCache[k] && catCache[k].p === p) saveCatalogue(k, t, v); },
        function () { if (catCache[k] && catCache[k].p === p) delete catCache[k]; });
      return p;
    }
    var r = rawApi(action, params, opts);
    if (!get && KEEPS_CATALOGUE.indexOf(action) < 0) r.then(clearCatalogue, clearCatalogue);
    return r;
  };
  /** Appels POST qui ne changent pas les disponibilités : ils gardent le catalogue en cache. */
  var KEEPS_CATALOGUE = ['auth.request', 'auth.verify', 'me', 'reservation.mine', 'reservation.get', 'feedback'];
  /** Charge à l'avance le catalogue d'une période (sans erreur affichée), pour un affichage instantané ensuite. */
  BDS.prefetchCatalogue = function (params) {
    if (params && params.start && params.end) BDS.api('catalogue', params, { method: 'GET' }).catch(function () {});
  };

  var settingsPromise = null;
  BDS.settings = function () {
    if (settingsPromise) return settingsPromise;
    var cached = store.get('bds.settings', null, sessionStorage);
    if (cached && cached.t > Date.now() - 10 * 60 * 1000) {
      settingsPromise = Promise.resolve(cached.v);
    } else {
      settingsPromise = BDS.api('settings', {}, { method: 'GET' }).then(function (s) {
        store.set('bds.settings', { t: Date.now(), v: s }, sessionStorage);
        return s;
      }, function (e) { settingsPromise = null; throw e; });
    }
    settingsPromise = settingsPromise.then(function (s) { BDS.closures = (s && s.closures) || []; return s; });
    return settingsPromise;
  };

  // ------------------------------------------------------------------ panier
  BDS.cart = {
    get: function () {
      var c = store.get('bds.cart', null) || {};
      var out = {
        items: Array.isArray(c.items) ? c.items.filter(String) : [],
        start: c.start || '', end: c.end || '', pickup: c.pickup === 'rdv' ? 'rdv' : 'creneau', poles: c.poles !== false
      };
      var s = D.parse(out.start);
      if (s && s < D.today()) { out.start = ''; out.end = ''; }
      return out;
    },
    save: function (c) { store.set('bds.cart', c); BDS.emit('cart', c); },
    has: function (id) { return BDS.cart.get().items.indexOf(id) >= 0; },
    add: function (id) { var c = BDS.cart.get(); if (c.items.indexOf(id) < 0) c.items.push(id); BDS.cart.save(c); },
    remove: function (id) { var c = BDS.cart.get(); c.items = c.items.filter(function (x) { return x !== id; }); BDS.cart.save(c); },
    setDates: function (start, end) { var c = BDS.cart.get(); c.start = start || ''; c.end = end || ''; BDS.cart.save(c); },
    setPickup: function (mode) { var c = BDS.cart.get(); c.pickup = mode === 'rdv' ? 'rdv' : 'creneau'; BDS.cart.save(c); },
    setPoles: function (on) { var c = BDS.cart.get(); c.poles = !!on; BDS.cart.save(c); },
    clear: function () { BDS.cart.save({ items: [], start: '', end: '', pickup: 'creneau', poles: true }); }
  };

  // ------------------------------------------------------------------ icônes
  var ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4-4"/>',
    bag: '<path d="M5 8h14l-1.2 12.1a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9z"/><path d="M9 8a3 3 0 0 1 6 0"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1-4 4-6 7.5-6s6.5 2 7.5 6"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    ski: '<path d="M6 21L17 3M11 21L22 3"/><path d="M9.2 15.6l3.2 1.4M14.2 15.6l3.2 1.4"/>',
    boot: '<path d="M8 3h6l1 7 4 3.5c1 .9 1.5 1.9 1.5 3.2V18H4v-2.5l2-1.5z"/><path d="M4 21h16.5"/>',
    board: '<rect x="9" y="1.5" width="6" height="21" rx="3" transform="rotate(35 12 12)"/><path d="M9.6 9.4l3.2 1.6M11.2 13l3.2 1.6"/>',
    helmet: '<path d="M3.5 15a8.5 8.5 0 0 1 17 0v1.5h-17z"/><path d="M12 6.5v4"/>',
    poles: '<path d="M8 3l2.5 18M16 3l-2.5 18"/><path d="M7 16.5h5M12 16.5h5"/>',
    snow: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/>',
    wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17l3 3 5.3-5.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    card: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h3"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    'arrow-left': '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
    sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
    chevron: '<path d="M7 10l5 5 5-5"/>',
    'chev-left': '<path d="M15 6l-6 6 6 6"/>',
    'chev-right': '<path d="M9 6l6 6-6 6"/>',
    'cal-plus': '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17M12 13v5M9.5 15.5h5"/>',
    home: '<path d="M4 11l8-6.5 8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z"/>',
    box: '<path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5L12 12l8.5-4.5M12 12v9"/>',
    alert: '<path d="M12 3.5L21.5 20h-19z"/><path d="M12 10v4.5M12 17.2h.01"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    send: '<path d="M21 3L10 14M21 3l-7 18-4-7-7-4z"/>',
    euro: '<path d="M17.5 6.5a7 7 0 1 0 0 11"/><path d="M4 10h9M4 14h9"/>',
    trend: '<path d="M3.5 17l6-6 4 4 7-7"/><path d="M15 8h5.5v5.5"/>',
    'return': '<path d="M9 14l-5-5 5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    out: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5M15 12H3"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
    table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10"/>',
    phone: '<path d="M6.6 3.5h2.6l1.6 4.2-2 1.4a11 11 0 0 0 6.1 6.1l1.4-2 4.2 1.6v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4"/>',
    trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/>',
    expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/>',
    bug: '<rect x="7" y="8" width="10" height="12" rx="5"/><path d="M9.5 8a2.5 2.5 0 0 1 5 0M12 12v8M7 13H3.5M20.5 13H17M7.5 17.5L4.5 20M16.5 17.5l3 2.5M7.5 9.5L5 7M16.5 9.5L19 7"/>'
  };
  BDS.icon = function (name, size, opts) {
    opts = opts || {};
    return '<svg aria-hidden="true" width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="' +
      (opts.color || 'currentColor') + '" stroke-width="' + (opts.sw || 1.8) + '" stroke-linecap="round" stroke-linejoin="round">' +
      (ICONS[name] || '') + '</svg>';
  };
  BDS.catIcon = function (cat) {
    return { skis: 'ski', chaussures: 'boot', snowboards: 'board', casques: 'helmet', batons: 'poles' }[cat] || 'box';
  };

  // ------------------------------------------------------------------ dessins du matériel
  var COLORS = {
    'blanc': '#F2F3F5', 'noir': '#1A1E23', 'noir mat': '#24282D', 'gris': '#8A939E', 'gris fonce': '#4A5159', 'gris clair': '#C3C9D0',
    'argent': '#C3C9D0', 'bleu': '#2B5DB8', 'bleu marine': '#1C2B4A', 'bleu ciel': '#8FC8F4', 'bleu clair': '#7DB3E8', 'turquoise': '#25A8A6',
    'rouge': '#C8232C', 'bordeaux': '#6E1F2D', 'rose': '#E2588F', 'rose fluo': '#FF4FA3', 'violet': '#6B3FA0', 'orange': '#F07A1A',
    'orange fluo': '#FF7A1A', 'jaune': '#F2C230', 'jaune fluo': '#D9F23A', 'vert': '#2C9A5A', 'vert fluo': '#7BE04A', 'kaki': '#6B7A3A',
    'marron': '#6B4A2E', 'beige': '#D8C8A8', 'dore': '#C9A43A', 'or': '#C9A43A', 'cuivre': '#B8733A'
  };
  function parseColors(str) {
    return String(str || '').split(/,|\bet\b|\//).map(function (part) {
      var w = norm(part).replace(/\b(mat|brillant|metallise|paillettes?|petit|petits|motifs?)\b/g, ' ').replace(/\s+/g, ' ').trim();
      if (!w) return null;
      if (COLORS[w]) return COLORS[w];
      var words = w.split(' ');
      if (words.length > 1 && COLORS[words[0] + ' ' + words[1]]) return COLORS[words[0] + ' ' + words[1]];
      return COLORS[words[0]] || null;
    }).filter(Boolean);
  }
  function lum(hex) {
    var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return .5;
    return (0.2126 * parseInt(m[1], 16) + 0.7152 * parseInt(m[2], 16) + 0.0722 * parseInt(m[3], 16)) / 255;
  }
  function shade(hex, f) {
    var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return hex;
    return '#' + [m[1], m[2], m[3]].map(function (h) {
      var v = Math.max(0, Math.min(255, Math.round(parseInt(h, 16) * f)));
      return (v < 16 ? '0' : '') + v.toString(16);
    }).join('');
  }
  function hash(s) { var h = 0; s = String(s || ''); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  function contrastAcc(base) { var l = lum(base); return l > 0.75 ? '#C42B2B' : l < 0.14 ? '#C9CED6' : '#15181C'; }

  function skiPattern(p, acc) {
    if (p === 'block') return '<rect x="-14" y="34" width="28" height="56" fill="' + acc + '"/><rect x="-1.2" y="98" width="2.4" height="178" fill="#FFFFFF" opacity=".45"/>';
    if (p === 'diag') return '<path d="M-14 74L14 48V80L-14 106Z" fill="' + acc + '"/><path d="M-14 240L14 214V232L-14 258Z" fill="' + acc + '"/>';
    if (p === 'side') return '<rect x="4" y="14" width="4" height="280" fill="' + acc + '"/><rect x="-14" y="40" width="28" height="10" fill="' + acc + '"/>';
    return '<rect x="-14" y="-2" width="28" height="124" fill="' + acc + '"/><rect x="-14" y="122" width="28" height="2" fill="#FFFFFF" opacity=".7"/>';
  }
  function oneSki(base, acc, pat) {
    return '<use href="#bds-ski" fill="' + base + '"/>' +
      '<g clip-path="url(#bds-ski-clip)">' + skiPattern(pat, acc) + '</g>' +
      '<use href="#bds-ski" fill="url(#bds-shade)"/><use href="#bds-ski" fill="url(#bds-tip)"/>' +
      '<use href="#bds-ski" fill="none" stroke="#0E1726" stroke-opacity=".2" stroke-width=".8"/>' +
      '<rect x="-5" y="136" width="10" height="10" rx="2" fill="#C9CED4"/>' +
      '<path d="M-8 150h16v16a4 4 0 0 1-4 4h-8a4 4 0 0 1-4-4z" fill="#23272C"/>' +
      '<rect x="-6" y="153" width="12" height="3" rx="1.5" fill="#5C646D"/>' +
      '<rect x="-4.5" y="170" width="9" height="22" fill="#4A5159"/>' +
      '<path d="M-9 196a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H-5a4 4 0 0 1-4-4z" fill="#23272C"/>' +
      '<rect x="-6" y="197" width="12" height="3" rx="1.5" fill="#8E98A3"/>' +
      '<path d="M-9 208h-4v8M9 208h4v8" fill="none" stroke="#23272C" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
  }
  var FLOOR = '<ellipse cx="100" cy="336" rx="66" ry="9" fill="url(#bds-floor)"/>';

  var R = {
    skis: function (it) {
      var c = parseColors(it.color);
      var base = c[0] || '#3A4048';
      var acc = c[1] || contrastAcc(base);
      var pat = ['side', 'diag', 'block', 'two'][hash(it.id) % 4];
      var ski = oneSki(base, acc, pat);
      return '<svg class="render ski" aria-hidden="true" viewBox="0 0 200 360">' + FLOOR +
        '<ellipse cx="86" cy="327" rx="15" ry="3" fill="#0E1726" opacity=".16"/><ellipse cx="115" cy="333" rx="15" ry="3" fill="#0E1726" opacity=".16"/>' +
        '<g transform="translate(86 24)">' + ski + '</g><g transform="translate(115 30)">' + ski + '</g></svg>';
    },
    chaussures: function (it) {
      var c = parseColors(it.color);
      var cuff = c[0] || '#2A3036';
      var shell = c[1] || shade(cuff, lum(cuff) > .5 ? .72 : .6);
      var acc = c[2] || c[0] || '#C3C9D0';
      var CUFF = 'M44 116L58 30L116 28L122 108L110 118Z';
      var SHELL = 'M40 170L44 118C45 110 50 106 58 106L114 106L128 126L158 142C170 148 176 156 176 164V170Z';
      return '<svg class="render boot" aria-hidden="true" viewBox="0 0 200 200">' +
        '<ellipse cx="106" cy="184" rx="80" ry="8" fill="url(#bds-floor)"/>' +
        '<path d="M60 20h50a6 6 0 0 1 6 6v6H56v-6a6 6 0 0 1 4-6z" fill="#3A3F46"/>' +
        '<path d="' + CUFF + '" fill="' + cuff + '"/><path d="' + CUFF + '" fill="url(#bds-boot-shade)"/>' +
        '<rect x="56" y="34" width="62" height="11" rx="3" fill="#1A1D21"/>' +
        '<path d="' + SHELL + '" fill="' + shell + '"/><path d="' + SHELL + '" fill="url(#bds-boot-shade)"/>' +
        '<path d="M60 152H156" stroke="' + acc + '" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="106" y="58" width="24" height="8" rx="3" fill="#C3C9D0"/><rect x="110" y="86" width="24" height="8" rx="3" fill="#C3C9D0"/>' +
        '<rect x="120" y="118" width="22" height="7" rx="3" transform="rotate(28 131 121.5)" fill="#C3C9D0"/>' +
        '<rect x="146" y="134" width="20" height="7" rx="3" transform="rotate(22 156 137.5)" fill="#C3C9D0"/>' +
        '<circle cx="62" cy="110" r="4.5" fill="#C3C9D0"/>' +
        '<path d="' + CUFF + '" fill="none" stroke="#0E1726" stroke-opacity=".22" stroke-width="1"/>' +
        '<path d="' + SHELL + '" fill="none" stroke="#0E1726" stroke-opacity=".22" stroke-width="1"/>' +
        '<rect x="32" y="166" width="150" height="14" rx="4" fill="#2A2E34"/>' +
        '<path d="M34 171h14M166 171h14" stroke="#4A5058" stroke-width="2" stroke-linecap="round"/></svg>';
    },
    casques: function (it) {
      var c = parseColors(it.color);
      var base = c[0] || '#3A4048';
      var stripe = c[1] ? 'stroke="' + c[1] + '"' : 'style="stroke:var(--acc)"';
      var SHELL = 'M36 138C30 92 58 52 106 47C148 43 176 70 180 106L182 120C183 127 178 132 171 132H152C143 132 136 138 134 146L132 152H54C44 152 37 147 36 138Z';
      return '<svg class="render helmet" aria-hidden="true" viewBox="0 0 200 200">' +
        '<ellipse cx="108" cy="178" rx="74" ry="7" fill="url(#bds-floor)"/>' +
        '<path d="' + SHELL + '" fill="' + base + '"/>' +
        '<path d="M56 112C62 82 84 64 112 62C136 60 156 74 164 96" fill="none" ' + stripe + ' stroke-width="5" stroke-linecap="round"/>' +
        '<path d="' + SHELL + '" fill="url(#bds-boot-shade)"/>' +
        '<path d="M86 52l10-1M114 50l12 2M140 56l10 6" stroke="#0E1726" stroke-opacity=".28" stroke-width="5" stroke-linecap="round"/>' +
        '<path d="M70 130C70 148 82 166 100 166C112 166 120 158 120 148V136C120 132 117 130 113 130H74C71 130 70 130 70 130Z" fill="#23272C"/>' +
        '<path d="M96 166C102 174 116 176 128 170" fill="none" stroke="#23272C" stroke-width="3" stroke-linecap="round"/>' +
        '<path d="M150 132H176" stroke="#1A1D21" stroke-width="4" stroke-linecap="round"/>' +
        '<path d="' + SHELL + '" fill="none" stroke="#0E1726" stroke-opacity=".22" stroke-width="1"/></svg>';
    },
    snowboards: function (it) {
      var c = parseColors(it.color);
      var base = c[0] || '#2B5DB8';
      var acc = c[1] || (lum(base) > .55 ? '#1C2B4A' : '#F2F3F5');
      var B = 'M100 18C125 18 134 29 134 47L129 180L134 313C134 331 125 342 100 342C75 342 66 331 66 313L71 180L66 47C66 29 75 18 100 18Z';
      var binding = function (y) {
        return '<circle cx="100" cy="' + y + '" r="13" fill="#4A5159"/><rect x="62" y="' + (y - 9) + '" width="76" height="18" rx="7" fill="#23272C"/>' +
          '<rect x="68" y="' + (y - 17) + '" width="64" height="7" rx="3.5" fill="#3A3F46"/><rect x="92" y="' + (y - 6) + '" width="16" height="12" rx="3" fill="#8E98A3"/>';
      };
      return '<svg class="render board" aria-hidden="true" viewBox="0 0 200 360">' + FLOOR +
        '<defs><clipPath id="bds-board-' + esc(it.id) + '"><path d="' + B + '"/></clipPath></defs>' +
        '<path d="' + B + '" fill="' + base + '"/>' +
        '<g clip-path="url(#bds-board-' + esc(it.id) + ')"><path d="M60 70L140 30V52L60 92Z M60 300L140 260V280L60 320Z" fill="' + acc + '" opacity=".9"/>' +
        '<path d="M60 180L140 140V146L60 186Z" fill="' + acc + '" opacity=".5"/></g>' +
        '<path d="' + B + '" fill="url(#bds-shade)"/><path d="' + B + '" fill="url(#bds-tip)"/>' +
        '<path d="' + B + '" fill="none" stroke="#0E1726" stroke-opacity=".2" stroke-width=".8"/>' +
        binding(122) + binding(240) + '</svg>';
    },
    batons: function () {
      return '<svg class="render poles" aria-hidden="true" viewBox="0 0 120 220" fill="none" stroke-linecap="round">' +
        '<path d="M48 22L60 204" stroke="#A3ACB6" stroke-width="3.5"/><path d="M72 22L60 204" stroke="#7D8793" stroke-width="3.5"/>' +
        '<rect x="40" y="10" width="14" height="40" rx="6" transform="rotate(-4 47 30)" fill="#23272C"/>' +
        '<rect x="66" y="10" width="14" height="40" rx="6" transform="rotate(4 73 30)" fill="#23272C"/>' +
        '<ellipse cx="58.4" cy="180" rx="11" ry="4" stroke="#23272C" stroke-width="3"/>' +
        '<ellipse cx="61.6" cy="180" rx="11" ry="4" stroke="#23272C" stroke-width="3"/></svg>';
    }
  };
  BDS.render = function (it) {
    if (it && it.photo) return '<img class="photo" src="' + esc(it.photo) + '" alt="" loading="lazy" referrerpolicy="no-referrer">';
    return (R[it && it.category] || R.skis)(it || {});
  };
  var THUMB_W = { skis: .5, chaussures: .86, casques: .82, snowboards: .42, batons: .4 };
  BDS.thumb = function (it, size, radius) {
    size = size || 72;
    var inner = BDS.render(it);
    var w = Math.round(size * (THUMB_W[it && it.category] || .5));
    if (!(it && it.photo)) inner = inner.replace('<svg class="render', '<svg width="' + w + '" class="render');
    return '<span class="thumb" style="width:' + size + 'px;height:' + size + 'px;border-radius:' + (radius || 14) + 'px">' + inner + '</span>';
  };

  // ------------------------------------------------------------------ textes des articles
  var KIND = { skis: 'Skis', chaussures: 'Chaussures', batons: 'Bâtons', casques: 'Casque', snowboards: 'Snowboard' };
  BDS.item = {
    kind: function (it) { return KIND[it.category] || it.categoryLabel || ''; },
    title: function (it) { return it.brand || KIND[it.category] || it.name || it.id; },
    fullName: function (it) { return (KIND[it.category] || '') + (it.brand ? ' ' + it.brand : ''); },
    worn: function (it) { return norm(it.etat) === 'mauvais'; },
    etat: function (it) {
      var e = norm(it.etat);
      if (e === 'tres bon') return 'très bon état';
      if (e === 'bon') return 'bon état';
      if (e === 'correct') return 'état correct';
      if (e === 'mauvais') return it.category === 'skis' ? 'usés' : it.category === 'chaussures' ? 'usées' : 'usé';
      return String(it.etat || '').toLowerCase();
    },
    wornBadge: function (it) {
      if (it.category === 'skis') return 'Usés · −2 €';
      if (it.category === 'chaussures') return 'Usées · −1 €';
      return 'Usé';
    },
    gamme: function (it) { return String(it.gamme || '').replace(/^./, function (c) { return c.toUpperCase(); }); },
    details: function (it) {
      return [it.sizeLabel, String(it.gamme || '').toLowerCase()].filter(Boolean).join(' · ');
    }
  };

  // ------------------------------------------------------------------ messages
  BDS.toast = function (msg, tone, ms) {
    var box = $('.toasts');
    if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    var t = document.createElement('div');
    t.className = 'toast' + (tone ? ' ' + tone : '');
    t.innerHTML = BDS.icon(tone === 'error' || tone === 'warn' ? 'alert' : 'check', 18) + '<span>' + esc(msg) + '</span>';
    box.appendChild(t);
    setTimeout(function () { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(function () { t.remove(); }, 320); }, ms || 3800);
  };
  BDS.busy = function (btn, on) {
    if (!btn) return;
    btn.classList.toggle('is-busy', !!on);
    btn.disabled = !!on;
  };

  // ------------------------------------------------------------------ habillage commun (en-tête, pied de page, dessins)
  function injectDefs() {
    if ($('#bds-defs') || !window.BDS_ART) return;
    var div = document.createElement('div');
    div.innerHTML = '<svg id="bds-defs" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>' +
      window.BDS_ART.skiDefs +
      '<linearGradient id="bds-boot-shade" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".24"/>' +
      '<stop offset=".5" stop-color="#FFFFFF" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity=".28"/></linearGradient>' +
      '</defs></svg>';
    document.body.insertBefore(div.firstChild, document.body.firstChild);
  }

  function chrome() {
    injectDefs();
    $$('[data-art]').forEach(function (el) {
      el.getAttribute('data-art').split(/\s+/).reverse().forEach(function (k) {
        var art = window.BDS_ART && window.BDS_ART[k];
        if (art) el.insertAdjacentHTML('afterbegin', art);
      });
    });
    $$('[data-icon]').forEach(function (el) {
      el.outerHTML = BDS.icon(el.getAttribute('data-icon'), Number(el.getAttribute('data-size')) || 18, { sw: Number(el.getAttribute('data-sw')) || 1.8 });
    });
    $$('[data-season]').forEach(function (el) {
      var n = new Date();
      var y = n.getMonth() >= 7 ? n.getFullYear() : n.getFullYear() - 1;
      el.textContent = 'Saison ' + y + '–' + (y + 1);
    });
    $$('[data-year]').forEach(function (el) { el.textContent = new Date().getFullYear(); });
    var updateCount = function () {
      var n = BDS.cart.get().items.length;
      $$('[data-cart-count]').forEach(function (el) { el.textContent = n ? String(n) : ''; });
      $$('[data-cart-link]').forEach(function (el) { el.setAttribute('aria-label', n ? 'Panier, ' + BDS.plural(n, 'article', 'articles') : 'Panier vide'); });
    };
    updateCount();
    BDS.on('cart', updateCount);
    window.addEventListener('storage', function (e) { if (e.key === 'bds.cart') updateCount(); });

    var menuBtn = $('[data-menu-btn]');
    var menu = $('[data-menu]');
    if (menuBtn && menu) {
      menuBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var open = !menu.classList.contains('open');
        menu.classList.toggle('open', open);
        menuBtn.setAttribute('aria-expanded', String(open));
      });
      document.addEventListener('click', function (e) {
        if (!menu.contains(e.target)) { menu.classList.remove('open'); menuBtn.setAttribute('aria-expanded', 'false'); }
      });
    }
    var showAdmin = function () {
      var s = BDS.session.get();
      $$('[data-admin-link]').forEach(function (el) { el.hidden = !(s && s.isAdmin); });
    };
    showAdmin();
    BDS.on('session', showAdmin);

    $$('[data-local-address]').forEach(function (el) {
      if (!CFG.LOCAL_ADDRESS) return;
      el.textContent = CFG.LOCAL_ADDRESS;
      var wrap = el.closest('[data-address-wrap]');
      if (wrap) wrap.hidden = false;
    });
    $$('[data-instagram]').forEach(function (el) { if (CFG.INSTAGRAM_URL) el.href = CFG.INSTAGRAM_URL; else el.hidden = true; });

    // « Signaler un bug » dans le pied de page de chaque page
    $$('.footer-bottom, .slim-footer .wrap').forEach(function (el) {
      el.insertAdjacentHTML('beforeend', '<button type="button" class="link-btn bug-link" data-bug>' + BDS.icon('bug', 15) + 'Signaler un bug</button>');
    });
    document.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('[data-bug]')) { e.preventDefault(); BDS.openFeedback(); }
    });

    BDS.settings().then(function (s) {
      var slotTxt = 'Retrait au local ' + BDS.slots.text(s.slots, 'pickup');
      $$('[data-slot-text]').forEach(function (el) { el.textContent = slotTxt; });
      $$('[data-contact]').forEach(function (el) {
        if (s.contactEmail) { el.href = 'mailto:' + s.contactEmail; el.hidden = false; } else { el.hidden = true; }
      });
      var bar = $('[data-announcement]');
      if (bar && s.announcement) {
        bar.querySelector('[data-announcement-text]').textContent = s.announcement;
        bar.hidden = false;
      }
    }).catch(function () { /* l'API répond plus tard : la page affiche son propre message */ });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', chrome); else chrome();

  // ------------------------------------------------------------------ connexion par code mail
  /**
   * Formulaire mail + code à 6 chiffres. options.onLogin(session) est appelé une fois connecté.
   */
  BDS.mountLogin = function (root, options) {
    options = options || {};
    var uid = 'l' + Math.random().toString(36).slice(2, 7);
    root.innerHTML =
      '<form class="field" novalidate data-step="email">' +
      '<label for="' + uid + '-mail">' + esc(options.label || 'Adresse mail étudiante') + '</label>' +
      '<div class="email-row"><div class="input input-surf">' + BDS.icon('mail', 18, { color: '#626B76' }) +
      '<input id="' + uid + '-mail" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" placeholder="' + esc(options.placeholder || 'prenom.nom@etu.univ-cotedazur.fr') + '" required></div>' +
      '<button class="btn btn-dark" type="submit" style="min-height:52px">Recevoir un code</button></div>' +
      '<p class="hint" data-hint>Un code à 6 chiffres arrive par mail, pas besoin de compte.</p>' +
      '<p class="error-text" role="alert" hidden></p></form>' +
      '<div class="code-panel" data-step="code" hidden>' +
      '<p class="code-sent" aria-live="polite"><span class="circle">' + BDS.icon('check', 13, { sw: 2.6 }) + '</span><span class="code-spin" aria-hidden="true"></span>' +
      '<span data-sent-text></span></p>' +
      '<p class="hint code-spam">' + BDS.icon('alert', 15, { sw: 2 }) + '<span>Rien reçu au bout d’une minute ? Regarde dans tes <strong>spams</strong> (courrier indésirable) : le mail vient de « BDS Montagne ». ' +
      'Marque-le comme « Non spam » pour recevoir aussi ta confirmation et les rappels.</span></p>' +
      '<div class="code-boxes" role="group" aria-label="Code à 6 chiffres">' +
      [1, 2, 3, 4, 5, 6].map(function (i) {
        return '<input aria-label="Chiffre ' + i + ' du code" inputmode="numeric" pattern="[0-9]*" maxlength="1" autocomplete="' + (i === 1 ? 'one-time-code' : 'off') + '">';
      }).join('') + '<span class="code-wait" role="status"><span class="code-wait-dot" aria-hidden="true"><span class="code-spin"></span></span><span class="sr-only">Vérification du code…</span></span></div>' +
      '<p class="error-text" role="alert" style="margin-top:12px" hidden></p>' +
      '<p class="code-foot"><span data-validity>Valable 10 minutes</span> · <button type="button" class="link-btn" data-resend>Renvoyer le code</button> · ' +
      '<button type="button" class="link-btn" data-change>Changer d’adresse</button></p></div>';

    var form = $('[data-step="email"]', root);
    var mail = $('input', form);
    var btn = $('button[type=submit]', form);
    var err1 = $('.error-text', form);
    var panel = $('[data-step="code"]', root);
    var boxes = $$('.code-boxes input', panel);
    var err2 = $('.error-text', panel);
    var group = $('.code-boxes', panel);
    var sentText = $('[data-sent-text]', panel);
    var email = '';
    var verifying = false;
    var pending = null; // demande de code en cours

    // Réveille l'API dès que le formulaire est là, puis quand on revient de sa boîte mail avec le code
    BDS.wakeApi();
    mail.addEventListener('focus', BDS.wakeApi);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && !panel.hidden && document.body.contains(panel)) BDS.wakeApi();
    });

    if (options.hint) $('[data-hint]', root).textContent = options.hint;
    BDS.settings().then(function (s) {
      var allowed = s.allowedDomains || [];
      var doms = allowed.map(function (d) { return '@' + d; });
      // les deux adresses de l'université sont une seule boîte mail : le site les traite comme un seul compte
      var linked = allowed.length > 1 && (s.linkedDomains || []).some(function (g) {
        return allowed.every(function (d) { return g.indexOf(d) >= 0; });
      });
      if (doms.length && !options.hint) {
        $('[data-hint]', root).textContent = linked
          ? 'Ton adresse ' + doms.join(' ou ') + ' : c’est le même compte. Pas besoin de t’inscrire.'
          : 'Adresses acceptées : ' + doms.join(' et ') + '. Pas besoin de compte.';
      }
      $('[data-validity]', root).textContent = 'Valable ' + s.codeMinutes + ' minutes';
    }).catch(function () {});
    if (options.email) mail.value = options.email;

    function showErr(el, msg) { el.textContent = msg || ''; el.hidden = !msg; }

    function setSending(on) {
      panel.classList.toggle('is-sending', on);
      sentText.innerHTML = on ? 'Envoi du code à <strong>' + esc(email) + '</strong>…'
        : 'Code envoyé à <strong>' + esc(email) + '</strong>, regarde ta boîte mail';
    }

    /** Vérification en cours : cases grisées et roue qui tourne. */
    function setChecking(on) {
      group.classList.toggle('is-checking', on);
      group.setAttribute('aria-busy', String(on));
      boxes.forEach(function (b) { b.readOnly = on; });
    }

    // Le panneau du code s'ouvre tout de suite, sans attendre l'API : le mail met de toute façon quelques secondes à arriver.
    // Si l'envoi échoue, on revient à l'adresse avec le message d'erreur.
    function request() {
      email = mail.value.trim().toLowerCase();
      showErr(err1, '');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showErr(err1, 'Cette adresse mail ne semble pas valide.'); mail.focus(); return; }
      mail.readOnly = true;
      btn.hidden = true;
      panel.hidden = false;
      boxes.forEach(function (b) { b.value = ''; });
      group.classList.remove('is-invalid');
      setChecking(false);
      showErr(err2, '');
      setSending(true);
      boxes[0].focus();
      var req = pending = BDS.api('auth.request', { email: email }).then(function () {
        if (req !== pending) return;
        setSending(false);
        if (options.onCodeSent) options.onCodeSent(email);
      }).catch(function (e) {
        if (req !== pending) return;
        panel.hidden = true;
        mail.readOnly = false;
        btn.hidden = false;
        showErr(err1, e.message);
        mail.focus();
      }).then(function () { if (req === pending) pending = null; });
    }

    function verify() {
      var code = boxes.map(function (b) { return b.value; }).join('');
      if (code.length !== 6 || verifying || panel.hidden) return;
      if (pending) { pending.then(verify); return; } // le code tapé avant la réponse de l'envoi attend celle-ci
      verifying = true;
      showErr(err2, '');
      group.classList.remove('is-invalid');
      setChecking(true);
      BDS.api('auth.verify', { email: email, code: code }).then(function (d) {
        var s = { token: d.token, email: d.email, isAdmin: d.isAdmin, expiresAt: d.expiresAt };
        BDS.session.set(s);
        // la roue reste jusqu'à ce que la page affiche la suite
        if (options.onLogin) options.onLogin(s);
      }).catch(function (e) {
        setChecking(false);
        showErr(err2, e.message);
        group.classList.add('is-invalid');
        boxes.forEach(function (b) { b.value = ''; });
        boxes[0].focus();
      }).then(function () { verifying = false; });
    }

    form.addEventListener('submit', function (e) { e.preventDefault(); request(); });
    $('[data-resend]', root).addEventListener('click', request);
    $('[data-change]', root).addEventListener('click', function () {
      pending = null;
      panel.hidden = true; mail.readOnly = false; btn.hidden = false; mail.focus(); mail.select();
    });
    boxes.forEach(function (b, i) {
      b.addEventListener('input', function () {
        var digits = b.value.replace(/\D/g, '');
        if (digits.length > 1) { fill(digits, i); return; }
        b.value = digits;
        if (digits && i < 5) boxes[i + 1].focus();
        verify();
      });
      b.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace' && !b.value && i > 0) { boxes[i - 1].focus(); boxes[i - 1].value = ''; e.preventDefault(); }
        if (e.key === 'ArrowLeft' && i > 0) boxes[i - 1].focus();
        if (e.key === 'ArrowRight' && i < 5) boxes[i + 1].focus();
      });
      b.addEventListener('paste', function (e) {
        var t = (e.clipboardData || window.clipboardData).getData('text').replace(/\D/g, '');
        if (t) { e.preventDefault(); fill(t, 0); }
      });
      b.addEventListener('focus', function () { b.select(); });
    });
    function fill(digits, from) {
      for (var k = 0; k < digits.length && from + k < 6; k++) boxes[from + k].value = digits.charAt(k);
      boxes[Math.min(5, from + digits.length)].focus();
      verify();
    }
    return { focus: function () { mail.focus(); } };
  };

  // ------------------------------------------------------------------ calendrier de dates
  /**
   * Fenêtre de choix des dates. options : start, end (AAAA-MM-JJ), maxDays, slots, onApply(start, end).
   */
  BDS.datePicker = function (options) {
    var today = D.today();
    var maxDays = options.maxDays || 14;
    var slots = options.slots || [];
    var s = D.parse(options.start), e = D.parse(options.end), hover = null;
    if (s && (s < today || closedBetween(s, e || s))) { s = null; e = null; } // dates passées ou pendant une fermeture du local
    var view = new Date((s || today).getFullYear(), (s || today).getMonth(), 1);
    var minView = new Date(today.getFullYear(), today.getMonth(), 1);
    var maxView = new Date(today.getFullYear(), today.getMonth() + 6, 1);
    var lastFocus = document.activeElement;

    var back = document.createElement('div');
    back.className = 'dp-backdrop';
    var dlg = document.createElement('div');
    dlg.className = 'dp';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-labelledby', 'dp-title');
    document.body.appendChild(back);
    document.body.appendChild(dlg);
    document.body.style.overflow = 'hidden';

    /** Un jour de fermeture du local entre a et b compris ? */
    function closedBetween(a, b) {
      for (var x = a; x <= b; x = D.add(x, 1)) if (BDS.closureOn(x)) return true;
      return false;
    }
    /** Dernier jour possible pour une location qui commence le jour s : durée maximale, et pas au-delà d'une fermeture. */
    function lastDay() {
      var lim = D.add(s, maxDays - 1);
      var k = D.ymd(s);
      BDS.closures.forEach(function (c) { if (c.from > k) { var f = D.add(D.parse(c.from), -1); if (f < lim) lim = f; } });
      return lim;
    }
    function nextWeekend(offset) {
      var d = today;
      while (d.getDay() !== 6) d = D.add(d, 1);
      if (today.getDay() === 0) d = D.add(today, 6);
      return D.add(d, 7 * (offset || 0));
    }
    function month(m) {
      var first = new Date(m.getFullYear(), m.getMonth(), 1);
      var lead = (first.getDay() + 6) % 7;
      var n = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
      var html = '<div class="dp-month"><h3>' + D.monthTitle(m) + '</h3><div class="dp-grid" role="grid">' +
        ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map(function (x, i) {
          return '<span class="dp-dow" aria-hidden="true" title="' + ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'][i] + '">' + x + '</span>';
        }).join('');
      for (var k = 0; k < lead; k++) html += '<span></span>';
      var limit = s && !e ? lastDay() : null;
      var endPreview = e || previewEnd();
      for (var day = 1; day <= n; day++) {
        var d = new Date(m.getFullYear(), m.getMonth(), day);
        var closed = !!BDS.closureOn(d);
        var disabled = d < today || closed || (limit && d > limit) || d > D.add(today, 200);
        var cls = ['dp-day'];
        if (closed && d >= today) cls.push('closed');
        var pickDay = BDS.slots.isSlotDay(d, slots, 'pickup');
        var retOnly = !pickDay && BDS.slots.isSlotDay(d, slots, 'return');
        if (pickDay) cls.push('slot');
        if (retOnly) cls.push('slot-ret');
        if (D.same(d, today)) cls.push('today');
        if (s && D.same(d, s)) cls.push('range-start');
        if (s && D.same(d, s) && (!endPreview || D.same(endPreview, s))) cls.push('range-solo'); // pas encore de fin : pas de bande
        if (endPreview && D.same(d, endPreview)) cls.push('range-end');
        if (s && endPreview && d > s && d < endPreview) cls.push('in-range');
        var label = D.long(d) + (closed ? ', local fermé' : pickDay ? ', jour de retrait au local' : retOnly ? ', jour de retour au local' : '');
        html += '<button type="button" class="' + cls.join(' ') + '" data-d="' + D.ymd(d) + '"' + (disabled ? ' disabled' : '') +
          ' aria-label="' + label + '"' + ((s && D.same(d, s)) || (e && D.same(d, e)) ? ' aria-pressed="true"' : '') + '><span>' + day + '</span></button>';
      }
      return html + '</div></div>';
    }
    function summary() {
      if (s && e) {
        var days = D.diff(s, e) + 1;
        var pick = BDS.slots.pickupFor(s, slots);
        var ret = BDS.slots.returnFor(e, slots);
        var late = pick < today;
        return '<strong>' + D.range(s, e) + '</strong> · ' + D.days(days) + '<br>' +
          (late ? 'Retrait sur rendez-vous' : 'Retrait ' + D.short(pick).toLowerCase()) + ' · retour ' + D.short(ret).toLowerCase();
      }
      if (s) return '<strong>' + D.short(s) + '</strong> · choisis le dernier jour où tu skies (' + maxDays + ' jours au plus)';
      return 'Choisis le premier jour où tu skies.';
    }
    /** Points du calendrier : vert pour le retrait (et le retour), bleu pour un jour de retour seulement. */
    function legend() {
      var rank = function (x) { return (x.forPickup !== false ? 0 : 10) + (x.day + 6) % 7; }; // retrait d'abord
      var keys = slots.slice().sort(function (a, b) { return rank(a) - rank(b); }).map(function (x) {
        var pick = x.forPickup !== false, ret = x.forReturn !== false;
        var what = pick && ret ? 'retrait et retour' : pick ? 'retrait' : 'retour';
        return '<span class="dp-key"><i class="dp-dot' + (pick ? '' : ' ret') + '" aria-hidden="true"></i>' +
          esc(BDS.cap(JOURS[x.day]) + ' ' + BDS.slots.when(x)) + ' : ' + what + '</span>';
      });
      var tk = D.ymd(today);
      BDS.closures.forEach(function (c) {
        if (c.to >= tk) keys.push('<span class="dp-key"><i class="dp-dot closed" aria-hidden="true"></i>Local fermé ' + esc(c.label) + '</span>');
      });
      return keys.length ? '<p class="dp-legend">' + keys.join('') + '</p>' : '';
    }
    /** « Ce week-end » / « Le week-end suivant » : grisé si le local est fermé ces jours-là. */
    function quick(offset, text) {
      var w = nextWeekend(offset);
      return '<button type="button" class="chip" data-quick="' + offset + '"' + (closedBetween(w, D.add(w, 1)) ? ' disabled title="Local fermé"' : '') + '>' + text + '</button>';
    }
    function draw() {
      var second = new Date(view.getFullYear(), view.getMonth() + 1, 1);
      dlg.innerHTML =
        '<div class="dp-head"><h2 id="dp-title">Tes dates de location</h2>' +
        '<div class="dp-quick">' + quick(0, 'Ce week-end') + quick(1, 'Le week-end suivant') +
        '<button type="button" class="icon-btn icon-btn-sm" data-close aria-label="Fermer">' + BDS.icon('x', 16) + '</button></div></div>' +
        '<div class="dp-intro"><p class="dp-hint">Sélectionne <strong>uniquement les jours où tu skies</strong>, pas ceux du retrait ou du retour : ' +
        'on les calcule pour toi.</p>' + legend() + '</div>' +
        '<div class="dp-months">' +
        '<button type="button" class="dp-nav prev" data-nav="-1" aria-label="Mois précédent"' + (view <= minView ? ' disabled' : '') + '>' + BDS.icon('chev-left', 16) + '</button>' +
        '<button type="button" class="dp-nav next" data-nav="1" aria-label="Mois suivant"' + (view >= maxView ? ' disabled' : '') + '>' + BDS.icon('chev-right', 16) + '</button>' +
        month(view) + month(second) + '</div>' +
        '<div class="dp-foot"><p class="dp-summary" aria-live="polite">' + summary() + '</p>' +
        '<div class="dp-actions"><button type="button" class="btn btn-light" data-clear>Effacer</button>' +
        '<button type="button" class="btn btn-dark" data-apply' + (s && e ? '' : ' disabled') + '>Valider ces dates</button></div></div>';
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      dlg.classList.remove('show'); back.classList.remove('show');
      document.body.style.overflow = '';
      setTimeout(function () { dlg.remove(); back.remove(); }, 200);
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    function onKey(ev) { if (ev.key === 'Escape') close(); }

    dlg.addEventListener('click', function (ev) {
      var t = ev.target.closest('button');
      if (!t || t.disabled) return;
      if (t.hasAttribute('data-close')) return close();
      if (t.hasAttribute('data-nav')) {
        view = new Date(view.getFullYear(), view.getMonth() + Number(t.getAttribute('data-nav')), 1);
        draw();
        return;
      }
      if (t.hasAttribute('data-quick')) {
        s = nextWeekend(Number(t.getAttribute('data-quick')));
        e = D.add(s, 1);
        view = new Date(s.getFullYear(), s.getMonth(), 1);
        draw();
        return;
      }
      if (t.hasAttribute('data-clear')) { s = e = null; draw(); return; }
      if (t.hasAttribute('data-apply')) {
        if (s && e) { options.onApply(D.ymd(s), D.ymd(e)); close(); }
        return;
      }
      var d = D.parse(t.getAttribute('data-d'));
      if (!d) return;
      if (!s || e || d < s) { s = d; e = null; } else { e = d; }
      draw();
      var again = dlg.querySelector('[data-d="' + D.ymd(d) + '"]');
      if (again) again.focus();
    });
    /** Fin de location prévisualisée sous la souris : seulement après le début et dans la durée maximale. */
    function previewEnd() {
      return s && hover && hover >= s && hover <= lastDay() ? hover : null;
    }
    function paintPreview() {
      var endP = previewEnd();
      $$('[data-d]', dlg).forEach(function (b) {
        var x = D.parse(b.getAttribute('data-d'));
        b.classList.toggle('in-range', !!endP && x > s && x < endP);
        b.classList.toggle('range-end', !!endP && D.same(x, endP));
        b.classList.toggle('range-solo', D.same(x, s) && (!endP || D.same(endP, s)));
      });
    }
    dlg.addEventListener('mouseover', function (ev) {
      var t = ev.target.closest('[data-d]');
      if (!t || !s || e) return;
      var d = D.parse(t.getAttribute('data-d'));
      if (D.same(d, hover)) return;
      hover = d;
      paintPreview();
    });
    // la souris quitte le calendrier : la bande d'aperçu disparaît
    dlg.addEventListener('mouseleave', function () {
      if (!hover) return;
      hover = null;
      if (s && !e) paintPreview();
    });
    back.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
    draw();
    requestAnimationFrame(function () { back.classList.add('show'); dlg.classList.add('show'); });
    var first = dlg.querySelector('[data-d]:not([disabled])');
    if (first) setTimeout(function () { (dlg.querySelector('[aria-pressed="true"]') || first).focus(); }, 30);
  };

  // ------------------------------------------------------------------ signaler un bug
  /** « Téléphone · Safari · iOS · 390 px » : assez pour reproduire un bug, sans rien de personnel. */
  function deviceLabel() {
    var ua = navigator.userAgent || '';
    var touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    var kind = /iPad|Tablet/i.test(ua) ? 'Tablette' : touch || /Mobi/i.test(ua) ? 'Téléphone' : 'Ordinateur';
    var browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /OPR\//.test(ua) ? 'Opera' :
      /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Autre navigateur';
    var os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' :
      /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
    return [kind, browser, os, window.innerWidth + ' px'].filter(Boolean).join(' · ');
  }

  /** Fenêtre « Un bug ou une idée ? » : le retour arrive dans l'onglet Retours du Sheet. */
  BDS.openFeedback = function () {
    if ($('.feedback-modal')) return;
    var session = BDS.session.get();
    var lastFocus = document.activeElement;
    var kind = 'Bug';
    var back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = '<form class="modal feedback-modal" role="dialog" aria-modal="true" aria-labelledby="fb-title" novalidate>' +
      '<div class="modal-head"><h2 id="fb-title">Un bug ou une idée ?</h2><button type="button" class="icon-btn icon-btn-sm" data-close aria-label="Fermer">' + BDS.icon('x', 16) + '</button></div>' +
      '<p class="hint" style="margin-top:-8px">Dis-nous ce qui ne marche pas ou ce qui pourrait être mieux. Ton message arrive directement au pôle montagne.</p>' +
      '<div class="seg seg-sm" role="radiogroup" aria-label="Type de retour"><button type="button" role="radio" aria-checked="true" data-fb-kind="Bug">Un bug</button>' +
      '<button type="button" role="radio" aria-checked="false" data-fb-kind="Idée">Une idée</button></div>' +
      '<div class="field"><label for="fb-msg">Ce qui s’est passé</label><div class="input input-area"><textarea id="fb-msg" rows="5" maxlength="2000" ' +
      'placeholder="Ex. sur mon téléphone, le bouton « Réserver » ne fait rien quand je choisis le retrait sur rendez-vous."></textarea></div>' +
      '<p class="error-text" data-fb-err role="alert" hidden></p></div>' +
      (session ? '' : '<div class="field"><label for="fb-mail">Ton adresse mail <span class="muted">(facultatif, si tu veux une réponse)</span></label>' +
        '<div class="input"><input id="fb-mail" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false"></div></div>') +
      '<input class="fb-trap" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
      '<p class="hint">On ajoute la page et le type d’appareil (' + esc(deviceLabel().split(' · ').slice(0, 3).join(', ')) + ') pour nous aider à retrouver le problème.</p>' +
      '<div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap"><button type="button" class="btn btn-light" data-close>Annuler</button>' +
      '<button type="submit" class="btn btn-dark">' + BDS.icon('send', 16) + 'Envoyer</button></div></form>';
    document.body.appendChild(back);
    document.body.style.overflow = 'hidden';
    var form = $('form', back);
    var msg = $('#fb-msg', back);
    var errEl = $('[data-fb-err]', back);
    var send = $('button[type=submit]', form);
    function close() {
      document.removeEventListener('keydown', onKey);
      back.remove();
      document.body.style.overflow = '';
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    back.addEventListener('click', function (e) {
      if (e.target === back || e.target.closest('[data-close]')) return close();
      var k = e.target.closest('[data-fb-kind]');
      if (!k) return;
      kind = k.getAttribute('data-fb-kind');
      $$('[data-fb-kind]', back).forEach(function (b) { b.setAttribute('aria-checked', String(b === k)); });
      msg.placeholder = kind === 'Idée' ? 'Ex. ce serait pratique de voir des photos du matériel.' :
        'Ex. sur mon téléphone, le bouton « Réserver » ne fait rien quand je choisis le retrait sur rendez-vous.';
    });
    msg.addEventListener('input', function () { errEl.hidden = true; });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = msg.value.trim();
      if (text.length < 3) { errEl.textContent = 'Écris en quelques mots ce qui ne va pas.'; errEl.hidden = false; msg.focus(); return; }
      errEl.hidden = true;
      BDS.busy(send, true);
      var mailInput = $('#fb-mail', back);
      BDS.api('feedback', {
        kind: kind, message: text, page: location.pathname + location.search, device: deviceLabel(),
        email: mailInput ? mailInput.value.trim() : '', website: form.elements.website.value
      }).then(function () {
        close();
        BDS.toast('Merci ! Ton message est bien arrivé au pôle montagne.');
      }).catch(function (err) {
        BDS.busy(send, false);
        errEl.textContent = err.message;
        errEl.hidden = false;
      });
    });
    setTimeout(function () { msg.focus(); }, 30);
  };

  // ------------------------------------------------------------------ agenda
  BDS.downloadIcs = function (r) {
    var stamp = function (dateStr, time) { return dateStr.replace(/-/g, '') + 'T' + String(time || '12:00').replace(':', '') + '00'; };
    // créneau « avant 18h » : l'événement dure l'heure d'avant
    var hourBefore = function (t) { var m = /^(\d{2}):(\d{2})$/.exec(t || ''); return m ? ('0' + Math.max(0, +m[1] - 1)).slice(-2) + ':' + m[2] : ''; };
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BDS Polytech Nice//Location//FR', 'CALSCALE:GREGORIAN'];
    var place = CFG.LOCAL_ADDRESS || 'Local du BDS';
    var ev = function (uid, title, day, slot) {
      if (!day) return;
      lines.push('BEGIN:VEVENT', 'UID:' + uid + '@bds-montagne', 'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z',
        'DTSTART:' + stamp(day, slot ? slot.from || hourBefore(slot.to) : '13:30'), 'DTEND:' + stamp(day, slot ? slot.to : '14:00'),
        'SUMMARY:' + title, 'LOCATION:' + place, 'DESCRIPTION:Réservation ' + r.numero, 'END:VEVENT');
    };
    if (!r.pickupByAppointment) ev(r.numero + '-retrait', 'Retrait du matériel de ski (BDS)', r.pickup, r.pickupSlot);
    ev(r.numero + '-retour', 'Retour du matériel de ski (BDS)', r.due, r.dueSlot);
    lines.push('END:VCALENDAR');
    var blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'reservation-' + r.numero + '.ics';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };

  // ------------------------------------------------------------------ éléments partagés des réservations
  BDS.statusTag = function (r) {
    if (r.status === 'Annulée') return '<span class="tag">Annulée</span>';
    if (r.status === 'Rendue') return '<span class="tag">Rendue</span>';
    var pay = r.paid ? '<span class="tag tag-ok">Payée · ' + r.total + ' €</span>' :
      r.total ? '<span class="tag tag-warn">À payer · ' + r.total + ' €</span>' : '<span class="tag tag-ok">Gratuite</span>';
    if (r.status === 'Sortie') return '<span class="tag tag-dark">Matériel sorti</span> ' + pay;
    return pay;
  };
  BDS.pickupText = function (r) {
    if (r.pickupByAppointment) return { day: 'Sur rendez-vous', hours: 'On t’écrit sur WhatsApp pour fixer l’heure' };
    var d = D.parse(r.pickup);
    return { day: d ? D.long(d) : '', hours: D.hours(r.pickupSlot) };
  };
  BDS.returnText = function (r) {
    var d = D.parse(r.due);
    return { day: d ? D.long(d) : '', hours: D.hours(r.dueSlot) };
  };

  /** Carte d'une réservation (confirmation et « Mes réservations »). */
  BDS.resaCard = function (r, opts) {
    opts = opts || {};
    var pk = BDS.pickupText(r), rt = BDS.returnText(r);
    var block = function (icon, label, day, hours) {
      return '<div class="date-block"><span class="circle">' + BDS.icon(icon, 18) + '</span><span class="date-block-text"><span>' + esc(label) +
        '</span><strong>' + esc(day) + '</strong><span>' + esc(hours) + '</span></span></div>';
    };
    var items = (r.items || []).map(function (l) {
      var title = String(l.label || l.name || l.id).split(' · ')[0];
      var sub = [l.sizeLabel, l.price ? l.price + ' €' : 'Offert'].filter(Boolean).join(' · ');
      return '<li>' + BDS.thumb({ id: l.id, category: l.category, color: l.color }, 56, 12) + '<span class="t"><strong>' + esc(title) +
        '</strong><span>' + esc(sub) + '</span></span></li>';
    }).join('');
    var active = r.status === 'Confirmée' || r.status === 'Sortie';
    var head = opts.title || ('Réservation n° ' + r.numero);
    return '<div class="resa-card' + (opts.lift === false ? '' : '') + '">' +
      '<div class="resa-card-head"><span>' + esc(head) + '</span><span style="display:flex;flex-wrap:wrap;gap:6px">' + BDS.statusTag(r) + '</span></div>' +
      (opts.sub ? '<p class="hint" style="margin-top:4px">' + esc(opts.sub) + '</p>' : '') +
      '<div class="date-blocks">' + block('pin', 'Retrait au local', pk.day, pk.hours) + block('return', 'Retour au local', rt.day, rt.hours) + '</div>' +
      (active ? '<div style="margin-top:14px"><button type="button" class="btn btn-light' + (opts.blockBtn ? ' btn-block' : '') + '" data-ics="' + esc(r.numero) + '">' +
        BDS.icon('cal-plus', 16, { sw: 1.9 }) + 'Ajouter à mon agenda</button></div>' : '') +
      '<div class="divider"></div><ul class="items-grid">' + items + '</ul>' +
      (r.height ? '<div class="divider"></div><p class="fix-line">' + BDS.icon('wrench', 18, { sw: 1.7 }) + '<span>On règle tes fixations sur place : ' +
        r.height + ' cm, ' + r.weight + ' kg, niveau ' + esc(String(r.level || '').toLowerCase()) + '.</span></p>' : '') +
      (opts.foot || '') + '</div>';
  };

  // ------------------------------------------------------------------ menus déroulants
  // Sur ordinateur (souris ou pavé tactile), la liste ouverte d'un <select> prend le style du site.
  // Le <select> reste la référence : valeur, affichage fermé, événement « change », formulaire.
  // Sur téléphone et tablette tactile, on garde le menu natif, plus pratique au doigt.
  // Un <select data-native> garde toujours le menu natif.
  (function () {
    var fine = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;
    var open = null;
    var seq = 0;

    function usable(sel) {
      return !!(sel && fine && fine.matches && !sel.disabled && !sel.multiple && !(sel.size > 1) && !sel.hasAttribute('data-native'));
    }
    function anchorOf(sel) { return sel.closest('.sfield, .mobile-sort, .input') || sel; }
    function labelOf(sel) {
      if (sel.getAttribute('aria-label')) return sel.getAttribute('aria-label');
      var l = sel.labels && sel.labels[0];
      return l ? l.textContent.trim() : '';
    }
    function norm(t) { return String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

    function place(o) {
      var r = anchorOf(o.sel).getBoundingClientRect();
      var vw = document.documentElement.clientWidth, vh = window.innerHeight, gap = 6, m = 8;
      o.list.style.minWidth = Math.max(r.width, 160) + 'px';
      o.list.style.maxHeight = '';
      var h = o.list.offsetHeight, w = o.list.offsetWidth;
      var below = vh - r.bottom - gap - m, above = r.top - gap - m;
      var up = h > below && above > below;
      var room = up ? above : below;
      if (h > room) { o.list.style.maxHeight = Math.max(room, 120) + 'px'; h = o.list.offsetHeight; }
      o.list.classList.toggle('is-up', up);
      o.list.style.top = (up ? r.top - gap - h : r.bottom + gap) + 'px';
      o.list.style.left = Math.max(m, Math.min(r.left, vw - w - m)) + 'px';
    }

    function setActive(o, i) {
      if (i < 0 || i >= o.opts.length) return;
      if (o.active >= 0 && o.opts[o.active]) o.opts[o.active].classList.remove('is-active');
      o.active = i;
      o.opts[i].classList.add('is-active');
      o.list.setAttribute('aria-activedescendant', o.opts[i].id);
      var el = o.opts[i], top = el.offsetTop, bottom = top + el.offsetHeight;
      if (top < o.list.scrollTop) o.list.scrollTop = top - 6;
      else if (bottom > o.list.scrollTop + o.list.clientHeight) o.list.scrollTop = bottom - o.list.clientHeight + 6;
    }
    function step(o, from, dir) {
      for (var i = from + dir; i >= 0 && i < o.opts.length; i += dir) if (!o.sel.options[i].disabled) return i;
      return from;
    }
    function edge(o, dir) { return step(o, dir > 0 ? -1 : o.opts.length, dir); }

    function close(refocus) {
      if (!open) return;
      var o = open;
      open = null;
      document.removeEventListener('mousedown', outside, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      anchorOf(o.sel).classList.remove('dd-open');
      o.list.remove();
      if (refocus) o.sel.focus({ preventScroll: true });
    }
    function choose(o, i) {
      var opt = o.sel.options[i];
      if (!opt || opt.disabled) return;
      var changed = o.sel.selectedIndex !== i;
      o.sel.selectedIndex = i;
      close(true);
      if (changed) {
        o.sel.dispatchEvent(new Event('input', { bubbles: true }));
        o.sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    function outside(e) {
      if (!open) return;
      if (open.list.contains(e.target)) return;
      if (e.target === open.sel || (e.target.closest && e.target.closest('label') && e.target.closest('label').control === open.sel)) return;
      close(false);
    }
    function onScroll(e) { if (open && !open.list.contains(e.target)) close(false); }
    function onResize() { close(false); }

    function show(sel) {
      if (open && open.sel === sel) return close(true);
      close(false);
      var id = 'dd' + (++seq);
      var list = document.createElement('div');
      list.className = 'dd-list';
      list.id = id;
      list.setAttribute('role', 'listbox');
      list.tabIndex = -1;
      var lab = labelOf(sel);
      if (lab) list.setAttribute('aria-label', lab);
      if (sel.classList.contains('mini-select')) list.classList.add('dd-small');
      list.innerHTML = Array.prototype.map.call(sel.options, function (opt, i) {
        var on = i === sel.selectedIndex;
        return '<div class="dd-opt" role="option" id="' + id + '-' + i + '" data-i="' + i + '" aria-selected="' + on + '"' +
          (opt.disabled ? ' aria-disabled="true"' : '') + '><span class="dd-text">' + esc(opt.textContent) + '</span>' +
          (on ? '<span class="dd-check">' + BDS.icon('check', 12, { sw: 2.6 }) + '</span>' : '') + '</div>';
      }).join('');
      document.body.appendChild(list);
      var o = open = { sel: sel, list: list, opts: $$('.dd-opt', list), active: -1, typed: '', typedAt: 0 };
      anchorOf(sel).classList.add('dd-open');
      place(o);
      var start = sel.selectedIndex >= 0 && !sel.options[sel.selectedIndex].disabled ? sel.selectedIndex : edge(o, 1);
      if (start >= 0 && start < o.opts.length) setActive(o, start);
      list.focus({ preventScroll: true });
      requestAnimationFrame(function () { list.classList.add('is-open'); });

      list.addEventListener('mousedown', function (e) { e.preventDefault(); });
      list.addEventListener('mousemove', function (e) {
        var el = e.target.closest('.dd-opt');
        if (el && el.getAttribute('aria-disabled') !== 'true') setActive(o, +el.getAttribute('data-i'));
      });
      list.addEventListener('click', function (e) {
        var el = e.target.closest('.dd-opt');
        if (el) choose(o, +el.getAttribute('data-i'));
      });
      list.addEventListener('keydown', function (e) {
        var k = e.key;
        if (k === 'ArrowDown') { e.preventDefault(); setActive(o, step(o, o.active, 1)); }
        else if (k === 'ArrowUp') { e.preventDefault(); if (e.altKey) choose(o, o.active); else setActive(o, step(o, o.active, -1)); }
        else if (k === 'Home' || k === 'PageUp') { e.preventDefault(); setActive(o, edge(o, 1)); }
        else if (k === 'End' || k === 'PageDown') { e.preventDefault(); setActive(o, edge(o, -1)); }
        else if (k === 'Enter' || k === ' ') { e.preventDefault(); choose(o, o.active); }
        else if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
        else if (k === 'Tab') { close(true); }
        else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          var now = Date.now();
          o.typed = (now - o.typedAt > 700 ? '' : o.typed) + norm(k);
          o.typedAt = now;
          var from = o.typed.length > 1 ? o.active : o.active + 1;
          for (var n = 0; n < o.opts.length; n++) {
            var i = (from + n + o.opts.length) % o.opts.length;
            if (!sel.options[i].disabled && norm(sel.options[i].textContent).indexOf(o.typed) === 0) { setActive(o, i); break; }
          }
        }
      });
      document.addEventListener('mousedown', outside, true);
      window.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onResize);
    }

    document.addEventListener('mousedown', function (e) {
      if (e.button !== 0 || !e.target.closest) return;
      var sel = e.target.closest('select');
      if (!sel) {
        var l = e.target.closest('label');
        sel = l && l.control && l.control.tagName === 'SELECT' ? l.control : null;
        if (sel && e.target.closest('input, textarea, button, a')) sel = null;
      }
      if (!usable(sel)) return;
      e.preventDefault();
      sel.focus({ preventScroll: true });
      show(sel);
    });
    document.addEventListener('keydown', function (e) {
      var sel = e.target;
      if (!sel || sel.tagName !== 'SELECT' || !usable(sel) || (open && open.sel === sel)) return;
      var k = e.key;
      if (k === ' ' || k === 'Enter' || k === 'F4' || k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); show(sel); }
    });
  })();
})();
