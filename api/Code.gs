/**
 * BDS Montagne · API de location de matériel
 * ------------------------------------------------------------
 * À coller dans l'éditeur Apps Script du Google Sheet « Inventaire matériel BDS montagne »
 * (Extensions > Apps Script), puis à déployer en application web.
 *
 * Le site appelle cette API avec fetch() :
 *   - GET  ?action=settings | catalogue&start=AAAA-MM-JJ&end=AAAA-MM-JJ
 *   - POST corps JSON (Content-Type: text/plain) { action: '...', ... }
 *
 * Les réglages « métier » (adresses autorisées, durée max, créneaux, admins…)
 * se changent dans l'onglet « Paramètres » du Sheet, les prix dans « Tarifs ».
 * Les réglages techniques sont dans CONFIG ci-dessous.
 */

// =============================================================== CONFIG
var CONFIG = {
  SHEET_ID: '1sk8Wt4-a2Ql122VOE3ylttuE_X6NpC2c372XKZV0zcI',
  SITE_URL: 'https://pns-bds-montagne.github.io/location-bds/', // adresse du site, avec le / final
  CONTACT_EMAIL: 'whiteoutclubpns@gmail.com',          // adresse de réponse des mails (ex. celle du BDS)
  MAIL_SENDER_NAME: 'BDS Montagne',
  TIMEZONE: 'Europe/Paris',
  SHEETS: { RESERVATIONS: 'Réservations', PARAMS: 'Paramètres', TARIFS: 'Tarifs', FEEDBACK: 'Retours', SALES: 'Ventes', PURCHASES: 'Dépenses' },
  FEEDBACK_HEADERS: ['Date', 'Type', 'Message', 'Page', 'Adresse', 'Appareil', 'Traité'],
  // Onglet Dépenses (créé par l'API au premier achat) : achats prévus, faits ou abandonnés, une ligne par article
  PURCHASE_HEADERS: ['N°', 'Ajouté le', 'Article', 'Statut', 'Prix unitaire', 'Quantité', "Date d'achat", 'Boutique', 'Lien', 'Image', 'Détails', 'Ajouté par'],
  PURCHASE_STATUS: { PLANNED: 'Prévu', DONE: 'Acheté', DROPPED: 'Abandonné' },
  // Domaines d'une même boîte mail : prenom.nom@ l'un ou l'autre = le même compte (le premier sert de référence)
  LINKED_DOMAINS: [['etu.univ-cotedazur.fr', 'etu.unice.fr']],
  CATEGORIES: [
    { sheet: 'Skis', key: 'skis', label: 'Skis', one: 'Skis' },
    { sheet: 'Chaussures', key: 'chaussures', label: 'Chaussures', one: 'Chaussures' },
    { sheet: 'Bâtons', key: 'batons', label: 'Bâtons', one: 'Bâtons' },
    { sheet: 'Casques', key: 'casques', label: 'Casques', one: 'Casque' },
    { sheet: 'Snowboards', key: 'snowboards', label: 'Snowboards', one: 'Snowboard' }
  ],
  STATUS: { CONFIRMED: 'Confirmée', OUT: 'Sortie', RETURNED: 'Rendue', CANCELLED: 'Annulée' },
  PAYMENT: { ONLINE: 'HelloAsso', ON_SITE: 'Sur place' },
  LEVELS: ['Débutant', 'Intermédiaire', 'Confirmé'],
  RETURN_STATES: ['Très bon', 'Bon', 'Correct', 'Mauvais', 'À réparer'],
  LIMITS: {
    MAX_ACTIVE_RESERVATIONS_PER_EMAIL: 3,
    CODE_REQUESTS_PER_HOUR: 5,
    CODE_MAX_ATTEMPTS: 5,
    CODES_PER_DAY: 80,            // garde de la marge sur le quota Gmail (100 mails par jour)
    MIN_MAIL_QUOTA_FOR_CODES: 10, // en dessous, on garde les mails restants pour les confirmations
    FEEDBACK_PER_DAY: 40          // retours du bouton « Signaler un bug », tous visiteurs confondus
  },
  DEFAULTS: {
    allowedDomains: ['etu.unice.fr', 'etu.univ-cotedazur.fr'],
    maxDays: 14,
    codeMinutes: 10,
    rememberDays: 30,
    admins: [],
    slots: [{ day: 4, from: '13:30', to: '17:30', forPickup: true, forReturn: true }],
    announcement: '',
    community: '',                // lien d'invitation de la communauté WhatsApp du BDS (ligne « Communauté WhatsApp »)
    deposit: 50,                  // caution par location, en euros (ligne « Caution » de Paramètres, 0 pour la retirer)
    budget: [],                   // lignes « Budget de départ · … » de Paramètres : { label, amount, note } (espace admin)
    closures: []                  // lignes « Local fermé » de Paramètres : { from, to } en AAAA-MM-JJ, bornes comprises
  },
  // Réglages, articles et réservations en cours sont gardés en cache. Le cache est vidé à chaque écriture de l'API
  // et à chaque modification du Sheet (déclencheur sheetChanged créé par setup) : cette durée n'est qu'un filet.
  CACHE_SECONDS: 1800
};

// =============================================================== POINTS D'ENTRÉE
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (['settings', 'catalogue', 'ping'].indexOf(String(p.action || '')) < 0) {
    return json_({ ok: false, error: { code: 'methode', message: 'Utilise une requête POST pour cette action.' } });
  }
  return handle_(p);
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: { code: 'json', message: 'Requête illisible.' } });
  }
  if (body && body.eventType) return json_(haWebhook_(body)); // notification envoyée par HelloAsso
  return handle_(body || {});
}

function routes_() {
  return {
    'ping': function () { return { pong: true, time: new Date().toISOString() }; },
    'settings': apiSettings_,
    'catalogue': apiCatalogue_,
    'quote': apiQuote_,
    'auth.request': apiAuthRequest_,
    'auth.verify': apiAuthVerify_,
    'me': apiMe_,
    'reservation.create': function (p) { return apiReservationCreate_(p, {}); },
    'reservation.mine': apiReservationMine_,
    'reservation.get': apiReservationGet_,
    'reservation.cancel': apiReservationCancel_,
    'feedback': apiFeedback_,
    'payment.start': apiPaymentStart_,
    'payment.check': apiPaymentCheck_,
    'admin.day': apiAdminDay_,
    'admin.list': apiAdminList_,
    'admin.update': apiAdminUpdate_,
    'admin.remind': apiAdminRemind_,
    'admin.create': apiAdminCreate_,
    'admin.edit': apiAdminEdit_,
    'admin.budget': apiAdminBudget_,
    'admin.purchase': apiAdminPurchase_,
    'admin.linkInfo': apiAdminLinkInfo_
  };
}

/** Actions qui ne touchent ni aux réservations ni aux articles : les autres vident leur cache. */
var READ_ONLY_ = ['ping', 'settings', 'catalogue', 'quote', 'auth.request', 'auth.verify', 'me', 'reservation.mine',
  'reservation.get', 'admin.day', 'admin.list', 'admin.remind', 'feedback', 'admin.budget', 'admin.purchase', 'admin.linkInfo'];

function handle_(p) {
  var action = String(p.action || '');
  var fn = routes_()[action];
  try {
    if (!fn) throw new ApiError('action', 'Action inconnue : ' + action, 404);
    try {
      return json_({ ok: true, data: fn(p) });
    } finally {
      if (READ_ONLY_.indexOf(action) < 0) invalidateData_();
    }
  } catch (err) {
    if (err instanceof ApiError) {
      return json_({ ok: false, error: { code: err.code, message: err.message, details: err.details || null } });
    }
    console.error(err && err.stack ? err.stack : err);
    return json_({ ok: false, error: { code: 'serveur', message: 'Erreur du serveur. Réessaie dans un instant.' } });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function ApiError(code, message, status, details) {
  this.code = code;
  this.message = message;
  this.status = status || 400;
  this.details = details || null;
}

// =============================================================== RÉGLAGES (onglets Paramètres et Tarifs)
function apiSettings_() {
  var s = getSettings_();
  return {
    slots: s.slots.map(function (x) {
      return { day: x.day, dayLabel: cap_(JOURS_[x.day]), from: x.from, to: x.to, forPickup: x.forPickup, forReturn: x.forReturn };
    }),
    maxDays: s.maxDays,
    allowedDomains: s.allowedDomains,
    linkedDomains: CONFIG.LINKED_DOMAINS,
    codeMinutes: s.codeMinutes,
    pricing: s.pricing,
    levels: CONFIG.LEVELS,
    returnStates: CONFIG.RETURN_STATES,
    onlinePayment: haEnabled_(),
    announcement: s.announcement || '',
    contactEmail: CONFIG.CONTACT_EMAIL || '',
    deposit: s.deposit || 0,
    community: s.community || '',
    closures: (s.closures || []).filter(function (c) { return c.to >= ymd_(today_()); }).map(function (c) {
      return { from: c.from, to: c.to, label: closureLabel_(c) };
    }),
    today: ymd_(today_())
  };
}

function getSettings_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('settings:v2');
  if (hit) return JSON.parse(hit);

  var s = JSON.parse(JSON.stringify(CONFIG.DEFAULTS));
  var values = sheet_(CONFIG.SHEETS.PARAMS).getDataRange().getDisplayValues();
  var slotsHeader = -1;
  for (var i = 0; i < values.length; i++) {
    var k = norm_(values[i][0]);
    var v = values[i][1];
    if (!k) continue;
    if (k.indexOf('adresses mail autorisees') === 0) {
      s.allowedDomains = splitList_(v).map(function (d) { return d.replace(/^@/, '').toLowerCase(); });
    } else if (k.indexOf('duree maximale') === 0) {
      s.maxDays = num_(v) || s.maxDays;
    } else if (k.indexOf('validite du code') === 0) {
      s.codeMinutes = num_(v) || s.codeMinutes;
    } else if (k.indexOf('le site se souvient') === 0) {
      s.rememberDays = num_(v) || s.rememberDays;
    } else if (k.indexOf('emails des admins') === 0) {
      s.admins = splitList_(v).map(function (e) { return e.toLowerCase(); });
    } else if (k.indexOf('annonce') === 0) {
      s.announcement = String(v || '').trim();
    } else if (k.indexOf('caution') === 0) {
      var dep = num_(v);
      if (dep !== null) s.deposit = Math.max(0, dep);
    } else if (k.indexOf('communaute whatsapp') === 0) {
      var url = String(v || '').trim();
      s.community = /^https:\/\/\S+$/i.test(url) ? url : '';
    } else if (k.indexOf('budget de depart') === 0) {
      // « Budget de départ · matériel ski (€) | 290 | note facultative » : une ligne par enveloppe, toutes additionnées
      var amount = num_(v);
      if (amount !== null) s.budget.push({ label: budgetLabel_(values[i][0]), amount: amount, note: String(values[i][2] || '').trim() });
    } else if (k.indexOf('local ferme') === 0) {
      // « Local fermé (vacances) | du 19/12/2026 au 03/01/2027 » : ni location, ni retrait, ni retour ces jours-là
      var ds = (String(v || '') + ' ' + String(values[i][2] || '')).match(/\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}/g) || [];
      var cf = cellDate_(ds[0]);
      var ct = cellDate_(ds[1] || ds[0]);
      if (cf && ct) s.closures.push({ from: ymd_(cf <= ct ? cf : ct), to: ymd_(cf <= ct ? ct : cf) });
    } else if (k === 'jour' && norm_(values[i][1]) === 'de') {
      slotsHeader = i;
    }
  }
  if (slotsHeader >= 0) {
    var slots = [];
    for (var r = slotsHeader + 1; r < values.length; r++) {
      var day = dayIndex_(values[r][0]);
      if (day < 0) break;
      var use = slotUse_(values[r][3]);
      slots.push({ day: day, from: hhmm_(values[r][1]), to: hhmm_(values[r][2]), forPickup: use.pickup, forReturn: use.ret });
    }
    if (slots.length) s.slots = slots;
  }
  s.pricing = readCoefficients_();
  cache.put('settings:v2', JSON.stringify(s), CONFIG.CACHE_SECONDS);
  return s;
}

function readCoefficients_() {
  var values = sheet_(CONFIG.SHEETS.TARIFS).getDataRange().getDisplayValues();
  var coefs = {};
  var extra = 0.15;
  var start = -1;
  for (var i = 0; i < values.length; i++) {
    var k = norm_(values[i][0]).replace('’', "'");
    if (k.indexOf("jours d'utilisation") === 0) { start = i; continue; }
    if (start < 0) continue;
    if (k.indexOf('par jour au-dela') === 0) {
      var e = num_(values[i][1]);
      if (e !== null) extra = e;
      break;
    }
    var d = num_(values[i][0]);
    var c = num_(values[i][1]);
    if (d === null || c === null) { if (!k) break; continue; }
    coefs[d] = c;
  }
  if (!coefs[2]) coefs = { 1: 0.8, 2: 1, 3: 1.35, 4: 1.65, 5: 1.9, 6: 2.1, 7: 2.25 };
  return { coefs: coefs, extraPerDay: extra };
}

function coefFor_(days, pricing) {
  if (pricing.coefs[days] !== undefined) return pricing.coefs[days];
  var known = Object.keys(pricing.coefs).map(Number);
  var maxKnown = Math.max.apply(null, known);
  if (days > maxKnown) return pricing.coefs[maxKnown] + (days - maxKnown) * pricing.extraPerDay;
  return days / 2;
}

function priceFor_(item, days, settings) {
  return Math.round(item.price * coefFor_(days, settings.pricing) + 1e-9);
}

// =============================================================== CATALOGUE
function getItems_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('items:v1');
  if (hit) return JSON.parse(hit);

  var items = [];
  var book = ss_();
  CONFIG.CATEGORIES.forEach(function (cat) {
    var sh = book.getSheetByName(cat.sheet);
    if (!sh) return;
    var values = sh.getDataRange().getValues();
    if (!values.length) return;
    var headers = values[0].map(norm_);
    var c = function (row, name) {
      var idx = headers.indexOf(norm_(name));
      return idx < 0 ? '' : row[idx];
    };
    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      var id = String(c(row, 'N°') || '').trim();
      if (!id) continue;
      var price = num_(c(row, 'Prix week-end'));
      var status = norm_(c(row, 'Statut'));
      var item = {
        id: id,
        category: cat.key,
        categoryLabel: cat.label,
        brand: String(c(row, 'Marque') || '').trim(),
        color: String(c(row, 'Coloris') || '').trim(),
        gamme: String(c(row, 'Gamme') || '').trim(),
        etat: String(c(row, 'État') || '').trim(),
        price: price === null ? 0 : price,
        photo: photoUrl_(c(row, 'Photo')),
        outOfService: status === 'hors service' || (price === null && cat.key !== 'batons'),
        size: '',
        sizeLabel: ''
      };
      if (status === 'loue' || status === 'reserve') {
        var holdFrom = cellDate_(c(row, 'Date de sortie'));
        var holdTo = cellDate_(c(row, 'Retour prévu'));
        item.hold = { kind: status === 'loue' ? 'out' : 'reserved', from: holdFrom ? ymd_(holdFrom) : '', to: holdTo ? ymd_(holdTo) : '' };
      }
      if (cat.key === 'skis' || cat.key === 'snowboards') {
        item.size = num_(c(row, 'Taille (cm)')) || '';
        item.sizeLabel = item.size ? item.size + ' cm' : '';
        if (cat.key === 'snowboards') item.bindings = String(c(row, 'Fixations') || '').trim();
      } else if (cat.key === 'chaussures') {
        item.size = String(c(row, 'Pointure (EU)') || '').trim();
        item.sizeLabel = item.size ? 'Pointure ' + item.size : '';
        item.mondopoint = String(c(row, 'Mondopoint') || '').trim();
        item.sole = String(c(row, 'Semelle (mm)') || '').trim();
      } else if (cat.key === 'batons') {
        item.size = num_(c(row, 'Longueur (cm)')) || '';
        item.sizeLabel = item.size ? item.size + ' cm' : '';
      } else if (cat.key === 'casques') {
        item.size = String(c(row, 'Taille') || '').trim();
        item.sizeLabel = item.size ? 'Taille ' + item.size : '';
      }
      item.name = item.brand || cat.one;
      item.label = (cat.one + ' ' + item.brand).trim() + (item.sizeLabel ? ' · ' + item.sizeLabel : '');
      items.push(item);
    }
  });
  cache.put('items:v1', JSON.stringify(items), CONFIG.CACHE_SECONDS);
  return items;
}

function publicItem_(it) {
  var o = {
    id: it.id, category: it.category, categoryLabel: it.categoryLabel, name: it.name, label: it.label,
    brand: it.brand, color: it.color, gamme: it.gamme, etat: it.etat, size: it.size, sizeLabel: it.sizeLabel,
    price: it.price, photo: it.photo
  };
  if (it.bindings) o.bindings = it.bindings;
  if (it.mondopoint) o.mondopoint = it.mondopoint;
  if (it.sole) o.sole = it.sole;
  return o;
}

function apiCatalogue_(p) {
  var s = getSettings_();
  var items = getItems_();
  var out = { items: [], period: null };
  var period = null;
  var busy = {};
  if (p.start && p.end) {
    period = period_(p.start, p.end, p.pickup, s);
    busy = busyItems_(period, bookedLines_(), null);
    out.period = periodJson_(period, s);
  }
  items.forEach(function (it) {
    if (it.outOfService) return;
    var o = publicItem_(it);
    if (period) {
      o.available = !busy[it.id];
      o.periodPrice = priceFor_(it, period.days, s);
    }
    out.items.push(o);
  });
  return out;
}

function apiQuote_(p) {
  var s = getSettings_();
  var period = period_(p.start, p.end, p.pickup, s);
  var byId = indexById_(getItems_());
  var ids = uniqueIds_(p.items);
  var busy = busyItems_(period, bookedLines_(), null);
  var total = 0;
  var lines = ids.map(function (id) {
    var it = byId[id];
    if (!it || it.outOfService) return { id: id, unknown: true, available: false };
    var price = priceFor_(it, period.days, s);
    total += price;
    return { id: id, name: it.name, label: it.label, category: it.category, weekendPrice: it.price, price: price, available: !busy[id] };
  });
  return { period: periodJson_(period, s), lines: lines, total: total };
}

function photoUrl_(v) {
  var s = String(v || '').trim();
  if (!/^https?:\/\//i.test(s)) return '';
  var m = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{20,})/.exec(s);
  return m ? 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1000' : s;
}

// =============================================================== DATES ET CRÉNEAUX
var JOURS_ = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
var MOIS_ = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/**
 * Période demandée : jours d'utilisation, retrait (dernier créneau de retrait avant) et retour (premier créneau
 * de retour après). Un créneau sert au retrait et au retour, sauf si sa colonne « Pour » dit « Retour » ou « Retrait ».
 */
function period_(startStr, endStr, pickupMode, s, opts) {
  var start = parseYmd_(startStr);
  var end = parseYmd_(endStr);
  if (!start || !end) throw new ApiError('dates', 'Choisis une date de début et une date de fin.');
  if (end < start) throw new ApiError('dates', 'La date de fin doit être après la date de début.');
  var days = daysBetween_(start, end) + 1;
  if (days > s.maxDays) throw new ApiError('dates', 'Une location dure au maximum ' + s.maxDays + ' jours.');
  var today = today_();
  if (start < today) throw new ApiError('dates', 'La date de début est déjà passée.');
  // local fermé (vacances) : pas de location ces jours-là, sauf pour un admin (admin.create)
  if (!(opts && opts.ignoreClosure)) {
    for (var d = start; d <= end; d = addDays_(d, 1)) {
      var c = closureOn_(d, s);
      if (c) throw closedError_(c);
    }
  }
  var mode = pickupMode === 'rdv' ? 'rdv' : 'creneau';
  var pickup = pickupFor_(start, s);
  var tooLate = pickup < today;
  if (tooLate && mode === 'rdv') {
    pickup = addDays_(start, -1) < today ? today : addDays_(start, -1);
    if (closureOn_(pickup, s)) pickup = start; // veille de fermeture : retrait le jour même
  }
  return {
    start: start, end: end, days: days, mode: mode, tooLate: tooLate && mode !== 'rdv',
    pickup: pickup, due: returnFor_(end, s), coef: coefFor_(days, s.pricing)
  };
}

function periodJson_(pr, s) {
  var ps = slotFor_(pr.pickup, s, 'pickup');
  var ds = slotFor_(pr.due, s, 'return');
  return {
    start: ymd_(pr.start), end: ymd_(pr.end), days: pr.days, coef: pr.coef, mode: pr.mode, tooLate: pr.tooLate,
    pickup: ymd_(pr.pickup), pickupLabel: frDate_(pr.pickup), pickupSlot: pr.mode === 'rdv' ? null : ps,
    due: ymd_(pr.due), dueLabel: frDate_(pr.due), dueSlot: ds,
    label: frRange_(pr.start, pr.end)
  };
}

// 60 jours de recherche : une fermeture de vacances peut sauter plusieurs semaines de créneaux
function pickupFor_(start, s) {
  for (var i = 0; i <= 60; i++) {
    var d = addDays_(start, -i);
    if (isSlotDay_(d, s, 'pickup')) return d;
  }
  return addDays_(start, -1);
}

function returnFor_(end, s) {
  for (var i = 1; i <= 60; i++) {
    var d = addDays_(end, i);
    if (isSlotDay_(d, s, 'return')) return d;
  }
  return addDays_(end, 1);
}

/** Fermeture du local (ligne « Local fermé » de Paramètres) qui contient le jour d, ou null. */
function closureOn_(d, s) {
  var k = ymd_(d);
  var list = s.closures || [];
  for (var i = 0; i < list.length; i++) if (list[i].from <= k && k <= list[i].to) return list[i];
  return null;
}

/** « du samedi 19 décembre au dimanche 3 janvier » */
function closureLabel_(c) {
  return 'du ' + frDate_(parseYmd_(c.from)).toLowerCase() + ' au ' + frDate_(parseYmd_(c.to)).toLowerCase();
}

function closedError_(c) {
  return new ApiError('ferme', 'Le local est fermé ' + closureLabel_(c) + ' (vacances) : pas de location ces jours-là. Choisis des dates à partir du ' +
    frDate_(addDays_(parseYmd_(c.to), 1)).toLowerCase() + '.', 409, { from: c.from, to: c.to });
}

/** kind : 'pickup' (retrait), 'return' (retour), ou rien pour n'importe quel créneau. */
function slotServes_(x, kind) {
  if (kind === 'pickup') return x.forPickup !== false;
  if (kind === 'return') return x.forReturn !== false;
  return true;
}

/** Jour de créneau au local (retrait, retour ou les deux), hors fermeture. */
function isSlotDay_(d, s, kind) {
  return !closureOn_(d, s) && s.slots.some(function (x) { return x.day === d.getDay() && slotServes_(x, kind); });
}

function slotFor_(d, s, kind) {
  for (var i = 0; i < s.slots.length; i++) {
    var x = s.slots[i];
    if (x.day === d.getDay() && slotServes_(x, kind)) return { from: x.from, to: x.to };
  }
  return null;
}

/** Colonne « Pour » des créneaux : vide ou « Retrait et retour », « Retour seulement », « Retrait seulement ». */
function slotUse_(v) {
  var k = norm_(v);
  var pickup = k.indexOf('retrait') >= 0;
  var ret = k.indexOf('retour') >= 0;
  if (!pickup && !ret) return { pickup: true, ret: true };
  return { pickup: pickup, ret: ret };
}

function tz_() { return CONFIG.TIMEZONE; }
function ymd_(d) { return Utilities.formatDate(d, tz_(), 'yyyy-MM-dd'); }
function today_() { return parseYmd_(ymd_(new Date())); }
function addDays_(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
function pad2_(n) { return ('0' + n).slice(-2); }
function cap_(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

function parseYmd_(s) {
  if (s instanceof Date) return isNaN(s) ? null : new Date(s.getFullYear(), s.getMonth(), s.getDate());
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  var d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 ? d : null;
}

function cellDate_(v) {
  if (v instanceof Date) return isNaN(v) ? null : parseYmd_(ymd_(v));
  var s = String(v || '').trim();
  if (!s) return null;
  var m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  return parseYmd_(s);
}

function daysBetween_(a, b) {
  return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
}

function frDate_(d) { return cap_(JOURS_[d.getDay()]) + ' ' + d.getDate() + ' ' + MOIS_[d.getMonth()]; }

function frRange_(a, b) {
  if (a.getTime() === b.getTime()) return frDate_(a);
  var left = JOURS_[a.getDay()] + ' ' + a.getDate() + (a.getMonth() !== b.getMonth() ? ' ' + MOIS_[a.getMonth()] : '');
  return 'Du ' + left + ' au ' + JOURS_[b.getDay()] + ' ' + b.getDate() + ' ' + MOIS_[b.getMonth()];
}

function hhmm_(v) {
  var m = /^(\d{1,2})\s*[:hH]\s*(\d{2})?/.exec(String(v || '').trim());
  return m ? pad2_(+m[1]) + ':' + (m[2] || '00') : '';
}

function hourLabel_(slot) {
  if (!slot) return '';
  var f = function (t) { return t.replace(':', 'h').replace(/h00$/, 'h'); };
  if (!slot.from && !slot.to) return '';
  if (!slot.from) return 'avant ' + f(slot.to);
  if (!slot.to) return 'à partir de ' + f(slot.from);
  return f(slot.from) + '–' + f(slot.to);
}

function dayIndex_(v) {
  var k = norm_(v);
  for (var i = 0; i < 7; i++) if (k === JOURS_[i]) return i;
  return -1;
}

// =============================================================== CONNEXION PAR CODE MAIL
function apiAuthRequest_(p) {
  var s = getSettings_();
  var email = cleanEmail_(p.email);
  if (!email) throw new ApiError('email', 'Adresse mail invalide.');
  if (!emailAllowed_(email, s)) {
    throw new ApiError('email_domaine', 'Utilise ton adresse étudiante (' +
      s.allowedDomains.map(function (d) { return '@' + d; }).join(' ou ') + ').');
  }
  var cache = CacheService.getScriptCache();
  var eh = sha256Hex_(email);
  var rlKey = 'rl:code:' + eh;
  var count = Number(cache.get(rlKey) || 0);
  if (count >= CONFIG.LIMITS.CODE_REQUESTS_PER_HOUR) {
    throw new ApiError('trop_de_demandes', 'Trop de codes demandés. Réessaie dans une heure.', 429);
  }
  var dayKey = 'rl:codes:' + ymd_(new Date());
  var dayCount = Number(cache.get(dayKey) || 0);
  if (dayCount >= CONFIG.LIMITS.CODES_PER_DAY || MailApp.getRemainingDailyQuota() < CONFIG.LIMITS.MIN_MAIL_QUOTA_FOR_CODES) {
    throw new ApiError('quota', "Le site a envoyé trop de mails aujourd'hui. Réessaie demain ou écris au BDS.", 429);
  }
  var code = newCode_();
  var exp = Math.floor(Date.now() / 1000) + s.codeMinutes * 60;
  cache.put('code:' + eh, JSON.stringify({ h: codeHash_(email, code), t: 0, x: exp }), s.codeMinutes * 60);
  cache.put(rlKey, String(count + 1), 3600);
  cache.put(dayKey, String(dayCount + 1), 21600);
  sendCodeMail_(email, code, s.codeMinutes);
  return { sent: true, email: email, expiresInMinutes: s.codeMinutes };
}

function apiAuthVerify_(p) {
  var s = getSettings_();
  var email = cleanEmail_(p.email);
  var code = String(p.code || '').replace(/\D/g, '');
  if (!email || code.length !== 6) throw new ApiError('code', 'Entre le code à 6 chiffres reçu par mail.');
  var cache = CacheService.getScriptCache();
  var key = 'code:' + sha256Hex_(email);
  var raw = cache.get(key);
  if (!raw) throw new ApiError('code_expire', 'Ce code a expiré. Demande un nouveau code.');
  var data = JSON.parse(raw);
  if (data.t >= CONFIG.LIMITS.CODE_MAX_ATTEMPTS) {
    cache.remove(key);
    throw new ApiError('code_bloque', "Trop d'essais. Demande un nouveau code.");
  }
  if (!safeEq_(data.h, codeHash_(email, code))) {
    data.t += 1;
    var left = Math.max(1, data.x - Math.floor(Date.now() / 1000));
    cache.put(key, JSON.stringify(data), left);
    throw new ApiError('code_faux', 'Code incorrect. Vérifie le dernier mail reçu.');
  }
  cache.remove(key);
  var exp = Math.floor(Date.now() / 1000) + s.rememberDays * 86400;
  return { token: signToken_(email, exp), email: email, isAdmin: isAdmin_(email, s), expiresAt: exp };
}

function apiMe_(p) {
  var email = requireUser_(p);
  return { email: email, isAdmin: isAdmin_(email, getSettings_()) };
}

function requireUser_(p) {
  var email = readToken_(p.token);
  if (!email) throw new ApiError('session', 'Ta session a expiré. Reconnecte-toi avec un code.', 401);
  return email;
}

function requireAdmin_(p) {
  var email = requireUser_(p);
  if (!isAdmin_(email, getSettings_())) throw new ApiError('interdit', 'Accès réservé aux admins du BDS.', 403);
  return email;
}

function isAdmin_(email, s) { return s.admins.some(function (a) { return sameAccount_(a, email); }); }

/**
 * Un étudiant, deux adresses : prenom.nom@etu.unice.fr et prenom.nom@etu.univ-cotedazur.fr sont le même compte
 * (CONFIG.LINKED_DOMAINS). Sert seulement à comparer deux adresses : on garde celle que l'étudiant a donnée.
 */
function accountKey_(email) {
  var e = String(email || '').trim().toLowerCase();
  var at = e.lastIndexOf('@');
  if (at < 0) return e;
  var domain = e.slice(at + 1);
  for (var i = 0; i < CONFIG.LINKED_DOMAINS.length; i++) {
    if (CONFIG.LINKED_DOMAINS[i].indexOf(domain) >= 0) return e.slice(0, at + 1) + CONFIG.LINKED_DOMAINS[i][0];
  }
  return e;
}

function sameAccount_(a, b) { return !!a && !!b && accountKey_(a) === accountKey_(b); }

function emailAllowed_(email, s) {
  var domain = email.split('@')[1];
  return s.allowedDomains.indexOf(domain) >= 0 || isAdmin_(email, s);
}

function cleanEmail_(v) {
  var e = String(v || '').trim().toLowerCase();
  return e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : '';
}

function newCode_() {
  var hex = Utilities.getUuid().replace(/-/g, '');
  var n = parseInt(hex.slice(0, 12), 16) % 1000000;
  return ('000000' + n).slice(-6);
}

function codeHash_(email, code) { return sha256Hex_(secret_() + '|' + email + '|' + code); }

function signToken_(email, exp) {
  var payload = b64url_(JSON.stringify({ e: email, x: exp, v: 1 }));
  return payload + '.' + hmacB64_(payload, secret_());
}

function readToken_(token) {
  var parts = String(token || '').split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  if (!safeEq_(parts[1], hmacB64_(parts[0], secret_()))) return null;
  var d;
  try { d = JSON.parse(unb64url_(parts[0])); } catch (e) { return null; }
  if (!d || !d.e || !d.x || d.x < Math.floor(Date.now() / 1000)) return null;
  return String(d.e);
}

function secret_() {
  var p = PropertiesService.getScriptProperties();
  var s = p.getProperty('TOKEN_SECRET');
  if (!s) {
    s = Utilities.getUuid() + Utilities.getUuid();
    p.setProperty('TOKEN_SECRET', s);
  }
  return s;
}

// =============================================================== RÉSERVATIONS
function apiReservationCreate_(p, opts) {
  var s = getSettings_();
  var asAdmin = !!(opts && opts.asAdmin);
  var email = asAdmin ? cleanEmail_(p.email) : requireUser_(p);
  if (!email) throw new ApiError('email', "Adresse mail de l'étudiant invalide.");

  var ids = uniqueIds_(p.items);
  if (!ids.length) throw new ApiError('panier', 'Ton panier est vide.');
  var period = period_(p.start, p.end, p.pickup, s, { ignoreClosure: asAdmin }); // un admin peut prêter pendant une fermeture
  if (period.tooLate) {
    throw new ApiError('trop_tard', 'Le retrait pour ces dates aurait dû avoir lieu le ' + frDate_(period.pickup).toLowerCase() +
      '. Choisis d’autres dates ou demande un retrait sur rendez-vous.');
  }
  var byId = indexById_(getItems_());
  var chosen = ids.map(function (id) {
    var it = byId[id];
    if (!it || it.outOfService) throw new ApiError('article', 'Cet article n’est plus disponible à la location : ' + id + '.');
    return it;
  });

  var name = safeText_(p.name, 80);
  if (name.length < 2) throw new ApiError('nom', 'Indique ton prénom et ton nom.');
  var phone = safeText_(p.phone, 20);
  if (period.mode === 'rdv' && !asAdmin && !validPhone_(phone)) {
    throw new ApiError('telephone', 'Indique ton numéro WhatsApp : on t’écrit pour fixer le rendez-vous.');
  }
  var hasSkis = chosen.some(function (it) { return it.category === 'skis'; });
  var height = num_(p.height);
  var weight = num_(p.weight);
  var level = String(p.level || '');
  if (hasSkis) {
    if (!(height >= 100 && height <= 230)) throw new ApiError('taille', 'Indique ta taille en centimètres (entre 100 et 230).');
    if (!(weight >= 25 && weight <= 160)) throw new ApiError('poids', 'Indique ton poids en kilos (entre 25 et 160).');
    if (CONFIG.LEVELS.indexOf(level) < 0) throw new ApiError('niveau', 'Choisis ton niveau.');
  }
  var wantsOnline = p.payment === 'helloasso';
  var notes = [period.mode === 'rdv' ? 'Retrait sur rendez-vous' : '', String(p.remarks || '').trim()].filter(String).join(' · ');

  var numero;
  var total = 0;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var data = readReservations_();
    if (!asAdmin) {
      var active = {};
      data.lines.forEach(function (l) { if (sameAccount_(l.email, email) && isActive_(l)) active[l.numero] = true; });
      if (Object.keys(active).length >= CONFIG.LIMITS.MAX_ACTIVE_RESERVATIONS_PER_EMAIL) {
        throw new ApiError('limite', 'Tu as déjà ' + CONFIG.LIMITS.MAX_ACTIVE_RESERVATIONS_PER_EMAIL +
          ' réservations en cours. Écris au BDS si tu as besoin de plus.');
      }
    }
    var busy = busyItems_(period, data.lines, null);
    var taken = chosen.filter(function (it) { return busy[it.id]; });
    if (taken.length) {
      throw new ApiError('indisponible', 'Déjà réservé pour ces dates : ' +
        taken.map(function (it) { return it.label; }).join(', ') + '.', 409,
        { items: taken.map(function (it) { return it.id; }) });
    }
    numero = nextNumero_(data.lines);
    var now = new Date();
    var prices = chosen.map(function (it) { return priceFor_(it, period.days, s); });
    total = prices.reduce(function (a, b) { return a + b; }, 0);
    var t = data.table;
    var rows = chosen.map(function (it, i) {
      var rec = {
        'N° réservation': numero,
        'Créée le': now,
        'Nom': txt_(name),
        'Email': email,
        'Téléphone': txt_(phone),
        'Taille (cm)': hasSkis ? height : '',
        'Poids (kg)': hasSkis ? weight : '',
        'Niveau': hasSkis ? level : '',
        'Article (N°)': it.id,
        'Catégorie': it.categoryLabel,
        'Début': period.start,
        'Fin': period.end,
        'Jours': period.days,
        'Prix': prices[i],
        'Retrait': withTime_(period.pickup, period.mode === 'rdv' ? null : slotFor_(period.pickup, s, 'pickup'), 'from'),
        'Retour prévu': withTime_(period.due, slotFor_(period.due, s, 'return'), 'to'),
        'Paiement': wantsOnline ? CONFIG.PAYMENT.ONLINE : CONFIG.PAYMENT.ON_SITE,
        'Payé': total === 0 ? 'Oui' : 'Non',
        'Statut': CONFIG.STATUS.CONFIRMED,
        'Réglage DIN': '',
        'État au retour': '',
        'Remarques': txt_(safeText_(notes, 500))
      };
      return rowFromRecord_(t, rec);
    });
    var startRow = t.sheet.getLastRow() + 1;
    t.sheet.getRange(startRow, 1, rows.length, rows[0].length).setValues(rows);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }

  var resa = getReservation_(numero);
  try { sendConfirmationMail_(resa, s); } catch (err) { console.error('Mail de confirmation : ' + err); }
  var out = { reservation: publicReservation_(resa, s, false) };
  if (wantsOnline && total > 0) {
    if (haEnabled_()) {
      try {
        out.payment = haCreateCheckout_(resa);
      } catch (err) {
        console.error('HelloAsso : ' + err);
        out.paymentError = 'Le paiement en ligne ne répond pas pour l’instant : tu pourras payer au local.';
      }
    } else {
      out.paymentError = 'Le paiement en ligne n’est pas encore activé : tu paieras au local.';
    }
  }
  return out;
}

function apiReservationMine_(p) {
  var email = requireUser_(p);
  var s = getSettings_();
  var mine = groupLines_(readReservations_().lines.filter(function (l) { return sameAccount_(l.email, email); }));
  mine.sort(function (a, b) { return (b.pickup || 0) - (a.pickup || 0); });
  return { email: email, reservations: mine.map(function (r) { return publicReservation_(r, s, false); }) };
}

function apiReservationGet_(p) {
  var email = requireUser_(p);
  var s = getSettings_();
  var resa = ownReservation_(p.numero, email, s);
  return { reservation: publicReservation_(resa, s, false) };
}

/**
 * L'étudiant annule lui-même sa réservation, tant que le matériel n'est pas sorti (statut Confirmée).
 * Une réservation déjà payée en ligne s'annule par un admin, qui s'occupe du remboursement.
 * Mail de confirmation à l'étudiant et mail aux admins.
 */
function apiReservationCancel_(p) {
  var email = requireUser_(p);
  var s = getSettings_();
  var S = CONFIG.STATUS;
  var numero = String(p.numero || '').trim().toUpperCase();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var data = readReservations_();
    var lines = data.lines.filter(function (l) { return l.numero === numero; });
    var resa = lines.length ? groupLines_(lines)[0] : null;
    if (!resa || !sameAccount_(resa.email, email)) throw new ApiError('introuvable', 'Réservation introuvable.', 404);
    if (resa.status === S.CANCELLED) throw new ApiError('annulee', 'Cette réservation est déjà annulée.');
    if (resa.status !== S.CONFIRMED) {
      throw new ApiError('annulation_impossible', 'Le matériel est déjà sorti : rapporte-le au local ou écris au BDS.');
    }
    if (resa.paid && resa.total > 0) {
      throw new ApiError('deja_paye', 'Cette réservation est déjà payée : écris au BDS pour l’annuler et être remboursé.');
    }
    var c = colOf_(data.table, 'Statut');
    lines.forEach(function (l) {
      if (l.status === S.CONFIRMED) data.table.sheet.getRange(l.row, c + 1).setValue(S.CANCELLED);
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  var done = getReservation_(numero);
  try { sendCancelMails_(done, s); } catch (err) { console.error('Mails d’annulation : ' + err); }
  return { reservation: publicReservation_(done, s, false) };
}

/**
 * Bouton « Signaler un bug » : une ligne dans l'onglet Retours du Sheet (créé au premier retour).
 * Ouvert à tous, avec un plafond par jour et un champ piège pour les robots (website).
 */
function apiFeedback_(p) {
  if (p.website) return { sent: true }; // rempli seulement par un robot : on ne garde rien
  var message = safeText_(p.message, 2000);
  if (message.length < 3) throw new ApiError('message', 'Écris en quelques mots ce qui ne va pas.');
  var kind = matchList_(p.kind, ['Bug', 'Idée']) || 'Bug';
  var email = readToken_(p.token) || cleanEmail_(p.email) || '';
  var cache = CacheService.getScriptCache();
  var dayKey = 'rl:feedback:' + ymd_(new Date());
  var count = Number(cache.get(dayKey) || 0);
  if (count >= CONFIG.LIMITS.FEEDBACK_PER_DAY) {
    throw new ApiError('trop_de_demandes', 'Beaucoup de retours aujourd’hui : réessaie demain ou écris au BDS.', 429);
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    feedbackSheet_();
    var t = readTable_(CONFIG.SHEETS.FEEDBACK);
    var row = rowFromRecord_(t, {
      'Date': new Date(),
      'Type': kind,
      'Message': txt_(message),
      'Page': txt_(safeText_(p.page, 200)),
      'Adresse': txt_(email),
      'Appareil': txt_(safeText_(p.device, 200)),
      'Traité': ''
    });
    t.sheet.getRange(t.sheet.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  cache.put(dayKey, String(count + 1), 21600);
  return { sent: true };
}

/** Onglet Retours, créé avec ses titres s'il n'existe pas encore. */
function feedbackSheet_() {
  var book = ss_();
  var sh = book.getSheetByName(CONFIG.SHEETS.FEEDBACK);
  if (sh) return sh;
  sh = book.insertSheet(CONFIG.SHEETS.FEEDBACK);
  var h = CONFIG.FEEDBACK_HEADERS;
  sh.getRange(1, 1, 1, h.length).setValues([h]);
  return sh;
}

function apiPaymentCheck_(p) {
  var email = requireUser_(p);
  var resa = ownReservation_(p.numero, email, getSettings_());
  var paid = resa.paid;
  if (!paid && haEnabled_()) paid = haCheck_(resa.numero);
  return { numero: resa.numero, paid: paid };
}

/** Relance un paiement en ligne pour une réservation existante (paiement abandonné ou échoué). */
function apiPaymentStart_(p) {
  var email = requireUser_(p);
  var resa = ownReservation_(p.numero, email, getSettings_());
  if (resa.paid) throw new ApiError('deja_paye', 'Cette réservation est déjà payée.');
  if (resa.status === CONFIG.STATUS.CANCELLED) throw new ApiError('annulee', 'Cette réservation est annulée.');
  if (!(resa.total > 0)) throw new ApiError('gratuit', 'Il n’y a rien à payer pour cette réservation.');
  if (!haEnabled_()) throw new ApiError('paiement_off', 'Le paiement en ligne n’est pas activé : tu paieras au local.');
  var payment;
  try {
    payment = haCreateCheckout_(resa);
  } catch (err) {
    console.error('HelloAsso : ' + err);
    throw new ApiError('paiement', 'Le paiement en ligne ne répond pas pour l’instant. Réessaie plus tard ou paie au local.');
  }
  if (norm_(resa.payment) !== norm_(CONFIG.PAYMENT.ONLINE)) setResaField_(resa.numero, 'Paiement', CONFIG.PAYMENT.ONLINE);
  return { payment: payment };
}

function ownReservation_(numero, email, s) {
  var resa = getReservation_(String(numero || '').trim().toUpperCase());
  if (!resa || (!sameAccount_(resa.email, email) && !isAdmin_(email, s))) throw new ApiError('introuvable', 'Réservation introuvable.', 404);
  return resa;
}

function readReservations_() {
  var t = readTable_(CONFIG.SHEETS.RESERVATIONS);
  var lines = [];
  t.rows.forEach(function (r) {
    var l = rowToLine_(t, r);
    if (l.numero && l.itemId) lines.push(l);
  });
  return { table: t, lines: lines };
}

/**
 * Réservations en cours (ni annulées ni rendues), en version légère pour calculer les disponibilités du
 * catalogue et des devis. Gardées en cache : la création d'une réservation relit toujours le Sheet sous verrou.
 */
function bookedLines_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('booked:v1');
  if (hit) {
    return JSON.parse(hit).map(function (l) {
      return { numero: l.n, itemId: l.i, status: l.s, pickup: new Date(l.p), due: new Date(l.d) };
    });
  }
  var lines = readReservations_().lines.filter(function (l) { return isActive_(l) && l.pickup && l.due; });
  try {
    cache.put('booked:v1', JSON.stringify(lines.map(function (l) {
      return { n: l.numero, i: l.itemId, s: l.status, p: l.pickup.getTime(), d: l.due.getTime() };
    })), CONFIG.CACHE_SECONDS);
  } catch (err) {
    console.error('Cache des réservations : ' + err);
  }
  return lines;
}

function invalidateData_() {
  CacheService.getScriptCache().removeAll(['items:v1', 'booked:v1']);
}

function rowToLine_(t, r) {
  var g = function (h) { return cellOf_(t, r, h); };
  return {
    row: r.row,
    numero: String(g('N° réservation') || '').trim(),
    createdAt: g('Créée le'),
    name: String(g('Nom') || '').trim(),
    email: String(g('Email') || '').trim().toLowerCase(),
    phone: String(g('Téléphone') || '').trim(),
    height: num_(g('Taille (cm)')),
    weight: num_(g('Poids (kg)')),
    level: String(g('Niveau') || '').trim(),
    itemId: String(g('Article (N°)') || '').trim(),
    category: String(g('Catégorie') || '').trim(),
    start: cellDate_(g('Début')),
    end: cellDate_(g('Fin')),
    days: num_(g('Jours')),
    price: num_(g('Prix')) || 0,
    pickup: cellDate_(g('Retrait')),
    due: cellDate_(g('Retour prévu')),
    payment: String(g('Paiement') || '').trim(),
    paid: norm_(g('Payé')) === 'oui',
    status: String(g('Statut') || '').trim(),
    din: String(g('Réglage DIN') || '').trim(),
    returnState: String(g('État au retour') || '').trim(),
    notes: String(g('Remarques') || '').trim()
  };
}

function isActive_(l) {
  var st = norm_(l.status);
  return st !== norm_(CONFIG.STATUS.CANCELLED) && st !== norm_(CONFIG.STATUS.RETURNED);
}

/**
 * Articles bloqués pendant la période demandée. Une réservation bloque l'article du jour du retrait
 * au jour du retour (ce jour-là, il peut repartir). Un article marqué Loué ou Réservé à la main dans
 * son onglet est bloqué aussi, entre sa date de sortie et son retour prévu.
 */
function busyItems_(period, lines, excludeNumero) {
  var today = today_();
  var want = { from: period.pickup, to: period.due };
  var overlaps = function (w) { return !!w && want.from < w.to && w.from < want.to; };
  var busy = {};
  lines.forEach(function (l) {
    if (excludeNumero && l.numero === excludeNumero) return;
    if (!isActive_(l) || !l.pickup || !l.due) return;
    var overdue = norm_(l.status) === norm_(CONFIG.STATUS.OUT) && l.due < today;
    if (overlaps({ from: l.pickup, to: overdue ? FAR_ : l.due })) busy[l.itemId] = true;
  });
  getItems_().forEach(function (it) {
    if (overlaps(holdWindow_(it.hold, today))) busy[it.id] = true;
  });
  return busy;
}

var FAR_ = new Date(8640000000000000);
var PAST_ = new Date(-8640000000000000);

/** Période bloquée par un statut Loué ou Réservé saisi dans l'onglet de l'article. */
function holdWindow_(h, today) {
  if (!h) return null;
  var from = parseYmd_(h.from) || PAST_;
  var to = parseYmd_(h.to);
  if (h.kind === 'out') return { from: from, to: !to || to < today ? FAR_ : to }; // pas encore rendu : bloqué
  if (to && to < today) return null;                                              // réservation déjà passée
  return { from: from, to: to || FAR_ };
}

function nextNumero_(lines) {
  var max = 0;
  lines.forEach(function (l) {
    var m = /(\d+)/.exec(l.numero);
    if (m) max = Math.max(max, Number(m[1]));
  });
  return 'R' + ('0000' + (max + 1)).slice(-4);
}

function getReservation_(numero) {
  var lines = readReservations_().lines.filter(function (l) { return l.numero === numero; });
  return lines.length ? groupLines_(lines)[0] : null;
}

function groupLines_(lines) {
  var map = {};
  var order = [];
  lines.forEach(function (l) {
    var r = map[l.numero];
    if (!r) {
      r = map[l.numero] = {
        numero: l.numero, createdAt: l.createdAt, name: l.name, email: l.email, phone: l.phone,
        height: l.height, weight: l.weight, level: l.level, start: l.start, end: l.end, days: l.days,
        pickup: l.pickup, due: l.due, payment: l.payment, paid: true, notes: l.notes, items: [], total: 0
      };
      order.push(l.numero);
    }
    r.items.push(l);
    r.total += l.price;
    if (!l.paid) r.paid = false;
  });
  return order.map(function (n) {
    var r = map[n];
    r.status = globalStatus_(r.items);
    return r;
  });
}

function globalStatus_(items) {
  var S = CONFIG.STATUS;
  var st = items.map(function (i) { return i.status; });
  if (st.indexOf(S.OUT) >= 0) return S.OUT;
  if (st.indexOf(S.CONFIRMED) >= 0) return S.CONFIRMED;
  if (st.length && st.every(function (x) { return x === S.CANCELLED; })) return S.CANCELLED;
  if (st.indexOf(S.RETURNED) >= 0) return S.RETURNED;
  return st[0] || '';
}

function publicReservation_(r, s, withPrivate) {
  var byId = indexById_(getItems_());
  var o = {
    numero: r.numero,
    status: r.status,
    start: r.start ? ymd_(r.start) : null,
    end: r.end ? ymd_(r.end) : null,
    label: r.start && r.end ? frRange_(r.start, r.end) : '',
    days: r.days,
    pickup: r.pickup ? ymd_(r.pickup) : null,
    pickupLabel: r.pickup ? frDate_(r.pickup) : '',
    pickupSlot: r.pickup ? slotFor_(r.pickup, s, 'pickup') : null,
    pickupByAppointment: byAppointment_(r),
    due: r.due ? ymd_(r.due) : null,
    dueLabel: r.due ? frDate_(r.due) : '',
    dueSlot: r.due ? slotFor_(r.due, s, 'return') : null,
    payment: r.payment,
    paid: r.paid,
    total: r.total,
    name: r.name,
    height: r.height,
    weight: r.weight,
    level: r.level,
    items: r.items.map(function (l) {
      var it = byId[l.itemId];
      var o2 = { id: l.itemId, category: it ? it.category : '', categoryLabel: l.category, name: it ? it.name : l.itemId,
        label: it ? it.label : l.itemId, price: l.price, status: l.status, color: it ? it.color : '', sizeLabel: it ? it.sizeLabel : '' };
      if (withPrivate) { o2.din = l.din; o2.returnState = l.returnState; }
      return o2;
    })
  };
  if (withPrivate) {
    o.email = r.email;
    o.phone = r.phone;
    o.notes = r.notes;
    o.createdAt = r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt || '');
    o.late = r.status === CONFIG.STATUS.OUT && r.due && r.due < today_();
  }
  return o;
}

// =============================================================== ADMIN
function apiAdminDay_(p) {
  requireAdmin_(p);
  var s = getSettings_();
  var day = parseYmd_(p.date) || today_();
  var S = CONFIG.STATUS;
  var data = readReservations_();
  var resas = groupLines_(data.lines);
  var same = function (a, b) { return a && b && a.getTime() === b.getTime(); };

  var retraits = resas.filter(function (r) { return same(r.pickup, day) && (r.status === S.CONFIRMED || r.status === S.OUT); });
  var retours = resas.filter(function (r) { return same(r.due, day) && (r.status === S.OUT || r.status === S.RETURNED); });
  var late = resas.filter(function (r) { return r.status === S.OUT && r.due && r.due < day; });
  // à encaisser : tout ce qui n'est pas payé parmi les retraits, retours et sorties du jour (paiement en ligne abandonné compris)
  var toCash = resas.filter(function (r) {
    return r.status !== S.CANCELLED && !r.paid && r.total > 0 && (same(r.pickup, day) || same(r.due, day) || r.status === S.OUT);
  });

  var items = getItems_().filter(function (it) { return !it.outOfService; });
  var out = {};
  var reserved = {};
  var now = today_();
  data.lines.forEach(function (l) {
    if (l.status === S.OUT) out[l.itemId] = true;
    else if (l.status === S.CONFIRMED && same(l.pickup, day)) reserved[l.itemId] = true;
  });
  items.forEach(function (it) {
    var w = holdWindow_(it.hold, now);
    if (!w) return;
    if (it.hold.kind === 'out') out[it.id] = true;
    else if (w.from <= day && day < w.to) reserved[it.id] = true;
  });
  var stock = CONFIG.CATEGORIES.map(function (cat) {
    var list = items.filter(function (it) { return it.category === cat.key; });
    var o = list.filter(function (it) { return out[it.id]; }).length;
    var rv = list.filter(function (it) { return reserved[it.id] && !out[it.id]; }).length;
    return { category: cat.key, label: cat.label, total: list.length, out: o, reserved: rv, available: Math.max(0, list.length - o - rv) };
  });

  var pub = function (r) { return publicReservation_(r, s, true); };
  return {
    date: ymd_(day),
    label: frDate_(day),
    slot: slotFor_(day, s),
    retraits: retraits.map(pub),
    retours: retours.map(pub),
    late: late.map(pub),
    toCash: { count: toCash.length, total: toCash.reduce(function (a, r) { return a + r.total; }, 0) },
    stock: stock,
    sheetUrl: ss_().getUrl()
  };
}

function apiAdminList_(p) {
  requireAdmin_(p);
  var s = getSettings_();
  var from = parseYmd_(p.from);
  var to = parseYmd_(p.to);
  var q = norm_(p.q);
  var status = String(p.status || '');
  var resas = groupLines_(readReservations_().lines).filter(function (r) {
    if (status && r.status !== status) return false;
    if (from && (!r.pickup || r.pickup < from)) return false;
    if (to && (!r.pickup || r.pickup > to)) return false;
    if (q) {
      var hay = norm_([r.numero, r.name, r.email].concat(r.items.map(function (i) { return i.itemId; })).join(' '));
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  resas.sort(function (a, b) { return (b.pickup || 0) - (a.pickup || 0); });
  return { reservations: resas.slice(0, 300).map(function (r) { return publicReservation_(r, s, true); }) };
}

function apiAdminUpdate_(p) {
  requireAdmin_(p);
  var numero = String(p.numero || '').trim();
  if (!numero) throw new ApiError('numero', 'Numéro de réservation manquant.');
  var ch = p.changes || {};
  var set = {};
  if (ch.status !== undefined) {
    var st = matchList_(ch.status, [CONFIG.STATUS.CONFIRMED, CONFIG.STATUS.OUT, CONFIG.STATUS.RETURNED, CONFIG.STATUS.CANCELLED]);
    if (!st) throw new ApiError('statut', 'Statut inconnu.');
    set['Statut'] = st;
  }
  if (ch.paid !== undefined) set['Payé'] = ch.paid ? 'Oui' : 'Non';
  if (ch.payment !== undefined) {
    var pm = matchList_(ch.payment, [CONFIG.PAYMENT.ONLINE, CONFIG.PAYMENT.ON_SITE]);
    if (!pm) throw new ApiError('paiement', 'Moyen de paiement inconnu.');
    set['Paiement'] = pm;
  }
  if (ch.din !== undefined) set['Réglage DIN'] = safeText_(ch.din, 12);
  if (ch.returnState !== undefined) set['État au retour'] = safeText_(ch.returnState, 40);
  if (ch.notes !== undefined) set['Remarques'] = safeText_(ch.notes, 500);
  if (!Object.keys(set).length) throw new ApiError('modif', 'Rien à modifier.');
  var textCols = { 'Réglage DIN': 1, 'État au retour': 1, 'Remarques': 1 };
  var broken = norm_(set['État au retour']) === norm_('À réparer');

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var data = readReservations_();
    var t = data.table;
    var lines = data.lines.filter(function (l) { return l.numero === numero && (!p.item || l.itemId === p.item); });
    if (!lines.length) throw new ApiError('introuvable', 'Réservation introuvable.', 404);
    var touched = [];
    lines.forEach(function (l) {
      Object.keys(set).forEach(function (h) {
        var c = colOf_(t, h);
        if (c >= 0) t.sheet.getRange(l.row, c + 1).setValue(textCols[h] ? txt_(set[h]) : set[h]);
      });
      if ((set['Statut'] && set['Statut'] !== l.status) || broken) touched.push(l.itemId);
    });
    SpreadsheetApp.flush();
    if (touched.length) syncItemTabs_(getReservation_(numero), touched);
  } finally {
    lock.releaseLock();
  }
  return { reservation: publicReservation_(getReservation_(numero), getSettings_(), true) };
}

var RDV_NOTE_ = 'Retrait sur rendez-vous';

/**
 * Modification complète d'une réservation par un admin : étudiant, mesures, dates, retrait, matériel, prix,
 * paiement, remarques. Dates et matériel seulement tant que la réservation est Confirmée (une fois le matériel
 * sorti, les onglets d'articles le bloquent). Un article retiré perd sa ligne, un article ajouté en gagne une.
 * changes.notify : renvoie le récapitulatif à jour à l'étudiant.
 */
function apiAdminEdit_(p) {
  requireAdmin_(p);
  var s = getSettings_();
  var S = CONFIG.STATUS;
  var numero = String(p.numero || '').trim().toUpperCase();
  var ch = p.changes || {};
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var data = readReservations_();
    var t = data.table;
    var lines = data.lines.filter(function (l) { return l.numero === numero; });
    if (!lines.length) throw new ApiError('introuvable', 'Réservation introuvable.', 404);
    var resa = groupLines_(lines)[0];
    if (resa.status === S.CANCELLED || resa.status === S.RETURNED) {
      throw new ApiError('modif', 'Cette réservation est ' + resa.status.toLowerCase() + ' : elle ne se modifie plus.');
    }

    // étudiant et mesures
    var name = ch.name !== undefined ? safeText_(ch.name, 80) : resa.name;
    if (name.length < 2) throw new ApiError('nom', 'Indique le prénom et le nom.');
    var email = resa.email;
    if (ch.email !== undefined) {
      email = String(ch.email).trim() ? cleanEmail_(ch.email) : '';
      if (String(ch.email).trim() && !email) throw new ApiError('email', 'Adresse mail invalide.');
    }
    var phone = ch.phone !== undefined ? safeText_(ch.phone, 20) : resa.phone;
    var height = ch.height !== undefined ? num_(ch.height) : resa.height;
    var weight = ch.weight !== undefined ? num_(ch.weight) : resa.weight;
    if (height !== null && height !== '' && !(height >= 100 && height <= 230)) throw new ApiError('taille', 'Taille en centimètres, entre 100 et 230.');
    if (weight !== null && weight !== '' && !(weight >= 25 && weight <= 160)) throw new ApiError('poids', 'Poids en kilos, entre 25 et 160.');
    var level = ch.level !== undefined ? String(ch.level || '') : resa.level;
    if (level && CONFIG.LEVELS.indexOf(level) < 0) throw new ApiError('niveau', 'Niveau inconnu.');

    // dates, retrait et matériel
    var wasRdv = byAppointment_(resa);
    var mode = ch.pickup !== undefined ? (ch.pickup === 'rdv' ? 'rdv' : 'creneau') : (wasRdv ? 'rdv' : 'creneau');
    var start = ch.start || ymd_(resa.start);
    var end = ch.end || ymd_(resa.end);
    var wanted = Array.isArray(ch.items) ? ch.items : resa.items.map(function (l) { return { id: l.itemId, price: l.price }; });
    var wantedIds = uniqueIds_(wanted.map(function (w) { return w && w.id; }));
    if (!wantedIds.length) throw new ApiError('panier', 'Il faut au moins un article. Pour tout retirer, annule la réservation.');
    var priceOf = {};
    wanted.forEach(function (w) { if (w && w.id) priceOf[String(w.id).trim().toUpperCase()] = w.price; });
    var keptIds = lines.map(function (l) { return l.itemId; });
    var datesChanged = start !== ymd_(resa.start) || end !== ymd_(resa.end) || mode !== (wasRdv ? 'rdv' : 'creneau');
    var itemsChanged = wantedIds.length !== keptIds.length || wantedIds.some(function (id) { return keptIds.indexOf(id) < 0; });
    if ((datesChanged || itemsChanged) && resa.status !== S.CONFIRMED) {
      throw new ApiError('modif', 'Le matériel est sorti : les dates et le matériel ne se changent plus. Marque-le rendu, puis fais une nouvelle réservation.');
    }
    var period = adminPeriod_(start, end, mode, s);
    var byId = indexById_(getItems_());
    wantedIds.forEach(function (id) {
      var it = byId[id];
      if (!it || (it.outOfService && keptIds.indexOf(id) < 0)) throw new ApiError('article', 'Article introuvable ou hors service : ' + id + '.');
    });
    if (datesChanged || itemsChanged) {
      var busy = busyItems_(period, data.lines, numero);
      var taken = wantedIds.filter(function (id) { return busy[id]; });
      if (taken.length) {
        throw new ApiError('indisponible', 'Déjà réservé sur ces dates : ' + taken.map(function (id) { return byId[id] ? byId[id].label : id; }).join(', ') + '.', 409, { items: taken });
      }
    }
    var priceFor = function (id) {
      var v = num_(priceOf[id]);
      return v !== null && v >= 0 ? Math.round(v * 100) / 100 : priceFor_(byId[id], period.days, s);
    };

    // remarques : le marqueur du rendez-vous suit le mode de retrait
    var remarks = ch.notes !== undefined ? String(ch.notes) : String(resa.notes || '');
    remarks = remarks.replace(new RegExp(RDV_NOTE_ + '\\s*(·\\s*)?', 'i'), '').trim();
    var notes = safeText_([mode === 'rdv' ? RDV_NOTE_ : '', remarks].filter(String).join(' · '), 500);
    var payment = ch.payment !== undefined ? matchList_(ch.payment, [CONFIG.PAYMENT.ONLINE, CONFIG.PAYMENT.ON_SITE]) || resa.payment : resa.payment;
    var paid = ch.paid !== undefined ? !!ch.paid : resa.paid;

    var common = {
      'Nom': txt_(name), 'Email': email, 'Téléphone': txt_(phone),
      'Taille (cm)': height === null ? '' : height, 'Poids (kg)': weight === null ? '' : weight, 'Niveau': level,
      'Début': period.start, 'Fin': period.end, 'Jours': period.days,
      'Retrait': withTime_(period.pickup, mode === 'rdv' ? null : slotFor_(period.pickup, s, 'pickup'), 'from'),
      'Retour prévu': withTime_(period.due, slotFor_(period.due, s, 'return'), 'to'),
      'Paiement': payment, 'Payé': paid ? 'Oui' : 'Non', 'Remarques': txt_(notes)
    };
    var write = function (row, rec) {
      Object.keys(rec).forEach(function (h) {
        var c = colOf_(t, h);
        if (c >= 0) t.sheet.getRange(row, c + 1).setValue(rec[h]);
      });
    };
    // articles gardés : mise à jour cellule par cellule (jamais une ligne entière)
    lines.forEach(function (l) {
      if (wantedIds.indexOf(l.itemId) < 0) return;
      var rec = Object.assign({}, common, { 'Prix': priceFor(l.itemId) });
      write(l.row, rec);
    });
    // articles ajoutés : nouvelles lignes à la fin
    var added = wantedIds.filter(function (id) { return keptIds.indexOf(id) < 0; });
    if (added.length) {
      var rows = added.map(function (id) {
        return rowFromRecord_(t, Object.assign({}, common, {
          'N° réservation': numero, 'Créée le': resa.createdAt || new Date(), 'Article (N°)': id, 'Catégorie': byId[id].categoryLabel,
          'Prix': priceFor(id), 'Statut': S.CONFIRMED, 'Réglage DIN': '', 'État au retour': ''
        }));
      });
      t.sheet.getRange(t.sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    }
    // articles retirés : lignes supprimées, du bas vers le haut
    lines.filter(function (l) { return wantedIds.indexOf(l.itemId) < 0; })
      .map(function (l) { return l.row; }).sort(function (a, b) { return b - a; })
      .forEach(function (row) { t.sheet.deleteRow(row); });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  var done = getReservation_(numero);
  var mailed = false;
  if (ch.notify && done.email) {
    try { sendUpdateMail_(done, s); mailed = true; } catch (err) { console.error('Mail de modification : ' + err); }
  }
  return { reservation: publicReservation_(done, s, true), mailed: mailed };
}

/** Période pour un admin : comme period_, sans refuser une date passée (réservation en cours, retard). */
function adminPeriod_(startStr, endStr, mode, s) {
  var start = parseYmd_(startStr);
  var end = parseYmd_(endStr);
  if (!start || !end) throw new ApiError('dates', 'Choisis une date de début et une date de fin.');
  if (end < start) throw new ApiError('dates', 'La date de fin doit être après la date de début.');
  var days = daysBetween_(start, end) + 1;
  if (days > 60) throw new ApiError('dates', 'Une location dure au maximum 60 jours.');
  var today = today_();
  var pickup = pickupFor_(start, s);
  if (mode === 'rdv' && pickup < today) pickup = addDays_(start, -1) < today ? today : addDays_(start, -1);
  if (pickup > start) pickup = start;
  return { start: start, end: end, days: days, mode: mode, tooLate: false, pickup: pickup, due: returnFor_(end, s), coef: coefFor_(days, s.pricing) };
}

function sendUpdateMail_(resa, s) {
  var inner = '<p style="margin:0">Salut ' + esc_(firstName_(resa.name)) + ', ta réservation <strong style="color:#111418">' + resa.numero +
    '</strong> a été mise à jour par le pôle montagne. Voici ce qui est prévu :</p>' + resaSummaryHtml_(resa, s) + appointmentHtml_(resa, s) +
    '<p style="margin:12px 0 0">' + (resa.paid ? 'Paiement reçu, merci !' : 'À payer au local, au moment du retrait : ' + resa.total + ' €.') + '</p>' +
    depositHtml_(s) + mailButton_('Voir mes réservations', CONFIG.SITE_URL + 'mes-reservations.html');
  sendMail_(resa.email, 'Réservation ' + resa.numero + ' mise à jour', mailLayout_('Réservation mise à jour', inner),
    'Ta réservation ' + resa.numero + ' a été mise à jour. Total : ' + resa.total + ' €.' + appointmentText_(resa, s) + depositText_(s));
}

/**
 * Garde les onglets d'articles à jour : « Loué » (avec le nom, le contact et les dates) quand le
 * matériel sort, « Disponible » quand il revient, « Hors service » s'il revient à réparer.
 */
function syncItemTabs_(resa, ids) {
  if (!resa) return;
  var S = CONFIG.STATUS;
  var byId = indexById_(getItems_());
  var tables = {};
  var today = today_();
  var contact = resa.email + (resa.phone ? ' · ' + resa.phone : '');
  resa.items.forEach(function (l) {
    if (ids.indexOf(l.itemId) < 0) return;
    var it = byId[l.itemId];
    var cat = it ? catByKey_(it.category) : null;
    if (!cat) return;
    var t = tables[cat.sheet] || (tables[cat.sheet] = readTable_(cat.sheet));
    var r = findRow_(t, 'N°', l.itemId);
    if (!r) return;
    var current = norm_(cellOf_(t, r, 'Statut'));
    var linked = norm_(cellOf_(t, r, 'Contact')).indexOf(resa.email) >= 0;
    var broken = l.status === S.RETURNED && norm_(l.returnState) === norm_('À réparer');
    var set;
    if (l.status === S.OUT) {
      set = { 'Statut': 'Loué', 'Loué à': txt_(resa.name), 'Contact': txt_(contact), 'Date de sortie': today, 'Retour prévu': resa.due || '' };
    } else if (linked) {
      set = { 'Statut': broken || current === 'hors service' ? 'Hors service' : 'Disponible', 'Loué à': '', 'Contact': '', 'Date de sortie': '', 'Retour prévu': '' };
    } else if (broken) {
      set = { 'Statut': 'Hors service' };
    } else {
      return;
    }
    Object.keys(set).forEach(function (h) {
      var c = colOf_(t, h);
      if (c >= 0) t.sheet.getRange(r.row, c + 1).setValue(set[h]);
    });
  });
  SpreadsheetApp.flush();
  CacheService.getScriptCache().remove('items:v1');
}

function apiAdminRemind_(p) {
  requireAdmin_(p);
  var s = getSettings_();
  var resa = getReservation_(String(p.numero || ''));
  if (!resa) throw new ApiError('introuvable', 'Réservation introuvable.', 404);
  if (p.kind === 'retrait') sendPickupReminder_(resa, s);
  else if (resa.status === CONFIG.STATUS.OUT && resa.due && resa.due < today_()) sendLateMail_(resa, s);
  else sendReturnReminder_(resa, s);
  return { sent: true };
}

function apiAdminCreate_(p) {
  requireAdmin_(p);
  return apiReservationCreate_(p, { asAdmin: true });
}

// =============================================================== BUDGET (espace admin)
/**
 * Trésorerie du pôle :
 *   disponible = budget de départ (lignes « Budget de départ » de Paramètres) + locations encaissées
 *                + ventes (onglet Ventes) − achats faits (onglet Dépenses) ;
 *   trésorerie nette = disponible − achats prévus.
 * Les locations pas encore payées sont à part (« à encaisser »). Les cautions ne sont jamais comptées.
 */
function apiAdminBudget_(p) {
  requireAdmin_(p);
  var s = getSettings_();
  var cancelled = norm_(CONFIG.STATUS.CANCELLED);
  var rentals = { cashed: 0, cashedCount: 0, toCash: 0, toCashCount: 0, toCashList: [] };
  groupLines_(readReservations_().lines).forEach(function (r) {
    var paid = 0;
    var due = 0;
    r.items.forEach(function (l) {
      if (norm_(l.status) === cancelled || !(l.price > 0)) return;
      if (l.paid) paid += l.price; else due += l.price;
    });
    if (paid > 0) { rentals.cashed += paid; rentals.cashedCount++; }
    if (due > 0) {
      rentals.toCash += due;
      rentals.toCashCount++;
      rentals.toCashList.push({ numero: r.numero, name: r.name, amount: money_(due), status: r.status,
        start: r.start ? ymd_(r.start) : null, label: r.start && r.end ? frRange_(r.start, r.end) : '' });
    }
  });
  rentals.cashed = money_(rentals.cashed);
  rentals.toCash = money_(rentals.toCash);
  rentals.toCashList.sort(function (a, b) { return String(a.start || '').localeCompare(String(b.start || '')); });

  var sources = (s.budget || []).map(function (b) { return { label: b.label, amount: money_(b.amount), note: b.note || '' }; });
  var start = money_(sources.reduce(function (a, b) { return a + b.amount; }, 0));
  var sales = readSales_();
  var purchases = readPurchases_();
  var PS = CONFIG.PURCHASE_STATUS;
  var sum = function (status) {
    return money_(purchases.filter(function (x) { return x.status === status; }).reduce(function (a, x) { return a + x.total; }, 0));
  };
  var spent = sum(PS.DONE);
  var planned = sum(PS.PLANNED);
  var available = money_(start + rentals.cashed + sales.total - spent);
  var net = money_(available - planned);
  return {
    sources: sources,
    start: start,
    rentals: rentals,
    sales: sales,
    purchases: purchases.map(publicPurchase_),
    spent: spent,
    planned: planned,
    available: available,
    net: net,
    forecast: money_(net + rentals.toCash),
    sheetUrl: ss_().getUrl()
  };
}

/** Onglet Ventes, rempli à la main (Date, Article, Prix, Paiement, Remarques). Absent : aucune vente. */
function readSales_() {
  var out = { total: 0, count: 0, list: [] };
  if (!ss_().getSheetByName(CONFIG.SHEETS.SALES)) return out;
  var t = readTable_(CONFIG.SHEETS.SALES);
  t.rows.forEach(function (r) {
    var price = num_(cellOf_(t, r, 'Prix'));
    var name = String(cellOf_(t, r, 'Article') || '').trim();
    if (price === null || (!name && !price)) return;
    var d = cellDate_(cellOf_(t, r, 'Date'));
    out.list.push({ date: d ? ymd_(d) : null, name: name, price: money_(price), payment: String(cellOf_(t, r, 'Paiement') || '').trim() });
    out.total += price;
  });
  out.total = money_(out.total);
  out.count = out.list.length;
  return out;
}

/** Achats de l'onglet Dépenses, dans l'ordre du Sheet. Absent : aucun achat. */
function readPurchases_() {
  if (!ss_().getSheetByName(CONFIG.SHEETS.PURCHASES)) return [];
  var t = readTable_(CONFIG.SHEETS.PURCHASES);
  var list = [];
  t.rows.forEach(function (r) {
    var x = rowToPurchase_(t, r);
    if (x.name || x.unitPrice) list.push(x);
  });
  return list;
}

function rowToPurchase_(t, r) {
  var g = function (h) { return cellOf_(t, r, h); };
  var unit = num_(g('Prix unitaire'));
  var qty = num_(g('Quantité'));
  qty = qty && qty > 0 ? qty : 1;
  var added = g('Ajouté le');
  return {
    row: r.row,
    // une ligne ajoutée à la main sans N° reste modifiable depuis le site : on la désigne par sa ligne (#7)
    id: String(g('N°') || '').trim() || '#' + r.row,
    name: String(g('Article') || '').trim(),
    status: purchaseStatus_(g('Statut')),
    unitPrice: unit === null ? 0 : money_(unit),
    qty: qty,
    total: money_((unit || 0) * qty),
    date: cellDate_(g("Date d'achat")),
    shop: String(g('Boutique') || '').trim(),
    url: String(g('Lien') || '').trim(),
    image: String(g('Image') || '').trim(),
    details: String(g('Détails') || '').trim(),
    addedBy: String(g('Ajouté par') || '').trim(),
    createdAt: added instanceof Date && !isNaN(added) ? added : null
  };
}

/** Statut saisi à la main ou par le site : vide ou inconnu = Prévu. */
function purchaseStatus_(v) {
  var k = norm_(v);
  var PS = CONFIG.PURCHASE_STATUS;
  if (/^(achete|fait|paye|regle)/.test(k)) return PS.DONE;
  if (/^(abandonne|annule)/.test(k)) return PS.DROPPED;
  return PS.PLANNED;
}

function publicPurchase_(x) {
  return {
    id: x.id,
    name: x.name,
    status: x.status,
    unitPrice: x.unitPrice,
    qty: x.qty,
    total: x.total,
    date: x.date ? ymd_(x.date) : null,
    dateLabel: x.date ? frDate_(x.date) : '',
    shop: x.shop || hostOf_(x.url),
    url: /^https?:\/\//i.test(x.url) ? x.url : '',
    image: photoUrl_(x.image),
    imageSource: x.image,
    details: x.details,
    addedBy: x.addedBy,
    createdAt: x.createdAt ? x.createdAt.toISOString() : null
  };
}

/**
 * Ajoute un achat (sans id) ou le modifie (id = N°, ou #ligne pour une ligne saisie à la main sans N°).
 * Seuls les champs présents dans changes sont écrits, cellule par cellule. Passer en « Acheté » sans date
 * d'achat met la date du jour. On ne supprime jamais de ligne : un achat qu'on ne fera pas passe en « Abandonné ».
 */
function apiAdminPurchase_(p) {
  var email = requireAdmin_(p);
  var PS = CONFIG.PURCHASE_STATUS;
  var ch = p.changes || {};
  var id = String(p.id || '').trim().toUpperCase();
  var creating = !id;
  var has = function (k) { return creating || Object.prototype.hasOwnProperty.call(ch, k); };
  var DATE_H = "Date d'achat";
  var rec = {};
  if (has('name')) {
    var name = safeText_(ch.name, 160);
    if (name.length < 2) throw new ApiError('article', 'Donne un nom à l’article.');
    rec['Article'] = txt_(name);
  }
  if (has('unitPrice')) {
    var price = num_(ch.unitPrice);
    if (price === null || price < 0 || price > 100000) throw new ApiError('prix', 'Indique le prix en euros (0 si c’est gratuit).');
    rec['Prix unitaire'] = money_(price);
  }
  if (has('qty')) {
    var qty = ch.qty === undefined || ch.qty === null || ch.qty === '' ? 1 : num_(ch.qty);
    if (qty === null || qty < 1 || qty > 999 || Math.round(qty) !== qty) throw new ApiError('quantite', 'La quantité est un nombre entier, 1 au moins.');
    rec['Quantité'] = qty;
  }
  var status = null;
  if (has('status')) {
    status = ch.status ? matchList_(ch.status, [PS.PLANNED, PS.DONE, PS.DROPPED]) : PS.PLANNED;
    if (!status) throw new ApiError('statut', 'Statut inconnu : ' + ch.status);
    rec['Statut'] = status;
  }
  if (has('date')) {
    var d = ch.date ? parseYmd_(ch.date) : null;
    if (ch.date && !d) throw new ApiError('date', 'Date d’achat illisible.');
    rec[DATE_H] = d || '';
  }
  [['shop', 'Boutique', 80], ['details', 'Détails', 600]].forEach(function (f) {
    if (has(f[0])) rec[f[1]] = txt_(safeText_(ch[f[0]], f[2]));
  });
  [['url', 'Lien', 'lien', 'Le lien de l’article'], ['image', 'Image', 'image', 'Le lien de l’image']].forEach(function (f) {
    if (!has(f[0])) return;
    var u = String(ch[f[0]] || '').trim();
    if (u && (!/^https?:\/\/\S+$/i.test(u) || u.length > 2000)) throw new ApiError(f[2], f[3] + ' doit commencer par https://');
    rec[f[1]] = txt_(u);
  });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = purchasesSheet_();
    var t = readTable_(CONFIG.SHEETS.PURCHASES);
    var target;
    if (creating) {
      rec['N°'] = nextPurchaseId_(t);
      rec['Ajouté le'] = new Date();
      rec['Ajouté par'] = txt_(email);
      if (status === PS.DONE && !rec[DATE_H]) rec[DATE_H] = today_();
      var row = rowFromRecord_(t, rec);
      target = sh.getLastRow() + 1;
      sh.getRange(target, 1, 1, row.length).setValues([row]);
    } else {
      var r = findRow_(t, 'N°', id);
      var m = /^#(\d+)$/.exec(id);
      if (!r && m) r = t.rows.filter(function (x) { return x.row === Number(m[1]) && !String(cellOf_(t, x, 'N°') || '').trim(); })[0];
      if (!r) throw new ApiError('introuvable', 'Achat introuvable : ' + id + '. Recharge la page.', 404);
      var cur = rowToPurchase_(t, r);
      if (m) rec['N°'] = nextPurchaseId_(t);
      var keptDate = has('date') ? rec[DATE_H] : cur.date;
      if (status === PS.DONE && !keptDate) rec[DATE_H] = today_();
      Object.keys(rec).forEach(function (h) {
        var c = colOf_(t, h);
        if (c >= 0) sh.getRange(r.row, c + 1).setValue(rec[h]);
      });
      target = r.row;
    }
    SpreadsheetApp.flush();
    var t2 = readTable_(CONFIG.SHEETS.PURCHASES);
    var after = t2.rows.filter(function (x) { return x.row === target; })[0];
    return { purchase: publicPurchase_(rowToPurchase_(t2, after)) };
  } finally {
    lock.releaseLock();
  }
}

function nextPurchaseId_(t) {
  var max = 0;
  t.rows.forEach(function (r) {
    var m = /^A(\d+)$/i.exec(String(cellOf_(t, r, 'N°') || '').trim());
    if (m) max = Math.max(max, Number(m[1]));
  });
  return 'A' + ('00' + (max + 1)).slice(-3);
}

/** Onglet Dépenses, créé avec ses titres, la liste des statuts et le format des prix s'il n'existe pas encore. */
function purchasesSheet_() {
  var book = ss_();
  var h = CONFIG.PURCHASE_HEADERS;
  var sh = book.getSheetByName(CONFIG.SHEETS.PURCHASES);
  if (sh) {
    if (!sh.getLastRow()) sh.getRange(1, 1, 1, h.length).setValues([h]); // onglet créé à la main mais vide
    return sh;
  }
  sh = book.insertSheet(CONFIG.SHEETS.PURCHASES);
  sh.getRange(1, 1, 1, h.length).setValues([h]);
  try { // mise en forme seulement : une erreur ici ne doit pas bloquer l'achat
    var col = function (name) { return h.indexOf(name) + 1; };
    var PS = CONFIG.PURCHASE_STATUS;
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, h.length).setFontWeight('bold');
    sh.getRange(2, col('Statut'), 500, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList([PS.PLANNED, PS.DONE, PS.DROPPED], true).setAllowInvalid(false).build());
    sh.getRange(2, col('Prix unitaire'), 500, 1).setNumberFormat('#,##0.00 [$€]');
    sh.getRange(2, col("Date d'achat"), 500, 1).setNumberFormat('dd/mm/yyyy');
    sh.getRange(2, col('Ajouté le'), 500, 1).setNumberFormat('dd/mm/yyyy hh:mm');
  } catch (err) {
    console.error('Mise en forme de l’onglet Dépenses : ' + err);
  }
  return sh;
}

/**
 * Infos d'une page produit pour pré-remplir un achat : nom, image, prix, boutique, description.
 * Lues dans les données structurées de la page (JSON-LD schema.org Product), puis dans les balises Open Graph.
 * Beaucoup de boutiques bloquent les robots : l'erreur le dit, et l'admin remplit à la main.
 */
function apiAdminLinkInfo_(p) {
  requireAdmin_(p);
  var url = String(p.url || '').trim();
  if (!/^https?:\/\/[^\s\/]+\.[^\s\/]+(\/\S*)?$/i.test(url) || url.length > 2000) {
    throw new ApiError('lien', 'Colle le lien complet de la page, qui commence par https://');
  }
  var opts = {
    muteHttpExceptions: true, followRedirects: true,
    headers: {
      'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.6',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
    }
  };
  var res;
  try {
    res = UrlFetchApp.fetch(url, opts);
  } catch (err) {
    try { // certains en-têtes peuvent être refusés par Google : second essai sans eux
      res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
    } catch (err2) {
      throw new ApiError('lien_injoignable', 'Le site ne répond pas : remplis les infos à la main.', 502);
    }
  }
  var code = res.getResponseCode();
  if (code >= 400) throw new ApiError('lien_bloque', 'Le site refuse la lecture automatique (erreur ' + code + ') : remplis les infos à la main.', 502);
  var info = pageInfo_(String(res.getContentText() || '').slice(0, 3000000), url);
  if (!info.name && !info.image && info.price === null) {
    throw new ApiError('lien_vide', 'Rien trouvé sur cette page (site protégé ou page dessinée en JavaScript) : remplis les infos à la main.', 422);
  }
  return info;
}

function pageInfo_(html, url) {
  var meta = {};
  (html.match(/<meta\b[^>]*>/gi) || []).forEach(function (tag) {
    var a = tagAttrs_(tag);
    var key = String(a.property || a.name || a.itemprop || '').toLowerCase();
    if (key && a.content !== undefined && !Object.prototype.hasOwnProperty.call(meta, key)) meta[key] = decodeHtml_(a.content).trim();
  });
  var product = jsonLdProduct_(html);
  var offer = product ? productOffer_(product) : null;
  var titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  var shop = cleanText_(meta['og:site_name']) || hostOf_(url);
  var name = cleanText_(product && product.name) || meta['og:title'] || meta['twitter:title'] || (titleTag ? cleanText_(titleTag[1]) : '');
  var image = productImage_(product) || meta['og:image:secure_url'] || meta['og:image'] || meta['og:image:url'] ||
    meta['twitter:image'] || meta['twitter:image:src'] || linkHref_(html, 'image_src');
  var rawPrice = offer ? offer.price : (meta['product:price:amount'] || meta['og:price:amount'] || meta['price'] || itempropPrice_(html));
  var price = priceNum_(rawPrice);
  var currency = (offer && offer.currency) || meta['product:price:currency'] || meta['og:price:currency'] || meta['pricecurrency'] || '';
  var desc = cleanText_(product && product.description) || meta['og:description'] || meta['description'] || '';
  image = resolveUrl_(decodeHtml_(image), url);
  return {
    url: url,
    name: safeText_(stripSiteSuffix_(safeText_(name), shop, url), 160),
    image: /^https?:\/\//i.test(image) ? image : '',
    price: price !== null && price >= 0 ? money_(price) : null,
    currency: String(currency || '').trim().toUpperCase().slice(0, 3),
    shop: safeText_(shop, 80),
    description: shorten_(cleanText_(desc), 400)
  };
}

/** Texte coupé sur un mot, avec « … », s'il dépasse max caractères. */
function shorten_(s, max) {
  s = safeText_(s);
  if (s.length <= max) return s;
  var cut = s.slice(0, max - 1);
  var sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.–-]+$/, '') + '…';
}

/** Attributs d'une balise HTML (noms en minuscules, première valeur gardée). */
function tagAttrs_(tag) {
  var a = {};
  var re = /([^\s=<>\/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  var m;
  while ((m = re.exec(tag))) {
    var k = m[1].toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(a, k)) a[k] = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
  }
  return a;
}

/**
 * Objet schema.org Product (ou ProductGroup) des blocs JSON-LD de la page : le premier qui a un prix, sinon le premier
 * qui a une photo. Un « produit » sans l'un ni l'autre est ignoré : certaines boutiques en mettent un à leur propre nom
 * sur toutes les pages, seulement pour afficher leurs étoiles d'avis dans Google.
 */
function jsonLdProduct_(html) {
  var re = /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  var m;
  var all = [];
  while ((m = re.exec(html))) {
    try {
      findProducts_(JSON.parse(m[1].trim().replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '')), 0, all);
    } catch (err) {
      continue;
    }
  }
  return all.filter(function (x) { return productOffer_(x); })[0] || all.filter(function (x) { return productImage_(x); })[0] || null;
}

function findProducts_(node, depth, out) {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) {
    node.forEach(function (x) { findProducts_(x, depth + 1, out); });
    return;
  }
  var types = [].concat(node['@type'] || []).map(function (t) { return String(t).replace(/^.*[\/#]/, ''); });
  if (types.some(function (t) { return /^(Product|ProductGroup|IndividualProduct|ProductModel)$/i.test(t); })) {
    out.push(node);
    return;
  }
  for (var k in node) {
    if (Object.prototype.hasOwnProperty.call(node, k) && node[k] && typeof node[k] === 'object') findProducts_(node[k], depth + 1, out);
  }
}

/** Prix d'un Product : première offre avec un prix (ou un prix plancher), variantes comprises. */
function productOffer_(prod) {
  var offers = [].concat(prod.offers || []);
  if (!offers.length && prod.hasVariant) {
    [].concat(prod.hasVariant).forEach(function (v) { if (v && v.offers) offers = offers.concat(v.offers); });
  }
  for (var i = 0; i < offers.length; i++) {
    var o = offers[i] || {};
    var spec = [].concat(o.priceSpecification || [])[0] || {};
    var price = o.price !== undefined && o.price !== '' ? o.price : o.lowPrice !== undefined ? o.lowPrice : spec.price;
    if (price !== undefined && price !== null && price !== '') return { price: price, currency: o.priceCurrency || spec.priceCurrency || '' };
  }
  return null;
}

/** Photo d'un Product, ou de sa première variante qui en a une (les ProductGroup la mettent souvent là). */
function productImage_(prod) {
  if (!prod) return '';
  var own = ldImage_(prod.image);
  if (own) return own;
  var variants = [].concat(prod.hasVariant || []);
  for (var i = 0; i < variants.length; i++) {
    var v = variants[i] && ldImage_(variants[i].image);
    if (v) return v;
  }
  return '';
}

function ldImage_(img) {
  if (!img) return '';
  if (typeof img === 'string') return img;
  if (Array.isArray(img)) return ldImage_(img[0]);
  return String(img.url || img.contentUrl || '');
}

function linkHref_(html, rel) {
  var tags = html.match(/<link\b[^>]*>/gi) || [];
  for (var i = 0; i < tags.length; i++) {
    var a = tagAttrs_(tags[i]);
    if (String(a.rel || '').toLowerCase() === rel && a.href) return a.href;
  }
  return '';
}

function itempropPrice_(html) {
  var m = /<[^>]*\bitemprop\s*=\s*["']price["'][^>]*>/i.exec(html);
  return m ? tagAttrs_(m[0]).content || '' : '';
}

/** « 1 299,99 », « 1.299,99 », « 129.99 », « 129,99 € » : le dernier séparateur suivi d'un ou deux chiffres est la virgule. */
function priceNum_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var s = String(v === null || v === undefined ? '' : v).replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;
  var dec = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  s = dec >= 0 && s.length - dec - 1 <= 2 ? s.slice(0, dec).replace(/[.,]/g, '') + '.' + s.slice(dec + 1) : s.replace(/[.,]/g, '');
  var n = parseFloat(s);
  return isNaN(n) ? null : n;
}

/** « Skis Rossignol 80 | Decathlon » → « Skis Rossignol 80 » quand la fin est le nom du site. */
function stripSiteSuffix_(name, shop, url) {
  var host = hostOf_(url).split('.')[0];
  var m = /^(.{3,})\s+[|–—:-]\s+([^|–—]{2,60})$/.exec(name); // dernier séparateur entouré d'espaces
  if (!m) return name;
  var tail = norm_(m[2]).replace(/\s+/g, '');
  var site = norm_(shop).replace(/\s+/g, '');
  return (site && tail.indexOf(site) >= 0) || (host && tail.indexOf(host) >= 0) ? m[1].trim() : name;
}

function resolveUrl_(u, base) {
  u = String(u || '').trim();
  if (!u || /^data:/i.test(u)) return '';
  if (/^https?:\/\//i.test(u)) return u;
  var m = /^(https?:)\/\/([^\/?#]+)([^?#]*)/i.exec(base);
  if (!m) return '';
  if (u.indexOf('//') === 0) return m[1] + u;
  if (u.charAt(0) === '/') return m[1] + '//' + m[2] + u;
  return m[1] + '//' + m[2] + m[3].replace(/[^\/]*$/, '') + u;
}

function hostOf_(url) {
  var m = /^https?:\/\/(?:www\d?\.)?([^\/?#:]+)/i.exec(String(url || '').trim());
  return m ? m[1].toLowerCase() : '';
}

/** Texte lisible : balises retirées, entités HTML décodées. Tout ce qui n'est pas une chaîne donne ''. */
function cleanText_(v) {
  if (typeof v !== 'string') return '';
  return safeText_(decodeHtml_(v.replace(/<[^>]*>/g, ' ')));
}

var HTML_ENTITIES_ = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', agrave: 'à',
  acirc: 'â', ccedil: 'ç', icirc: 'î', iuml: 'ï', ocirc: 'ô', ouml: 'ö', ugrave: 'ù', ucirc: 'û', uuml: 'ü', Eacute: 'É',
  Egrave: 'È', Agrave: 'À', Ccedil: 'Ç', euro: '€', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', laquo: '«', raquo: '»',
  hellip: '…', ndash: '–', mdash: '—', deg: '°', times: '×', reg: '®', trade: '™', copy: '©'
};

function decodeHtml_(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, function (all, e) {
    if (e.charAt(0) === '#') {
      var n = e.charAt(1).toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
    }
    return Object.prototype.hasOwnProperty.call(HTML_ENTITIES_, e) ? HTML_ENTITIES_[e] : all;
  });
}

/** Montant arrondi au centime. */
function money_(n) { return Math.round((Number(n) || 0) * 100) / 100; }

/** « Budget de départ · matériel ski (€) » → « Matériel ski ». */
function budgetLabel_(raw) {
  var s = String(raw || '').replace(/^\s*budget de d[ée]part\s*/i, '').replace(/\([^)]*\)/g, '').replace(/^[\s·:–—-]+/, '').trim();
  return cap_(s) || 'Budget de départ';
}

// =============================================================== MAILS
function sendMail_(to, subject, html, text) {
  var opts = { to: to, subject: subject, htmlBody: html, body: text, name: CONFIG.MAIL_SENDER_NAME };
  if (CONFIG.CONTACT_EMAIL) opts.replyTo = CONFIG.CONTACT_EMAIL;
  MailApp.sendEmail(opts);
}

function mailLayout_(title, inner) {
  var logo = /example\./.test(CONFIG.SITE_URL) ? '' :
    '<img src="' + CONFIG.SITE_URL + 'assets/logo-bds.png" width="44" height="48" alt="BDS" style="display:block;border:0">';
  return '<div style="background:#F4F6F8;padding:32px 16px;font-family:Helvetica,Arial,sans-serif;color:#111418">' +
    '<div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E7EAEE;border-radius:20px;overflow:hidden">' +
    '<div style="height:6px;background:#B4D335"></div>' +
    '<div style="padding:28px 28px 4px">' + logo +
    '<p style="margin:16px 0 0;font-size:13px;color:#626B76">Pôle montagne · BDS Polytech Nice</p>' +
    '<h1 style="margin:6px 0 0;font-size:22px;line-height:1.25;color:#111418">' + esc_(title) + '</h1></div>' +
    '<div style="padding:12px 28px 28px;font-size:15px;line-height:1.55;color:#4A525C">' + inner + '</div></div>' +
    '<p style="max-width:560px;margin:16px auto 0;font-size:12px;line-height:1.5;color:#626B76;text-align:center">' +
    'Retrait et retour du matériel au local du BDS.</p></div>';
}

function mailButton_(label, url) {
  return '<p style="margin:24px 0 0"><a href="' + url + '" style="display:inline-block;padding:12px 20px;border-radius:999px;' +
    'background:#111418;color:#FFFFFF;text-decoration:none;font-weight:600">' + esc_(label) + '</a></p>';
}

function sendCodeMail_(email, code, minutes) {
  var inner = '<p style="margin:0">Voici ton code pour te connecter au site de location :</p>' +
    '<p style="margin:18px 0;padding:18px;border-radius:16px;background:#F4F6F8;text-align:center;font-size:32px;' +
    'font-weight:700;letter-spacing:10px;color:#111418">' + code + '</p>' +
    '<p style="margin:0">Il est valable ' + minutes + ' minutes. Si tu n’as rien demandé, tu peux ignorer ce mail.</p>';
  sendMail_(email, 'Ton code BDS Montagne : ' + code, mailLayout_('Ton code de connexion', inner),
    'Ton code de connexion au site de location du BDS : ' + code + ' (valable ' + minutes + ' minutes).');
}

function resaSummaryHtml_(resa, s) {
  var rows = resa.items.map(function (l) {
    return '<tr><td style="padding:8px 0;border-bottom:1px solid #E7EAEE;color:#111418">' + esc_(itemLine_(l)) + '</td>' +
      '<td style="padding:8px 0;border-bottom:1px solid #E7EAEE;text-align:right;color:#111418;white-space:nowrap">' +
      (l.price ? l.price + ' €' : 'Offert') + '</td></tr>';
  }).join('');
  var pick = resa.pickup ? (byAppointment_(resa) ? 'Sur rendez-vous' :
    frDate_(resa.pickup) + ', ' + hourLabel_(slotFor_(resa.pickup, s, 'pickup'))) : '';
  var back = resa.due ? frDate_(resa.due) + ', ' + hourLabel_(slotFor_(resa.due, s, 'return')) : '';
  return '<table role="presentation" style="width:100%;border-collapse:collapse;margin:16px 0 0;font-size:15px">' + rows +
    '<tr><td style="padding:12px 0 0;font-weight:700;color:#111418">Total</td>' +
    '<td style="padding:12px 0 0;text-align:right;font-weight:700;color:#111418">' + resa.total + ' €</td></tr></table>' +
    '<p style="margin:18px 0 0"><strong style="color:#111418">Dates :</strong> ' + esc_(frRange_(resa.start, resa.end)) +
    ' (' + resa.days + ' jour' + (resa.days > 1 ? 's' : '') + ')<br>' +
    '<strong style="color:#111418">Retrait au local :</strong> ' + esc_(pick) + '<br>' +
    '<strong style="color:#111418">Retour au local :</strong> ' + esc_(back) + '</p>';
}

function itemLine_(l) {
  var it = indexById_(getItems_())[l.itemId];
  return it ? it.label : l.itemId;
}

/** Encadré de la caution dans les mails (rien si la caution vaut 0). */
function depositHtml_(s) {
  if (!(s.deposit > 0)) return '';
  return '<p style="margin:16px 0 0;padding:12px 14px;border-radius:12px;background:#F4F6F8;color:#4A525C">' +
    '<strong style="color:#111418">Caution : ' + s.deposit + ' €</strong> à laisser au retrait du matériel, en espèces, par chèque ' +
    'ou avec HelloAsso. Elle t’est rendue au retour du matériel. S’il revient visiblement plus abîmé qu’au retrait, ' +
    'une partie peut en être retenue.</p>';
}

function depositText_(s) {
  return s.deposit > 0 ? ' Caution de ' + s.deposit + ' € à laisser au retrait (espèces, chèque ou HelloAsso), rendue au retour ' +
    'sauf si le matériel revient visiblement plus abîmé.' : '';
}

function byAppointment_(resa) { return /rendez-vous/i.test(resa.notes || ''); }

/** Retrait sur rendez-vous : on écrit sur WhatsApp, et le lien de la communauté du BDS s'il est réglé. */
function appointmentHtml_(resa, s) {
  if (!byAppointment_(resa)) return '';
  var join = s.community ? ' Pas encore dans la communauté WhatsApp du BDS ? <a href="' + esc_(s.community) +
    '" style="color:#111418;font-weight:600">Rejoins-la ici</a>.' : '';
  return '<p style="margin:16px 0 0;padding:12px 14px;border-radius:12px;background:#F4F6F8;color:#4A525C">' +
    '<strong style="color:#111418">Retrait sur rendez-vous :</strong> un membre du pôle t’écrit sur WhatsApp' +
    (resa.phone ? ' au ' + esc_(resa.phone) : '') + ' pour fixer le moment.' + join + '</p>';
}

function appointmentText_(resa, s) {
  if (!byAppointment_(resa)) return '';
  return ' Retrait sur rendez-vous : on t’écrit sur WhatsApp pour fixer le moment.' +
    (s.community ? ' Communauté WhatsApp du BDS : ' + s.community : '');
}

/** Numéro joignable sur WhatsApp : au moins 9 chiffres, espaces, points, tirets et + acceptés. */
function validPhone_(v) {
  var t = String(v || '').trim();
  if (!/^\+?[\d\s.\-()]+$/.test(t)) return false;
  var digits = t.replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 15;
}

function sendConfirmationMail_(resa, s) {
  var pay = resa.paid ? 'Paiement reçu, merci !' :
    (norm_(resa.payment) === norm_(CONFIG.PAYMENT.ONLINE) ? 'Paiement en ligne avec HelloAsso. Si ça n’a pas marché, tu pourras payer au local.' :
      'À payer au local, au moment du retrait : ' + resa.total + ' €.');
  var fix = resa.height ? '<p style="margin:12px 0 0">On réglera tes fixations sur place : ' + resa.height + ' cm, ' + resa.weight +
    ' kg, niveau ' + esc_(String(resa.level).toLowerCase()) + '.</p>' : '';
  var inner = '<p style="margin:0">Salut ' + esc_(firstName_(resa.name)) + ', ta réservation <strong style="color:#111418">' + resa.numero +
    '</strong> est confirmée.</p>' + resaSummaryHtml_(resa, s) + appointmentHtml_(resa, s) + '<p style="margin:12px 0 0">' + esc_(pay) + '</p>' +
    depositHtml_(s) + fix +
    '<p style="margin:12px 0 0">Tu peux l’annuler toi-même dans « Mes réservations » tant que le matériel n’est pas sorti. ' +
    'Pour la modifier, réponds à ce mail ou passe au local.</p>' +
    mailButton_('Voir mes réservations', CONFIG.SITE_URL + 'mes-reservations.html');
  sendMail_(resa.email, 'Réservation ' + resa.numero + ' confirmée', mailLayout_('C’est réservé !', inner),
    'Ta réservation ' + resa.numero + ' est confirmée. Total : ' + resa.total + ' €.' + appointmentText_(resa, s) + depositText_(s));
}

/** Annulation par l'étudiant : confirmation pour lui, alerte pour les admins (ou l'adresse de contact). */
function sendCancelMails_(resa, s) {
  var inner = '<p style="margin:0">Salut ' + esc_(firstName_(resa.name)) + ', ta réservation <strong style="color:#111418">' + resa.numero +
    '</strong> est bien annulée. Le matériel est libéré pour d’autres étudiants.</p>' + resaSummaryHtml_(resa, s) +
    mailButton_('Réserver d’autres dates', CONFIG.SITE_URL);
  sendMail_(resa.email, 'Réservation ' + resa.numero + ' annulée', mailLayout_('Réservation annulée', inner),
    'Ta réservation ' + resa.numero + ' est bien annulée. Le matériel est libéré.');

  var to = s.admins.length ? s.admins.join(',') : CONFIG.CONTACT_EMAIL;
  if (!to) return;
  var who = esc_(resa.name) + ' (' + esc_(resa.email) + (resa.phone ? ', ' + esc_(resa.phone) : '') + ')';
  var adminInner = '<p style="margin:0"><strong style="color:#111418">' + who + '</strong> vient d’annuler la réservation <strong style="color:#111418">' +
    resa.numero + '</strong> depuis le site. Rien à préparer pour ce retrait.</p>' + resaSummaryHtml_(resa, s) +
    mailButton_('Ouvrir l’espace admin', CONFIG.SITE_URL + 'admin.html');
  sendMail_(to, 'Annulation de ' + resa.numero + ' par ' + firstName_(resa.name), mailLayout_('Réservation annulée', adminInner),
    resa.name + ' a annulé la réservation ' + resa.numero + ' (' + frRange_(resa.start, resa.end) + ').');
}

function sendPickupReminder_(resa, s) {
  var inner = '<p style="margin:0">Petit rappel : tu récupères ton matériel <strong style="color:#111418">' +
    esc_(frDate_(resa.pickup).toLowerCase()) + '</strong>, ' + esc_(hourLabel_(slotFor_(resa.pickup, s, 'pickup'))) + ', au local du BDS.</p>' +
    resaSummaryHtml_(resa, s) + depositHtml_(s) + mailButton_('Voir ma réservation', CONFIG.SITE_URL + 'mes-reservations.html');
  sendMail_(resa.email, 'Rappel : retrait de ton matériel', mailLayout_('Retrait de ton matériel', inner),
    'Rappel : retrait de ton matériel ' + frDate_(resa.pickup) + ' au local du BDS.' + depositText_(s));
}

function sendReturnReminder_(resa, s) {
  var inner = '<p style="margin:0">Petit rappel : le matériel est à rendre <strong style="color:#111418">' +
    esc_(frDate_(resa.due).toLowerCase()) + '</strong>, ' + esc_(hourLabel_(slotFor_(resa.due, s, 'return'))) + ', au local du BDS. Merci !</p>' +
    resaSummaryHtml_(resa, s);
  sendMail_(resa.email, 'Rappel : retour du matériel', mailLayout_('Retour du matériel', inner),
    'Rappel : le matériel est à rendre ' + frDate_(resa.due) + ' au local du BDS.');
}

function sendLateMail_(resa, s) {
  var next = returnFor_(today_(), s);
  var inner = '<p style="margin:0">Le matériel de ta réservation <strong style="color:#111418">' + resa.numero + '</strong> devait être rendu le ' +
    esc_(frDate_(resa.due).toLowerCase()) + '. Peux-tu le rapporter au local ' + esc_(frDate_(next).toLowerCase()) + ', ' +
    esc_(hourLabel_(slotFor_(next, s, 'return'))) + ' ? D’autres étudiants l’attendent. Merci !</p>' + resaSummaryHtml_(resa, s);
  sendMail_(resa.email, 'Ton matériel BDS est en retard', mailLayout_('Matériel à rendre', inner),
    'Le matériel de ta réservation ' + resa.numero + ' devait être rendu le ' + frDate_(resa.due) + '.');
}

/** Rappels automatiques, lancés chaque matin par le déclencheur créé dans setup(). */
function sendDailyReminders() {
  var s = getSettings_();
  var tomorrow = addDays_(today_(), 1);
  var S = CONFIG.STATUS;
  groupLines_(readReservations_().lines).forEach(function (r) {
    try {
      if (r.status === S.CONFIRMED && r.pickup && r.pickup.getTime() === tomorrow.getTime() && !byAppointment_(r)) sendPickupReminder_(r, s);
      if (r.status === S.OUT && r.due && r.due.getTime() === tomorrow.getTime()) sendReturnReminder_(r, s);
    } catch (err) {
      console.error('Rappel ' + r.numero + ' : ' + err);
    }
  });
}

// =============================================================== HELLOASSO (optionnel)
// Pour l'activer : Paramètres du projet > Propriétés du script, ajouter
//   HELLOASSO_CLIENT_ID, HELLOASSO_CLIENT_SECRET, HELLOASSO_ORG_SLUG
//   (et HELLOASSO_SANDBOX = true pour tester sur l'environnement de test).
function haProps_() { return PropertiesService.getScriptProperties().getProperties(); }

function haEnabled_() {
  var p = haProps_();
  return !!(p.HELLOASSO_CLIENT_ID && p.HELLOASSO_CLIENT_SECRET && p.HELLOASSO_ORG_SLUG);
}

function haBase_() {
  return haProps_().HELLOASSO_SANDBOX === 'true' ? 'https://api.helloasso-sandbox.com' : 'https://api.helloasso.com';
}

function haToken_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('ha:token');
  if (hit) return hit;
  var p = haProps_();
  var res = UrlFetchApp.fetch(haBase_() + '/oauth2/token', {
    method: 'post',
    payload: { grant_type: 'client_credentials', client_id: p.HELLOASSO_CLIENT_ID, client_secret: p.HELLOASSO_CLIENT_SECRET },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error('Jeton HelloAsso refusé (' + res.getResponseCode() + ')');
  var token = JSON.parse(res.getContentText()).access_token;
  cache.put('ha:token', token, 1500);
  return token;
}

function haApi_(method, path, body) {
  var opts = { method: method, headers: { Authorization: 'Bearer ' + haToken_() }, muteHttpExceptions: true };
  if (body) { opts.contentType = 'application/json'; opts.payload = JSON.stringify(body); }
  var res = UrlFetchApp.fetch(haBase_() + '/v5/organizations/' + haProps_().HELLOASSO_ORG_SLUG + path, opts);
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code >= 300) throw new Error('HelloAsso ' + code + ' : ' + text.slice(0, 300));
  return text ? JSON.parse(text) : {};
}

function haCreateCheckout_(resa) {
  var parts = String(resa.name || '').replace(/^'/, '').trim().split(/\s+/);
  var body = {
    totalAmount: Math.round(resa.total * 100),
    initialAmount: Math.round(resa.total * 100),
    itemName: 'Location matériel BDS · ' + resa.numero,
    backUrl: CONFIG.SITE_URL + 'confirmation.html?resa=' + resa.numero + '&paiement=annule',
    errorUrl: CONFIG.SITE_URL + 'confirmation.html?resa=' + resa.numero + '&paiement=erreur',
    returnUrl: CONFIG.SITE_URL + 'confirmation.html?resa=' + resa.numero,
    containsDonation: false,
    metadata: { reservation: resa.numero }
  };
  if (parts.length >= 2) body.payer = { firstName: parts[0], lastName: parts.slice(1).join(' '), email: resa.email };
  var json;
  try {
    json = haApi_('post', '/checkout-intents', body);
  } catch (err) {
    if (!body.payer) throw err;
    delete body.payer; // nom refusé par HelloAsso : on réessaie sans pré-remplir
    json = haApi_('post', '/checkout-intents', body);
  }
  var props = PropertiesService.getScriptProperties();
  var previous = props.getProperty('ha_' + resa.numero);
  props.setProperty('ha_' + resa.numero, (previous ? previous + ',' : '') + String(json.id));
  return { provider: 'helloasso', redirectUrl: json.redirectUrl };
}

/** Vérifie auprès de HelloAsso si l'un des paiements lancés pour la réservation a abouti. */
function haCheck_(numero) {
  var ids = String(PropertiesService.getScriptProperties().getProperty('ha_' + numero) || '').split(',').filter(String);
  var resa = getReservation_(numero);
  if (!ids.length || !resa) return false;
  if (resa.paid) return true;
  var due = Math.round(resa.total * 100);
  for (var i = ids.length - 1; i >= 0; i--) {
    var intent;
    try { intent = haApi_('get', '/checkout-intents/' + ids[i]); } catch (err) { console.error(err); continue; }
    if (intent && intent.order && sumPaid_(intent.order) >= due) {
      setResaField_(numero, 'Payé', 'Oui');
      return true;
    }
  }
  return false;
}

function sumPaid_(order) {
  var payments = order.payments || [];
  if (!payments.length) return order.amount && order.amount.total ? order.amount.total : Infinity;
  return payments.reduce(function (a, pay) {
    var ok = ['Authorized', 'Processed', 'Registered'].indexOf(pay.state) >= 0;
    return a + (ok ? Number(pay.amount || 0) : 0);
  }, 0);
}

function setResaField_(numero, header, value) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var data = readReservations_();
    var c = colOf_(data.table, header);
    if (c < 0) return;
    data.lines.forEach(function (l) { if (l.numero === numero) data.table.sheet.getRange(l.row, c + 1).setValue(value); });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

/** Notification HelloAsso : on ne croit pas le contenu, on revérifie auprès de HelloAsso. */
function haWebhook_(body) {
  try {
    var numero = body && body.metadata && body.metadata.reservation;
    if (numero && haEnabled_()) haCheck_(String(numero));
  } catch (err) {
    console.error('Webhook HelloAsso : ' + err);
  }
  return { ok: true };
}

// =============================================================== OUTILS
function ss_() { return SpreadsheetApp.openById(CONFIG.SHEET_ID); }

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new ApiError('config', 'Onglet introuvable dans le Sheet : ' + name, 500);
  return sh;
}

function readTable_(name) {
  var sh = sheet_(name);
  var values = sh.getDataRange().getValues();
  var headers = (values[0] || []).map(function (h) { return String(h).trim(); });
  var index = {};
  headers.forEach(function (h, i) { if (h) index[norm_(h)] = i; });
  var rows = [];
  for (var r = 1; r < values.length; r++) rows.push({ row: r + 1, v: values[r] });
  return { sheet: sh, headers: headers, index: index, rows: rows };
}

function colOf_(t, header) {
  var i = t.index[norm_(header)];
  return i === undefined ? -1 : i;
}

function cellOf_(t, r, header) {
  var i = colOf_(t, header);
  return i < 0 ? '' : r.v[i];
}

function rowFromRecord_(t, rec) {
  var row = t.headers.map(function () { return ''; });
  Object.keys(rec).forEach(function (h) {
    var i = colOf_(t, h);
    if (i >= 0) row[i] = rec[h];
  });
  return row;
}

function indexById_(items) {
  var o = {};
  items.forEach(function (it) { o[it.id] = it; });
  return o;
}

function uniqueIds_(v) {
  var list = Array.isArray(v) ? v : String(v || '').split(',');
  var seen = {};
  return list.map(function (x) { return String(x).trim().toUpperCase(); })
    .filter(function (x) { if (!x || seen[x]) return false; seen[x] = true; return true; });
}

function matchList_(v, list) {
  var k = norm_(v);
  for (var i = 0; i < list.length; i++) if (norm_(list[i]) === k) return list[i];
  return '';
}

function norm_(s) {
  return String(s === null || s === undefined ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

function num_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (v instanceof Date) return null;
  var s = String(v === null || v === undefined ? '' : v).replace(/[\s €]/g, '').replace(',', '.');
  if (s === '') return null;
  var n = parseFloat(s);
  return isNaN(n) ? null : n;
}

function splitList_(v) {
  return String(v || '').split(/[,;\s]+/).map(function (x) { return x.trim(); }).filter(String);
}

/** Texte saisi sur le site, nettoyé (caractères invisibles, espaces, longueur). */
function safeText_(v, max) {
  var s = String(v === null || v === undefined ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return max ? s.slice(0, max) : s;
}

/**
 * Force l'écriture en texte brut dans le Sheet : l'apostrophe initiale n'apparaît pas dans la cellule,
 * mais empêche Sheets de lire « =… » comme une formule ou « 0612… » comme un nombre.
 */
function txt_(s) {
  s = String(s === null || s === undefined ? '' : s);
  return s ? "'" + s : '';
}

function withTime_(d, slot, which) {
  var m = slot ? /^(\d{2}):(\d{2})$/.exec(slot[which] || '') : null;
  return m ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), +m[1], +m[2]) : d;
}

function catByKey_(key) {
  for (var i = 0; i < CONFIG.CATEGORIES.length; i++) if (CONFIG.CATEGORIES[i].key === key) return CONFIG.CATEGORIES[i];
  return null;
}

function findRow_(t, header, value) {
  for (var i = 0; i < t.rows.length; i++) {
    if (String(cellOf_(t, t.rows[i], header)).trim() === value) return t.rows[i];
  }
  return null;
}

function esc_(s) {
  return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function firstName_(name) { return String(name || '').trim().split(/\s+/)[0] || ''; }

function sha256Hex_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function hmacB64_(s, key) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, key)).replace(/=+$/, '');
}

function b64url_(s) { return Utilities.base64EncodeWebSafe(s, Utilities.Charset.UTF_8).replace(/=+$/, ''); }

function unb64url_(s) {
  var padded = s + '===='.slice(0, (4 - (s.length % 4)) % 4);
  return Utilities.newBlob(Utilities.base64DecodeWebSafe(padded)).getDataAsString();
}

function safeEq_(a, b) {
  a = String(a);
  b = String(b);
  if (a.length !== b.length) return false;
  var r = 0;
  for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// =============================================================== INSTALLATION ET MAINTENANCE
/**
 * À lancer une fois depuis l'éditeur (bouton Exécuter) après avoir collé le code :
 * crée le secret des sessions, installe le rappel quotidien et vérifie la lecture du Sheet.
 */
function setup() {
  secret_();
  var mine = ['sendDailyReminders', 'sheetChanged', 'warmCache'];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (mine.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('sendDailyReminders').timeBased().everyDays(1).atHour(9).inTimezone(CONFIG.TIMEZONE).create();
  ScriptApp.newTrigger('sheetChanged').forSpreadsheet(CONFIG.SHEET_ID).onEdit().create();
  ScriptApp.newTrigger('sheetChanged').forSpreadsheet(CONFIG.SHEET_ID).onChange().create();
  ScriptApp.newTrigger('warmCache').timeBased().everyMinutes(10).create();
  clearCache();
  var s = getSettings_();
  var items = getItems_();
  Logger.log('Articles lus : ' + items.length + ' · créneaux : ' + JSON.stringify(s.slots) +
    ' · admins : ' + s.admins.join(', ') + ' · quota mails restant : ' + MailApp.getRemainingDailyQuota());
}

/** Vide le cache. Fait tout seul à chaque modification du Sheet (déclencheur sheetChanged). */
function clearCache() {
  CacheService.getScriptCache().removeAll(['settings:v2', 'items:v1', 'booked:v1']);
}

/** Déclencheur : le Sheet a été modifié à la main, le site doit relire réglages, articles et réservations. */
function sheetChanged() {
  clearCache();
}

/** Déclencheur toutes les 10 minutes : garde le cache rempli pour que le catalogue réponde vite. */
function warmCache() {
  getSettings_();
  getItems_();
  bookedLines_();
}

/** Test rapide depuis l'éditeur : affiche le catalogue du week-end prochain. */
function testCatalogue() {
  var sat = today_();
  while (sat.getDay() !== 6) sat = addDays_(sat, 1);
  var res = apiCatalogue_({ start: ymd_(sat), end: ymd_(addDays_(sat, 1)) });
  Logger.log(JSON.stringify(res.period));
  res.items.forEach(function (it) { Logger.log(it.id + ' · ' + it.label + ' · ' + it.periodPrice + ' € · ' + (it.available ? 'libre' : 'pris')); });
}
