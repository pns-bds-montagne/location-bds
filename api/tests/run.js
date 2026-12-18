'use strict';
process.env.TZ = 'Europe/Paris';
/**
 * Tests de l'API : npm test (ou node api/tests/run.js)
 * Chaque test part d'une copie neuve des données du Sheet.
 */
const assert = require('assert');
const { createEnv } = require('./gas-mock');
const fixtures = require('./fixtures');

const ADMIN = 'admin@bds-test.fr';
const LEA = 'lea.martin@etu.univ-cotedazur.fr';
const WE = { start: '2027-01-16', end: '2027-01-17' };        // samedi-dimanche
const WE2 = { start: '2027-01-23', end: '2027-01-24' };       // week-end suivant

const results = [];
function test(name, fn) {
  try { fn(); results.push(['ok', name]); } catch (e) { results.push(['ÉCHEC', name, e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : String(e)]); }
}

function ok(res) { assert.strictEqual(res.ok, true, 'réponse en erreur : ' + JSON.stringify(res.error)); return res.data; }
function err(res, code) { assert.strictEqual(res.ok, false, 'une erreur était attendue'); if (code) assert.strictEqual(res.error.code, code, 'code ' + res.error.code + ' : ' + res.error.message); return res.error; }

function login(env, email) {
  ok(env.call('auth.request', { email }));
  const mail = env.events.mails[env.events.mails.length - 1];
  assert.strictEqual(mail.to, email);
  const code = /(\d{6})/.exec(mail.subject)[1];
  return ok(env.call('auth.verify', { email, code })).token;
}

const RESA = { items: ['SKI-06', 'CHA-08', 'BAT-01'], name: 'Léa Martin', phone: '+33 6 12 34 56 78', height: 168, weight: 60, level: 'Intermédiaire', payment: 'surplace' };

// ------------------------------------------------------------------ réglages et catalogue
test('réglages lus dans Paramètres et Tarifs', () => {
  const env = createEnv(fixtures());
  const s = ok(env.call('settings', {}, 'GET'));
  assert.deepStrictEqual(s.allowedDomains, ['etu.unice.fr', 'etu.univ-cotedazur.fr']);
  assert.strictEqual(s.maxDays, 14);
  assert.deepStrictEqual(s.slots, [{ day: 4, dayLabel: 'Jeudi', from: '13:30', to: '17:30', forPickup: true, forReturn: true }]);
  assert.strictEqual(s.pricing.coefs['3'], 1.35);
  assert.strictEqual(s.pricing.coefs['7'], 2.25);
  assert.strictEqual(s.pricing.extraPerDay, 0.15);
  assert.strictEqual(s.onlinePayment, false);
});

test('catalogue : 34 articles, prix et libellés', () => {
  const env = createEnv(fixtures());
  const c = ok(env.call('catalogue', {}, 'GET'));
  assert.strictEqual(c.items.length, 34);
  const count = (k) => c.items.filter((i) => i.category === k).length;
  assert.deepStrictEqual([count('skis'), count('chaussures'), count('batons'), count('casques'), count('snowboards')], [11, 13, 7, 2, 1]);
  const head = c.items.find((i) => i.id === 'SKI-06');
  assert.strictEqual(head.label, 'Skis Head · 163 cm');
  assert.strictEqual(head.price, 10);
  const nordica = c.items.find((i) => i.id === 'CHA-08');
  assert.strictEqual(nordica.label, 'Chaussures Nordica · Pointure 42-43');
  assert.strictEqual(c.items.find((i) => i.id === 'CAS-01').label, 'Casque · Taille M');
});

test('catalogue avec dates : retrait jeudi 14, retour jeudi 21, prix du week-end', () => {
  const env = createEnv(fixtures());
  const c = ok(env.call('catalogue', WE, 'GET'));
  assert.strictEqual(c.period.days, 2);
  assert.strictEqual(c.period.pickup, '2027-01-14');
  assert.strictEqual(c.period.due, '2027-01-21');
  assert.strictEqual(c.period.pickupLabel, 'Jeudi 14 janvier');
  assert.strictEqual(c.period.label, 'Du samedi 16 au dimanche 17 janvier');
  assert.deepStrictEqual(c.period.pickupSlot, { from: '13:30', to: '17:30' });
  assert.ok(c.items.every((i) => i.available === true));
  assert.strictEqual(c.items.find((i) => i.id === 'SKI-04').periodPrice, 13);
});

test('prix selon la durée : packs identiques à la grille Tarifs', () => {
  const env = createEnv(fixtures());
  const cases = [[1, 12, 16], [2, 15, 20], [4, 25, 33], [5, 29, 38], [6, 32, 42], [7, 34, 45]];
  cases.forEach(([days, bas, moy]) => {
    const end = new Date(2027, 0, 15 + days - 1);
    const endStr = '2027-01-' + String(end.getDate()).padStart(2, '0');
    const q1 = ok(env.call('quote', { start: '2027-01-15', end: endStr, items: ['SKI-06', 'CHA-08'] }));
    const q2 = ok(env.call('quote', { start: '2027-01-15', end: endStr, items: ['SKI-04', 'CHA-03'] }));
    assert.strictEqual(q1.total, bas, days + ' jours, pack bas');
    assert.strictEqual(q2.total, moy, days + ' jours, pack moyenne');
  });
  const q10 = ok(env.call('quote', { start: '2027-01-15', end: '2027-01-24', items: ['SKI-04'] }));
  assert.strictEqual(q10.period.days, 10);
  assert.strictEqual(q10.total, Math.round(13 * (2.25 + 3 * 0.15)));
});

test('dates refusées : passées, inversées, trop longues', () => {
  const env = createEnv(fixtures());
  err(env.call('quote', { start: '2026-11-01', end: '2026-11-02', items: ['SKI-06'] }), 'dates');
  err(env.call('quote', { start: '2027-01-17', end: '2027-01-16', items: ['SKI-06'] }), 'dates');
  err(env.call('quote', { start: '2027-01-01', end: '2027-01-20', items: ['SKI-06'] }), 'dates');
  err(env.call('quote', { start: 'n importe quoi', end: '2027-01-20', items: ['SKI-06'] }), 'dates');
});

// ------------------------------------------------------------------ connexion
test('code refusé pour une adresse non étudiante', () => {
  const env = createEnv(fixtures());
  const e = err(env.call('auth.request', { email: 'quelquun@gmail.com' }), 'email_domaine');
  assert.ok(/@etu\.unice\.fr/.test(e.message));
  assert.strictEqual(env.events.mails.length, 0);
});

test('code par mail puis jeton ; mauvais code et code expiré gérés', () => {
  const env = createEnv(fixtures());
  ok(env.call('auth.request', { email: 'Lea.Martin@etu.univ-cotedazur.fr ' }));
  const code = /(\d{6})/.exec(env.events.mails[0].subject)[1];
  assert.ok(env.events.mails[0].htmlBody.includes(code));
  const wrong = code === '000000' ? '111111' : '000000';
  err(env.call('auth.verify', { email: LEA, code: wrong }), 'code_faux');
  const v = ok(env.call('auth.verify', { email: LEA, code }));
  assert.strictEqual(v.email, LEA);
  assert.strictEqual(v.isAdmin, false);
  const me = ok(env.call('me', { token: v.token }));
  assert.strictEqual(me.email, LEA);
  err(env.call('auth.verify', { email: LEA, code }), 'code_expire'); // déjà utilisé
});

test('code bloqué après 5 erreurs', () => {
  const env = createEnv(fixtures());
  ok(env.call('auth.request', { email: LEA }));
  const code = /(\d{6})/.exec(env.events.mails[0].subject)[1];
  const wrong = code === '123456' ? '654321' : '123456';
  for (let i = 0; i < 5; i++) err(env.call('auth.verify', { email: LEA, code: wrong }), 'code_faux');
  err(env.call('auth.verify', { email: LEA, code }), 'code_bloque');
});

test('limite de 5 codes par heure et quota mail', () => {
  const env = createEnv(fixtures());
  for (let i = 0; i < 5; i++) ok(env.call('auth.request', { email: LEA }));
  err(env.call('auth.request', { email: LEA }), 'trop_de_demandes');
  const env2 = createEnv(fixtures(), { mailQuota: 5 });
  err(env2.call('auth.request', { email: LEA }), 'quota');
});

test('jeton falsifié ou inventé refusé', () => {
  const env = createEnv(fixtures());
  const token = login(env, LEA);
  const [payload, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ e: ADMIN, x: 4102444800, v: 1 })).toString('base64url');
  err(env.call('me', { token: forged + '.' + sig }), 'session');
  err(env.call('me', { token: payload + '.' + sig.slice(0, -2) + 'xx' }), 'session');
  err(env.call('admin.day', { token, date: '2027-01-14' }), 'interdit');
});

// ------------------------------------------------------------------ réservation
test('réservation : lignes écrites dans le Sheet, mail de confirmation', () => {
  const env = createEnv(fixtures());
  const token = login(env, LEA);
  const r = ok(env.call('reservation.create', Object.assign({ token }, WE, RESA)));
  assert.strictEqual(r.reservation.numero, 'R0001');
  assert.strictEqual(r.reservation.total, 15);
  assert.strictEqual(r.reservation.status, 'Confirmée');
  assert.strictEqual(r.reservation.pickup, '2027-01-14');
  assert.strictEqual(r.reservation.due, '2027-01-21');
  const rows = env.sheets['Réservations']._data.slice(1);
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows.map((x) => x[8]), ['SKI-06', 'CHA-08', 'BAT-01']);
  assert.deepStrictEqual(rows.map((x) => x[13]), [10, 5, 0]);
  assert.strictEqual(rows[0][2], 'Léa Martin');
  assert.strictEqual(rows[0][4], '+33 6 12 34 56 78');      // l'apostrophe protège le +, le Sheet l'affiche sans
  assert.strictEqual(rows[0][16], 'Sur place');
  assert.strictEqual(rows[0][17], 'Non');
  assert.strictEqual(env.events.formulas.length, 0);
  const mail = env.events.mails[env.events.mails.length - 1];
  assert.strictEqual(mail.subject, 'Réservation R0001 confirmée');
  assert.ok(mail.htmlBody.includes('Jeudi 14 janvier, 13h30–17h30'));
  assert.ok(mail.htmlBody.includes('168 cm, 60 kg'));
});

test('double réservation refusée, mais le week-end suivant reste possible', () => {
  const env = createEnv(fixtures());
  const lea = login(env, LEA);
  ok(env.call('reservation.create', Object.assign({ token: lea }, WE, RESA)));
  const hugo = login(env, 'hugo.bernard@etu.unice.fr');
  const e = err(env.call('reservation.create', Object.assign({ token: hugo }, WE, RESA, { name: 'Hugo Bernard', items: ['SKI-06', 'SKI-09'] })), 'indisponible');
  assert.deepStrictEqual(e.details.items, ['SKI-06']);
  const c = ok(env.call('catalogue', WE, 'GET'));
  assert.strictEqual(c.items.find((i) => i.id === 'SKI-06').available, false);
  assert.strictEqual(c.items.find((i) => i.id === 'SKI-09').available, true);
  // retour le jeudi 21 = retrait du week-end suivant : l'article peut repartir
  const c2 = ok(env.call('catalogue', WE2, 'GET'));
  assert.strictEqual(c2.items.find((i) => i.id === 'SKI-06').available, true);
  ok(env.call('reservation.create', Object.assign({ token: hugo }, WE2, RESA, { name: 'Hugo Bernard', items: ['SKI-06'] })));
});

test('nom en formule neutralisé, champs obligatoires pour les skis', () => {
  const env = createEnv(fixtures());
  const token = login(env, LEA);
  err(env.call('reservation.create', Object.assign({ token }, WE, RESA, { height: '' })), 'taille');
  err(env.call('reservation.create', Object.assign({ token }, WE, RESA, { level: 'Expert' })), 'niveau');
  err(env.call('reservation.create', Object.assign({ token }, WE, RESA, { name: ' ' })), 'nom');
  err(env.call('reservation.create', Object.assign({ token }, WE, RESA, { items: [] })), 'panier');
  err(env.call('reservation.create', Object.assign({ token }, WE, RESA, { items: ['SKI-99'] })), 'article');
  ok(env.call('reservation.create', Object.assign({ token }, WE, RESA, { name: '=HYPERLINK("http://x")', items: ['CAS-01'], height: '', weight: '', level: '' })));
  assert.strictEqual(env.events.formulas.length, 0);
  assert.strictEqual(env.sheets['Réservations']._data[1][2], '=HYPERLINK("http://x")'); // stocké comme texte
});

test('pas de limite d’articles : un groupe de 3 avec skis, chaussures, bâtons et un casque en une réservation', () => {
  const env = createEnv(fixtures());
  const token = login(env, LEA);
  const group = ['SKI-01', 'SKI-02', 'SKI-03', 'CHA-01', 'CHA-02', 'CHA-03', 'BAT-01', 'BAT-02', 'BAT-03', 'CAS-01'];
  const r = ok(env.call('reservation.create', Object.assign({ token }, WE, RESA, { items: group }))).reservation;
  assert.strictEqual(r.items.length, 10);
  assert.strictEqual(env.sheets['Réservations']._data.filter((row) => row[0] === 'R0001').length, 10);
});

test('pas plus de 3 réservations en cours par personne', () => {
  const env = createEnv(fixtures());
  const token = login(env, LEA);
  ['CAS-01', 'CAS-02', 'SNO-01'].forEach((id) => ok(env.call('reservation.create', Object.assign({ token }, WE, RESA, { items: [id] }))));
  err(env.call('reservation.create', Object.assign({ token }, WE, RESA, { items: ['SKI-01'] })), 'limite');
});

test('réservation sans session refusée', () => {
  const env = createEnv(fixtures());
  err(env.call('reservation.create', Object.assign({ token: 'abc.def' }, WE, RESA)), 'session');
});

test('mes réservations : seulement les siennes', () => {
  const env = createEnv(fixtures());
  const lea = login(env, LEA);
  const hugo = login(env, 'hugo.bernard@etu.unice.fr');
  ok(env.call('reservation.create', Object.assign({ token: lea }, WE, RESA)));
  ok(env.call('reservation.create', Object.assign({ token: hugo }, WE, RESA, { name: 'Hugo Bernard', items: ['SKI-09', 'CHA-10', 'CAS-01'], height: 183, weight: 78, level: 'Confirmé' })));
  const mine = ok(env.call('reservation.mine', { token: lea }));
  assert.strictEqual(mine.reservations.length, 1);
  assert.strictEqual(mine.reservations[0].numero, 'R0001');
  assert.strictEqual(mine.reservations[0].items.length, 3);
  assert.strictEqual(mine.reservations[0].email, undefined);
});

test('paiement en ligne demandé sans HelloAsso configuré : réservation gardée, paiement au local', () => {
  const env = createEnv(fixtures());
  const token = login(env, LEA);
  const r = ok(env.call('reservation.create', Object.assign({ token }, WE, RESA, { payment: 'helloasso' })));
  assert.ok(!r.payment);
  assert.ok(/pas encore activé/.test(r.paymentError));
  assert.strictEqual(env.sheets['Réservations']._data[1][16], 'HelloAsso');
});

test('HelloAsso configuré : lien de paiement puis paiement constaté', () => {
  const calls = [];
  const env = createEnv(fixtures(), {
    properties: { HELLOASSO_CLIENT_ID: 'id', HELLOASSO_CLIENT_SECRET: 'secret', HELLOASSO_ORG_SLUG: 'bds-polytech-nice', HELLOASSO_SANDBOX: 'true' },
    fetch(url, o) {
      calls.push(url);
      const resp = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
      if (url.endsWith('/oauth2/token')) return resp(200, { access_token: 'tok' });
      if (url.endsWith('/checkout-intents') && o.method === 'post') {
        const body = JSON.parse(o.payload);
        assert.strictEqual(body.totalAmount, 1500);
        assert.strictEqual(body.metadata.reservation, 'R0001');
        return resp(200, { id: 777, redirectUrl: 'https://www.helloasso-sandbox.com/paiement/777' });
      }
      if (url.endsWith('/checkout-intents/777')) return resp(200, { id: 777, order: { id: 9, payments: [{ amount: 1500, state: 'Authorized' }] } });
      return resp(404, {});
    }
  });
  const token = login(env, LEA);
  const r = ok(env.call('reservation.create', Object.assign({ token }, WE, RESA, { payment: 'helloasso' })));
  assert.strictEqual(r.payment.redirectUrl, 'https://www.helloasso-sandbox.com/paiement/777');
  assert.ok(calls[0].startsWith('https://api.helloasso-sandbox.com'));
  const chk = ok(env.call('payment.check', { token, numero: 'R0001' }));
  assert.strictEqual(chk.paid, true);
  assert.ok(env.sheets['Réservations']._data.slice(1).every((row) => row[17] === 'Oui'));
  // notification HelloAsso : relit le statut, ne fait pas confiance au contenu
  const out = JSON.parse(env.ctx.doPost({ postData: { contents: JSON.stringify({ eventType: 'Order', metadata: { reservation: 'R0001' } }) } }).content);
  assert.strictEqual(out.ok, true);
});

test('retrait trop tard : refusé en créneau, accepté sur rendez-vous', () => {
  const env = createEnv(fixtures());
  const token = login(env, LEA);
  // aujourd'hui (dim. 6 déc.) : un séjour qui commence mercredi 9 aurait dû être retiré jeudi 3
  const d = new Date();
  const ymd = (x) => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  let start = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  while (start.getDay() !== 3) start = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  const c = ok(env.call('catalogue', { start: ymd(start), end: ymd(end) }, 'GET'));
  assert.strictEqual(c.period.tooLate, true);
  err(env.call('reservation.create', Object.assign({ token }, { start: ymd(start), end: ymd(end) }, RESA)), 'trop_tard');
  const r = ok(env.call('reservation.create', Object.assign({ token, pickup: 'rdv' }, { start: ymd(start), end: ymd(end) }, RESA)));
  assert.strictEqual(r.reservation.pickupByAppointment, true);
});

// ------------------------------------------------------------------ admin
test('admin : journée du jeudi, sortie, encaissement, retour, retard', () => {
  const env = createEnv(fixtures());
  const lea = login(env, LEA);
  const hugo = login(env, 'hugo.bernard@etu.unice.fr');
  ok(env.call('reservation.create', Object.assign({ token: lea }, WE, RESA)));
  ok(env.call('reservation.create', Object.assign({ token: hugo }, WE, RESA, { name: 'Hugo Bernard', items: ['SKI-09', 'CHA-10', 'CAS-01'], height: 183, weight: 78, level: 'Confirmé' })));
  const admin = login(env, ADMIN);
  let day = ok(env.call('admin.day', { token: admin, date: '2027-01-14' }));
  assert.strictEqual(day.label, 'Jeudi 14 janvier');
  assert.strictEqual(day.retraits.length, 2);
  assert.strictEqual(day.toCash.total, 15 + 26);
  const skis = day.stock.find((s) => s.category === 'skis');
  assert.deepStrictEqual([skis.total, skis.out, skis.reserved, skis.available], [11, 0, 2, 9]);
  assert.strictEqual(day.retraits[0].email, LEA);          // l'admin voit le contact

  ok(env.call('admin.update', { token: admin, numero: 'R0001', changes: { status: 'Sortie', paid: true, din: '5,5' } }));
  day = ok(env.call('admin.day', { token: admin, date: '2027-01-14' }));
  const r1 = day.retraits.find((r) => r.numero === 'R0001');
  assert.strictEqual(r1.status, 'Sortie');
  assert.strictEqual(r1.paid, true);
  assert.strictEqual(r1.items[0].din, '5,5');
  assert.strictEqual(day.toCash.total, 26);
  assert.strictEqual(day.stock.find((s) => s.category === 'skis').out, 1);

  // jeudi 21 : retour prévu de Léa
  const day21 = ok(env.call('admin.day', { token: admin, date: '2027-01-21' }));
  assert.strictEqual(day21.retours.length, 1);
  // jeudi 28 sans retour : en retard
  const day28 = ok(env.call('admin.day', { token: admin, date: '2027-01-28' }));
  assert.strictEqual(day28.late.length, 1);
  ok(env.call('admin.update', { token: admin, numero: 'R0001', changes: { status: 'Rendue', returnState: 'Bon' } }));
  const after = ok(env.call('admin.day', { token: admin, date: '2027-01-28' }));
  assert.strictEqual(after.late.length, 0);
  err(env.call('admin.update', { token: admin, numero: 'R0001', changes: { status: 'Perdue' } }), 'statut');
});

test('admin : recherche, annulation qui libère le matériel, relance et réservation pour un étudiant', () => {
  const env = createEnv(fixtures());
  const lea = login(env, LEA);
  ok(env.call('reservation.create', Object.assign({ token: lea }, WE, RESA)));
  const admin = login(env, ADMIN);
  const found = ok(env.call('admin.list', { token: admin, q: 'martin' }));
  assert.strictEqual(found.reservations.length, 1);
  assert.strictEqual(ok(env.call('admin.list', { token: admin, q: 'SKI-06' })).reservations.length, 1);
  const before = env.events.mails.length;
  ok(env.call('admin.remind', { token: admin, numero: 'R0001', kind: 'retrait' }));
  assert.strictEqual(env.events.mails.length, before + 1);
  ok(env.call('admin.update', { token: admin, numero: 'R0001', changes: { status: 'Annulée' } }));
  const c = ok(env.call('catalogue', WE, 'GET'));
  assert.strictEqual(c.items.find((i) => i.id === 'SKI-06').available, true);
  const created = ok(env.call('admin.create', Object.assign({ token: admin, email: 'thomas.petit@etu.unice.fr' }, WE, RESA, { name: 'Thomas Petit', items: ['CHA-03'] })));
  assert.strictEqual(created.reservation.numero, 'R0002');
});

test('rappels automatiques de la veille', () => {
  const env = createEnv(fixtures());
  const token = login(env, LEA);
  // réservation dont le retrait tombe demain (si demain est un jeudi) : sinon on vérifie juste que rien ne plante
  ok(env.call('reservation.create', Object.assign({ token }, WE, RESA)));
  const before = env.events.mails.length;
  env.ctx.sendDailyReminders();
  assert.ok(env.events.mails.length >= before);
  env.ctx.setup();
  assert.deepStrictEqual(env.events.triggers, ['sendDailyReminders', 'sheetChanged', 'sheetChanged', 'warmCache']);
});

test('caution : 50 € par défaut, réglable dans Paramètres, dans le mail de confirmation', () => {
  let env = createEnv(fixtures());
  assert.strictEqual(ok(env.call('settings', {}, 'GET')).deposit, 50);
  const token = login(env, LEA);
  ok(env.call('reservation.create', Object.assign({ token }, WE, RESA)));
  const mail = env.events.mails[env.events.mails.length - 1];
  assert.ok(mail.htmlBody.includes('Caution : 50 €'));
  assert.ok(mail.htmlBody.includes('visiblement plus abîmé qu’au retrait'));
  assert.ok(mail.body.includes('Caution de 50 €'));
  const f = fixtures();
  f['Paramètres'].splice(9, 0, ['Caution par location (€)', '0']);
  env = createEnv(f);
  assert.strictEqual(ok(env.call('settings', {}, 'GET')).deposit, 0);
});

test('cache : une réservation libère ou bloque tout de suite le catalogue, une modification du Sheet aussi', () => {
  const env = createEnv(fixtures());
  const before = ok(env.call('catalogue', WE, 'GET'));
  assert.strictEqual(before.items.find((i) => i.id === 'SKI-06').available, true);
  const token = login(env, LEA);
  ok(env.call('reservation.create', Object.assign({ token }, WE, RESA)));
  const after = ok(env.call('catalogue', WE, 'GET'));
  assert.strictEqual(after.items.find((i) => i.id === 'SKI-06').available, false);
  // une ligne effacée à la main dans le Sheet : visible après le déclencheur sheetChanged
  const resa = env.sheets['Réservations'];
  resa._data.splice(1);
  assert.strictEqual(ok(env.call('catalogue', WE, 'GET')).items.find((i) => i.id === 'SKI-06').available, false);
  env.ctx.sheetChanged();
  assert.strictEqual(ok(env.call('catalogue', WE, 'GET')).items.find((i) => i.id === 'SKI-06').available, true);
});

test('actions protégées en GET et action inconnue', () => {
  const env = createEnv(fixtures());
  err(env.call('reservation.mine', {}, 'GET'), 'methode');
  err(env.call('nimportequoi', {}), 'action');
  const bad = JSON.parse(env.ctx.doPost({ postData: { contents: '{pas du json' } }).content);
  assert.strictEqual(bad.error.code, 'json');
});

// ------------------------------------------------------------------ onglets d'articles
test('statuts saisis à la main : Hors service masqué, Réservé et Loué bloquent leurs dates', () => {
  const f = fixtures();
  f.Skis[1][8] = 'Hors service';                                                  // SKI-01
  Object.assign(f.Skis[2], { 8: 'Réservé', 9: 'Voyage ski', 11: '21/01/2027', 12: '28/01/2027' }); // SKI-02
  f.Skis[3][8] = 'Loué';                                                          // SKI-03, sans date de retour
  Object.assign(f.Skis[4], { 8: 'Réservé', 11: '01/11/2026', 12: '05/11/2026' }); // SKI-04, réservation passée
  const env = createEnv(f);
  const all = ok(env.call('catalogue', {}, 'GET'));
  assert.strictEqual(all.items.length, 33);
  assert.ok(!all.items.some((i) => i.id === 'SKI-01'));
  const we = ok(env.call('catalogue', WE, 'GET'));      // retrait 14, retour 21
  const we2 = ok(env.call('catalogue', WE2, 'GET'));    // retrait 21, retour 28
  const av = (c, id) => c.items.find((i) => i.id === id).available;
  assert.strictEqual(av(we, 'SKI-02'), true);
  assert.strictEqual(av(we2, 'SKI-02'), false);
  assert.strictEqual(av(we, 'SKI-03'), false);
  assert.strictEqual(av(we2, 'SKI-03'), false);
  assert.strictEqual(av(we, 'SKI-04'), true);
  const token = login(env, LEA);
  err(env.call('reservation.create', Object.assign({ token }, WE2, RESA, { items: ['SKI-02'] })), 'indisponible');
});

test('sortie et retour recopiés dans l’onglet Skis ; retour « À réparer » = hors service', () => {
  const env = createEnv(fixtures());
  const lea = login(env, LEA);
  ok(env.call('reservation.create', Object.assign({ token: lea }, WE, RESA)));
  const rows = env.sheets['Réservations']._data;
  assert.strictEqual(rows[1][14].getHours() + ':' + rows[1][14].getMinutes(), '13:30'); // retrait jeudi 13h30
  assert.strictEqual(rows[1][15].getHours() + ':' + rows[1][15].getMinutes(), '17:30'); // retour avant 17h30
  const admin = login(env, ADMIN);
  ok(env.call('admin.update', { token: admin, numero: 'R0001', changes: { status: 'Sortie' } }));
  const ski = () => env.sheets.Skis._data[6];        // SKI-06
  assert.strictEqual(ski()[8], 'Loué');
  assert.strictEqual(ski()[9], 'Léa Martin');
  assert.ok(ski()[10].includes(LEA) && ski()[10].includes('+33 6 12 34 56 78'));
  assert.strictEqual(env.sheets.Chaussures._data[8][9], 'Loué'); // CHA-08
  // la réservation suivante est refusée tant que le matériel n'est pas rentré… sauf si le retour est prévu avant
  const day = ok(env.call('admin.day', { token: admin, date: '2027-01-14' }));
  assert.strictEqual(day.stock.find((s) => s.category === 'skis').out, 1);
  ok(env.call('admin.update', { token: admin, numero: 'R0001', item: 'SKI-06', changes: { status: 'Rendue', returnState: 'À réparer' } }));
  assert.strictEqual(ski()[8], 'Hors service');
  assert.strictEqual(ski()[9], '');
  ok(env.call('admin.update', { token: admin, numero: 'R0001', changes: { status: 'Rendue', returnState: 'Bon' } }));
  assert.strictEqual(env.sheets.Chaussures._data[8][9], 'Disponible');
  assert.strictEqual(ski()[8], 'Hors service');       // reste à réparer
  const c = ok(env.call('catalogue', {}, 'GET'));
  assert.ok(!c.items.some((i) => i.id === 'SKI-06'));
});

test('annonce et contact lus dans Paramètres', () => {
  const f = fixtures();
  f['Paramètres'].splice(9, 0, ['Annonce sur le site', 'Voyage au ski fin janvier : inscriptions sur WhatsApp']);
  const env = createEnv(f);
  const s = ok(env.call('settings', {}, 'GET'));
  assert.strictEqual(s.announcement, 'Voyage au ski fin janvier : inscriptions sur WhatsApp');
  assert.deepStrictEqual(s.slots, [{ day: 4, dayLabel: 'Jeudi', from: '13:30', to: '17:30', forPickup: true, forReturn: true }]);
});

test('une réservation : visible par son auteur, pas par un autre étudiant', () => {
  const env = createEnv(fixtures());
  const lea = login(env, LEA);
  ok(env.call('reservation.create', Object.assign({ token: lea }, WE, RESA)));
  const r = ok(env.call('reservation.get', { token: lea, numero: 'r0001' })).reservation;
  assert.strictEqual(r.numero, 'R0001');
  assert.strictEqual(r.pickupLabel, 'Jeudi 14 janvier');
  assert.deepStrictEqual(r.items.map((i) => i.label), ['Skis Head · 163 cm', 'Chaussures Nordica · Pointure 42-43', 'Bâtons']);
  const hugo = login(env, 'hugo.bernard@etu.unice.fr');
  err(env.call('reservation.get', { token: hugo, numero: 'R0001' }), 'introuvable');
  err(env.call('payment.start', { token: lea, numero: 'R0001' }), 'paiement_off');
});

test('HelloAsso : paiement abandonné puis relancé depuis la confirmation', () => {
  let n = 0;
  const bodies = [];
  const env = createEnv(fixtures(), {
    properties: { HELLOASSO_CLIENT_ID: 'id', HELLOASSO_CLIENT_SECRET: 'secret', HELLOASSO_ORG_SLUG: 'bds-polytech-nice' },
    fetch(url, o) {
      const resp = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
      if (url.endsWith('/oauth2/token')) return resp(200, { access_token: 'tok' });
      if (url.endsWith('/checkout-intents') && o.method === 'post') { bodies.push(JSON.parse(o.payload)); n += 1; return resp(200, { id: 100 + n, redirectUrl: 'https://www.helloasso.com/p/' + (100 + n) }); }
      if (url.endsWith('/checkout-intents/101')) return resp(200, { id: 101 });                       // abandonné
      if (url.endsWith('/checkout-intents/102')) return resp(200, { id: 102, order: { id: 5, payments: [{ amount: 1500, state: 'Authorized' }] } });
      return resp(404, {});
    }
  });
  const token = login(env, LEA);
  const r = ok(env.call('reservation.create', Object.assign({ token }, WE, RESA, { payment: 'helloasso' })));
  assert.ok(r.payment.redirectUrl.endsWith('/101'));
  assert.ok(bodies[0].backUrl.endsWith('confirmation.html?resa=R0001&paiement=annule'));
  assert.deepStrictEqual(bodies[0].payer, { firstName: 'Léa', lastName: 'Martin', email: LEA });
  assert.strictEqual(ok(env.call('payment.check', { token, numero: 'R0001' })).paid, false);
  const again = ok(env.call('payment.start', { token, numero: 'R0001' }));
  assert.ok(again.payment.redirectUrl.endsWith('/102'));
  assert.strictEqual(ok(env.call('payment.check', { token, numero: 'R0001' })).paid, true);
  err(env.call('payment.start', { token, numero: 'R0001' }), 'deja_paye');
});

// ------------------------------------------------------------------ retour du lundi, rendez-vous par WhatsApp
function withMondayReturns() {
  const f = fixtures();
  const p = f['Paramètres'];
  const h = p.findIndex((r) => r[0] === 'Jour');
  p[h] = ['Jour', 'De', 'À', 'Pour'];
  p[h + 1] = ['Jeudi', '13:30', '17:30', 'Retrait et retour'];
  p.splice(h + 2, 0, ['Lundi', '', '18:00', 'Retour seulement']);
  return f;
}

test('retour du lundi : créneau « Retour seulement », le retrait reste le jeudi', () => {
  const env = createEnv(withMondayReturns());
  const s = ok(env.call('settings', {}, 'GET'));
  assert.deepStrictEqual(s.slots, [
    { day: 4, dayLabel: 'Jeudi', from: '13:30', to: '17:30', forPickup: true, forReturn: true },
    { day: 1, dayLabel: 'Lundi', from: '', to: '18:00', forPickup: false, forReturn: true }
  ]);
  // week-end : retrait jeudi 14, retour lundi 18 avant 18 h
  const c = ok(env.call('catalogue', WE, 'GET'));
  assert.strictEqual(c.period.pickup, '2027-01-14');
  assert.strictEqual(c.period.due, '2027-01-18');
  assert.deepStrictEqual(c.period.dueSlot, { from: '', to: '18:00' });
  // un séjour qui commence le mardi se retire le jeudi d'avant, jamais le lundi
  const q = ok(env.call('quote', { start: '2027-01-19', end: '2027-01-20', items: ['SKI-06'] }));
  assert.strictEqual(q.period.pickup, '2027-01-14');
  assert.strictEqual(q.period.due, '2027-01-21');
  // un séjour qui finit le lundi se rend au créneau suivant : jeudi
  const q2 = ok(env.call('quote', { start: '2027-01-16', end: '2027-01-18', items: ['SKI-06'] }));
  assert.strictEqual(q2.period.due, '2027-01-21');

  const token = login(env, LEA);
  ok(env.call('reservation.create', Object.assign({ token }, WE, RESA)));
  const row = env.sheets['Réservations']._data[1];
  const due = row[15];
  assert.strictEqual(Object.prototype.toString.call(due), '[object Date]');   // Date du bac à sable de l'API
  assert.deepStrictEqual([due.getFullYear(), due.getMonth(), due.getDate(), due.getHours(), due.getMinutes()], [2027, 0, 18, 18, 0]);
  const mail = env.events.mails[env.events.mails.length - 1];
  assert.ok(mail.htmlBody.includes('Jeudi 14 janvier, 13h30–17h30'));
  assert.ok(mail.htmlBody.includes('Lundi 18 janvier, avant 18h'));
  // rendu lundi : les mêmes skis repartent pour le week-end suivant
  const lea2 = login(env, 'tom.durand@etu.unice.fr');
  ok(env.call('reservation.create', Object.assign({ token: lea2 }, WE2, RESA, { name: 'Tom Durand' })));
});

test('rendez-vous : numéro WhatsApp obligatoire, mail avec WhatsApp et lien de la communauté', () => {
  const f = fixtures();
  f['Paramètres'].splice(9, 0, ['Communauté WhatsApp (lien d’invitation)', 'https://chat.whatsapp.com/TEST123']);
  const env = createEnv(f);
  assert.strictEqual(ok(env.call('settings', {}, 'GET')).community, 'https://chat.whatsapp.com/TEST123');
  const token = login(env, LEA);
  const rdv = Object.assign({ token, pickup: 'rdv' }, WE, RESA);
  err(env.call('reservation.create', Object.assign({}, rdv, { phone: '' })), 'telephone');
  err(env.call('reservation.create', Object.assign({}, rdv, { phone: '06 12' })), 'telephone');
  err(env.call('reservation.create', Object.assign({}, rdv, { phone: 'appelle-moi' })), 'telephone');
  const r = ok(env.call('reservation.create', Object.assign({}, rdv, { phone: '06 12 34 56 78' })));
  assert.strictEqual(r.reservation.pickupByAppointment, true);
  const mail = env.events.mails[env.events.mails.length - 1];
  assert.ok(mail.htmlBody.includes('t’écrit sur WhatsApp au 06 12 34 56 78'));
  assert.ok(mail.htmlBody.includes('href="https://chat.whatsapp.com/TEST123"'));
  assert.ok(mail.body.includes('https://chat.whatsapp.com/TEST123'));
  // au créneau du jeudi, le téléphone reste facultatif, et le mail ne parle pas de WhatsApp
  ok(env.call('reservation.create', Object.assign({ token }, WE2, RESA, { phone: '' })));
  const mail2 = env.events.mails[env.events.mails.length - 1];
  assert.ok(!mail2.htmlBody.includes('WhatsApp'));
  // un lien qui n'est pas en https est ignoré
  const f2 = fixtures();
  f2['Paramètres'].splice(9, 0, ['Communauté WhatsApp', 'demande à Théo']);
  assert.strictEqual(ok(createEnv(f2).call('settings', {}, 'GET')).community, '');
});

// ------------------------------------------------------------------ annulation par l'étudiant, retours des utilisateurs
test('annulation par l’étudiant : matériel libéré, mails à l’étudiant et aux admins, refusée une fois sorti ou payé', () => {
  const env = createEnv(fixtures());
  const lea = login(env, LEA);
  ok(env.call('reservation.create', Object.assign({ token: lea }, WE, RESA)));
  err(env.call('reservation.cancel', { numero: 'R0001' }), 'session');
  const hugo = login(env, 'hugo.bernard@etu.unice.fr');
  err(env.call('reservation.cancel', { token: hugo, numero: 'R0001' }), 'introuvable');

  const before = env.events.mails.length;
  const r = ok(env.call('reservation.cancel', { token: lea, numero: 'r0001' })).reservation;
  assert.strictEqual(r.status, 'Annulée');
  assert.ok(r.items.every((i) => i.status === 'Annulée'));
  assert.strictEqual(ok(env.call('catalogue', WE, 'GET')).items.find((i) => i.id === 'SKI-06').available, true);
  const mails = env.events.mails.slice(before);
  assert.deepStrictEqual(mails.map((m) => m.to), [LEA, ADMIN]);
  assert.strictEqual(mails[0].subject, 'Réservation R0001 annulée');
  assert.ok(mails[1].subject.startsWith('Annulation de R0001 par Léa'));
  assert.ok(mails[1].htmlBody.includes(LEA) && mails[1].htmlBody.includes('+33 6 12 34 56 78'));
  err(env.call('reservation.cancel', { token: lea, numero: 'R0001' }), 'annulee');

  // matériel sorti : l'étudiant ne peut plus annuler
  ok(env.call('reservation.create', Object.assign({ token: lea }, WE2, RESA)));
  const admin = login(env, ADMIN);
  ok(env.call('admin.update', { token: admin, numero: 'R0002', changes: { status: 'Sortie' } }));
  err(env.call('reservation.cancel', { token: lea, numero: 'R0002' }), 'annulation_impossible');
  // déjà payée : annulation par un admin, qui rembourse
  ok(env.call('reservation.create', Object.assign({ token: lea }, { start: '2027-01-30', end: '2027-01-31' }, RESA)));
  ok(env.call('admin.update', { token: admin, numero: 'R0003', changes: { paid: true } }));
  err(env.call('reservation.cancel', { token: lea, numero: 'R0003' }), 'deja_paye');
  // le mail de confirmation dit qu'on peut annuler soi-même
  const confirm = env.events.mails.filter((m) => m.subject === 'Réservation R0003 confirmée')[0];
  assert.ok(confirm.htmlBody.includes('annuler toi-même dans « Mes réservations »'));
});

test('bouton « Signaler un bug » : onglet Retours créé, ligne écrite, robots et abus filtrés', () => {
  const env = createEnv(fixtures());
  ok(env.call('catalogue', {}, 'GET'));
  assert.ok(env.cache.get('items:v1'));
  assert.strictEqual(env.sheets['Retours'], undefined);
  ok(env.call('feedback', { kind: 'Bug', message: '  Le calendrier\nbugge  ', page: '/location-bds/', device: 'Ordinateur · Edge · Windows' }));
  const data = env.sheets['Retours']._data;
  assert.deepStrictEqual(data[0], ['Date', 'Type', 'Message', 'Page', 'Adresse', 'Appareil', 'Traité']);
  assert.strictEqual(Object.prototype.toString.call(data[1][0]), '[object Date]');
  assert.deepStrictEqual(data[1].slice(1), ['Bug', 'Le calendrier bugge', '/location-bds/', '', 'Ordinateur · Edge · Windows', '']);
  assert.ok(env.cache.get('items:v1'), 'un retour ne vide pas le cache du catalogue');
  assert.strictEqual(env.events.mails.length, 0);

  // connecté : l'adresse vient du jeton ; une formule reste du texte ; type inconnu = Bug
  const lea = login(env, LEA);
  ok(env.call('feedback', { token: lea, kind: 'Idée', message: 'Des photos du matériel ?' }));
  ok(env.call('feedback', { kind: 'autre', message: '=HYPERLINK("http://x")', email: 'pas une adresse' }));
  assert.deepStrictEqual(data.slice(2).map((r) => [r[1], r[2], r[4]]), [['Idée', 'Des photos du matériel ?', LEA], ['Bug', '=HYPERLINK("http://x")', '']]);
  assert.strictEqual(env.events.formulas.length, 0);

  err(env.call('feedback', { message: ' a ' }), 'message');
  ok(env.call('feedback', { message: 'spam de robot', website: 'http://spam' }));
  assert.strictEqual(data.length, 4);
  for (let i = 3; i < 40; i++) ok(env.call('feedback', { message: 'retour ' + i }));
  err(env.call('feedback', { message: 'un de trop' }), 'trop_de_demandes');
  assert.strictEqual(data.length, 41);
});

test('adresses @etu.unice.fr et @etu.univ-cotedazur.fr : un seul compte', () => {
  const f = fixtures();
  const row = f['Paramètres'].find((r) => String(r[0]).startsWith('Emails des admins'));
  row[1] = row[1] + ', chef.pole@etu.univ-cotedazur.fr';
  const env = createEnv(f);
  assert.deepStrictEqual(ok(env.call('settings', {}, 'GET')).linkedDomains, [['etu.univ-cotedazur.fr', 'etu.unice.fr']]);
  const ucaLea = login(env, LEA);                                   // lea.martin@etu.univ-cotedazur.fr
  const uniceLea = login(env, 'lea.martin@etu.unice.fr');
  ok(env.call('reservation.create', Object.assign({ token: ucaLea }, WE, RESA)));
  ok(env.call('reservation.create', Object.assign({ token: uniceLea }, WE2, RESA)));
  // chaque adresse voit les réservations des deux, et peut les ouvrir et les annuler
  const mine = ok(env.call('reservation.mine', { token: uniceLea })).reservations.map((r) => r.numero).sort();
  assert.deepStrictEqual(mine, ['R0001', 'R0002']);
  assert.deepStrictEqual(ok(env.call('reservation.mine', { token: ucaLea })).reservations.map((r) => r.numero).sort(), ['R0001', 'R0002']);
  ok(env.call('reservation.get', { token: uniceLea, numero: 'R0001' }));
  // l'adresse enregistrée reste celle donnée à la réservation
  assert.strictEqual(env.sheets['Réservations']._data[1][3], LEA);
  // la limite de 3 réservations en cours compte les deux adresses
  ok(env.call('reservation.create', Object.assign({ token: uniceLea }, { start: '2027-01-30', end: '2027-01-31' }, RESA)));
  err(env.call('reservation.create', Object.assign({ token: ucaLea }, { start: '2027-02-06', end: '2027-02-07' }, RESA)), 'limite');
  ok(env.call('reservation.cancel', { token: uniceLea, numero: 'R0001' }));
  // une autre personne, même domaine ou presque même nom, ne voit rien
  const other = login(env, 'lea.martin2@etu.unice.fr');
  assert.strictEqual(ok(env.call('reservation.mine', { token: other })).reservations.length, 0);
  err(env.call('reservation.cancel', { token: other, numero: 'R0002' }), 'introuvable');
  // un admin inscrit avec une adresse de l'université l'est aussi avec l'autre
  const chef = login(env, 'chef.pole@etu.unice.fr');
  assert.strictEqual(ok(env.call('me', { token: chef })).isAdmin, true);
  ok(env.call('admin.list', { token: chef }));
});

test('admin : modification complète (étudiant, matériel, prix, dates, retrait, mail), limites une fois sorti', () => {
  const env = createEnv(fixtures());
  const lea = login(env, LEA);
  ok(env.call('reservation.create', Object.assign({ token: lea }, WE, RESA)));                                   // R0001
  const tom = login(env, 'tom.durand@etu.unice.fr');
  ok(env.call('reservation.create', Object.assign({ token: tom }, WE, RESA, { name: 'Tom Durand', items: ['SKI-07', 'CHA-09'] }))); // R0002
  err(env.call('admin.edit', { token: lea, numero: 'R0001', changes: { name: 'X' } }), 'interdit');
  const admin = login(env, ADMIN);
  const edit = (numero, changes) => env.call('admin.edit', { token: admin, numero, changes });

  // étudiant et mesures, sur toutes les lignes
  let r = ok(edit('R0001', { name: 'Léa Martin-Dupont', email: 'lea.martin@etu.unice.fr', phone: '06 99 99 99 99', height: 170, weight: 61, level: 'Confirmé' })).reservation;
  assert.strictEqual(r.items.length, 3);
  const rows = () => env.sheets['Réservations']._data.filter((x) => x[0] === 'R0001');
  assert.ok(rows().every((x) => x[2] === 'Léa Martin-Dupont' && x[3] === 'lea.martin@etu.unice.fr' && x[4] === '06 99 99 99 99' && x[5] === 170 && x[6] === 61 && x[7] === 'Confirmé'));
  err(edit('R0001', { email: 'pas-une-adresse' }), 'email');
  err(edit('R0001', { height: 40 }), 'taille');

  // matériel : un article remplacé, un ajouté offert, un prix modifié à la main
  const q = ok(env.call('quote', Object.assign({ items: ['SKI-05'] }, WE)));
  r = ok(edit('R0001', { items: [{ id: 'SKI-05' }, { id: 'CHA-08', price: 3 }, { id: 'BAT-01', price: 0 }, { id: 'CAS-01', price: 0 }] })).reservation;
  assert.deepStrictEqual(r.items.map((i) => i.id).sort(), ['BAT-01', 'CAS-01', 'CHA-08', 'SKI-05']);
  assert.strictEqual(r.total, q.lines[0].price + 3);
  assert.strictEqual(rows().length, 4);
  assert.ok(!env.sheets['Réservations']._data.some((x) => x[0] === 'R0001' && x[8] === 'SKI-06'), 'ligne de SKI-06 supprimée');
  assert.strictEqual(Object.prototype.toString.call(rows().find((x) => x[8] === 'CAS-01')[1]), '[object Date]', 'date de création reprise');
  // un article pris par une autre réservation sur ces dates est refusé
  const e = err(edit('R0001', { items: [{ id: 'SKI-07' }, { id: 'CHA-08' }] }), 'indisponible');
  assert.deepStrictEqual(e.details.items, ['SKI-07']);
  err(edit('R0001', { items: [] }), 'panier');

  // dates : le matériel se libère sur l'ancien week-end et se bloque sur le nouveau
  ok(edit('R0001', Object.assign({}, WE2)));
  assert.strictEqual(ok(env.call('catalogue', WE, 'GET')).items.find((i) => i.id === 'SKI-05').available, true);
  assert.strictEqual(ok(env.call('catalogue', WE2, 'GET')).items.find((i) => i.id === 'SKI-05').available, false);
  assert.ok(rows().every((x) => Object.prototype.toString.call(x[10]) === '[object Date]' && x[10].getDate() === 23));

  // retrait sur rendez-vous puis au créneau : le marqueur des remarques suit
  r = ok(edit('R0001', { pickup: 'rdv', notes: 'Passe après 18 h' })).reservation;
  assert.strictEqual(r.pickupByAppointment, true);
  assert.strictEqual(rows()[0][21], 'Retrait sur rendez-vous · Passe après 18 h');
  r = ok(edit('R0001', { pickup: 'creneau', notes: 'Retrait sur rendez-vous · Passe après 18 h' })).reservation;
  assert.strictEqual(r.pickupByAppointment, false);
  assert.strictEqual(rows()[0][21], 'Passe après 18 h');

  // récapitulatif par mail seulement si demandé
  const before = env.events.mails.length;
  ok(edit('R0001', { notes: 'Passe après 18 h' }));
  assert.strictEqual(env.events.mails.length, before);
  assert.strictEqual(ok(edit('R0001', { notify: true })).mailed, true);
  const mail = env.events.mails[env.events.mails.length - 1];
  assert.deepStrictEqual([mail.to, mail.subject], ['lea.martin@etu.unice.fr', 'Réservation R0001 mise à jour']);

  // matériel sorti : infos modifiables, mais plus les dates ni le matériel
  ok(env.call('admin.update', { token: admin, numero: 'R0002', changes: { status: 'Sortie' } }));
  ok(edit('R0002', { phone: '07 11 22 33 44', weight: 80 }));
  err(edit('R0002', Object.assign({}, WE2)), 'modif');
  err(edit('R0002', { items: [{ id: 'SKI-07' }] }), 'modif');
  // annulée : plus modifiable
  ok(env.call('admin.update', { token: admin, numero: 'R0001', changes: { status: 'Annulée' } }));
  err(edit('R0001', { name: 'Léa' }), 'modif');
  err(edit('R9999', { name: 'Personne' }), 'introuvable');
});

// ------------------------------------------------------------------ budget
function withBudget() {
  const fx = fixtures();
  fx['Paramètres'].push([], ['Budget de départ · matériel ski (€)', '290'], ['Budget de départ · matériel commun (€)', '115', 'rando, bivouac : répartition à décider']);
  fx['Ventes'] = [['Date', 'Article', 'Prix', 'Paiement', 'Remarques', '', 'Total des ventes'], ['07/12/2026', 'Vieux skis', '10€', '', 'Hors inventaire', '', '10€']];
  return fx;
}
const todayYmd = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

test('budget : départ de Paramètres, locations encaissées et à encaisser, ventes, achats faits et prévus', () => {
  const env = createEnv(withBudget());
  assert.strictEqual(ok(env.call('settings', {}, 'GET')).budget, undefined); // jamais dans les réglages publics
  const lea = login(env, LEA);
  const hugo = login(env, 'hugo.bernard@etu.unice.fr');
  ok(env.call('reservation.create', Object.assign({ token: lea }, WE, RESA)));                                     // R0001 : 15 €
  ok(env.call('reservation.create', Object.assign({ token: hugo }, WE, RESA, { name: 'Hugo Bernard', items: ['SKI-09', 'CHA-10', 'CAS-01'] }))); // R0002 : 26 €
  ok(env.call('reservation.create', Object.assign({ token: hugo }, WE2, RESA, { name: 'Hugo Bernard', items: ['SKI-04'] })));                      // R0003, annulée
  const admin = login(env, ADMIN);
  ok(env.call('admin.update', { token: admin, numero: 'R0001', changes: { paid: true } }));
  ok(env.call('admin.update', { token: admin, numero: 'R0003', changes: { status: 'Annulée' } }));
  const budget = () => ok(env.call('admin.budget', { token: admin }));

  let b = budget();
  assert.deepStrictEqual(b.sources, [
    { label: 'Matériel ski', amount: 290, note: '' },
    { label: 'Matériel commun', amount: 115, note: 'rando, bivouac : répartition à décider' }]);
  assert.strictEqual(b.start, 405);
  assert.deepStrictEqual([b.rentals.cashed, b.rentals.cashedCount, b.rentals.toCash, b.rentals.toCashCount], [15, 1, 26, 1]);
  assert.deepStrictEqual(b.rentals.toCashList.map((r) => [r.numero, r.amount]), [['R0002', 26]]);
  assert.deepStrictEqual([b.sales.total, b.sales.count, b.sales.list[0].date], [10, 1, '2026-12-07']);
  assert.deepStrictEqual([b.purchases.length, b.spent, b.planned, b.available, b.net, b.forecast], [0, 0, 0, 430, 430, 456]);
  assert.ok(!env.sheets['Dépenses'], 'l’onglet Dépenses n’est créé qu’au premier achat');

  // achat prévu : onglet créé avec ses titres, sa liste de statuts et le format des prix
  const buy = (changes, id) => env.call('admin.purchase', { token: admin, id, changes });
  let x = ok(buy({ name: 'Fart universel', unitPrice: '12,50', qty: 2, url: 'https://www.glisshop.com/fart.html', image: 'https://img.glisshop.com/fart.jpg', details: 'Pour les 11 paires' })).purchase;
  assert.deepStrictEqual([x.id, x.status, x.unitPrice, x.qty, x.total, x.shop, x.date], ['A001', 'Prévu', 12.5, 2, 25, 'glisshop.com', null]);
  const sheet = env.sheets['Dépenses']._data;
  assert.deepStrictEqual(sheet[0], ['N°', 'Ajouté le', 'Article', 'Statut', 'Prix unitaire', 'Quantité', "Date d'achat", 'Boutique', 'Lien', 'Image', 'Détails', 'Ajouté par']);
  assert.strictEqual(sheet[1][11], ADMIN);
  assert.ok(env.events.formats.some((f) => f.validation && f.validation.list.join() === 'Prévu,Acheté,Abandonné'));

  // dépense déjà faite (remboursement) : date du jour par défaut
  x = ok(buy({ name: 'Remboursement snow R0011', unitPrice: 10, status: 'Acheté' })).purchase;
  assert.deepStrictEqual([x.id, x.status, x.date], ['A002', 'Acheté', todayYmd()]);
  b = budget();
  assert.deepStrictEqual([b.spent, b.planned, b.available, b.net, b.forecast], [10, 25, 420, 395, 421]);

  // l'achat prévu est fait, au vrai prix et à sa date ; le remboursement est abandonné
  x = ok(buy({ status: 'Acheté', unitPrice: 11, date: '2026-12-20' }, 'A001')).purchase;
  assert.deepStrictEqual([x.status, x.total, x.date, x.name, x.qty], ['Acheté', 22, '2026-12-20', 'Fart universel', 2]);
  ok(buy({ status: 'Abandonné' }, 'A002'));
  b = budget();
  assert.deepStrictEqual([b.spent, b.planned, b.available, b.net], [22, 0, 408, 408]);
  assert.strictEqual(b.purchases.find((p) => p.id === 'A002').status, 'Abandonné');

  // ligne ajoutée à la main sans N° ni statut : prévue, modifiable par son numéro de ligne, qui reçoit alors un N°
  sheet.push(['', '', 'Casque Wed’ze', '', '25', '', '', '', '', '', '', '']);
  b = budget();
  const hand = b.purchases.find((p) => p.name === 'Casque Wed’ze');
  assert.deepStrictEqual([hand.id, hand.status, hand.total], ['#4', 'Prévu', 25]);
  assert.strictEqual(b.planned, 25);
  x = ok(buy({ status: 'Acheté' }, '#4')).purchase;
  assert.deepStrictEqual([x.id, x.status, x.date], ['A003', 'Acheté', todayYmd()]);

  // champs refusés, achat inconnu, accès
  err(buy({ name: ' ', unitPrice: 5 }), 'article');
  err(buy({ name: 'Bâtons', unitPrice: 'gratuit' }), 'prix');
  err(buy({ name: 'Bâtons', unitPrice: 5, qty: 0 }), 'quantite');
  err(buy({ name: 'Bâtons', unitPrice: 5, url: 'ftp://exemple.fr' }), 'lien');
  err(buy({ name: 'Bâtons', unitPrice: 5, status: 'Perdu' }), 'statut');
  err(buy({ status: 'Acheté' }, 'A999'), 'introuvable');
  err(env.call('admin.budget', { token: lea }), 'interdit');
  err(env.call('admin.purchase', { changes: { name: 'X', unitPrice: 1 } }), 'session');
});

test('budget : sans lignes de budget ni onglet Ventes, tout part de zéro', () => {
  const env = createEnv(fixtures());
  const admin = login(env, ADMIN);
  const b = ok(env.call('admin.budget', { token: admin }));
  assert.deepStrictEqual([b.sources.length, b.start, b.sales.total, b.available, b.net], [0, 0, 0, 0, 0]);
});

test('lien d’un article : nom, image, prix et boutique lus dans la page ; site bloqué ou vide', () => {
  const pages = {
    'https://www.decathlon.fr/p/ski-boost-500': '<html><head><title>Skis Boost 500 | Decathlon</title>' +
      '<meta property="og:site_name" content="Decathlon"><meta property="og:title" content="Skis Boost 500 | Decathlon"><meta property="og:image" content="/media/og.jpg">' +
      '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BreadcrumbList"},{"@type":"Product","name":"Ski alpin homme avec fixations &amp; Boost 500",' +
      '"image":["https://cdn.decathlon.fr/a.jpg","https://cdn.decathlon.fr/b.jpg"],"description":"<p>Ski polyvalent pour progresser</p>","offers":{"@type":"Offer","price":"249.99","priceCurrency":"EUR"}}]}</script></head><body></body></html>',
    // le faux « produit » au nom de la boutique (étoiles d'avis) est ignoré : on garde l'Open Graph de la page
    'https://www.glisshop.com/fart.html': '<html><head><script type="application/ld+json">{"@type":"Product","name":"Glisshop","aggregateRating":{"@type":"AggregateRating","ratingValue":"4.8"}}</script>' +
      '<meta property="og:title" content="Fart Holmenkol Ultramix &#8211; 150 g - Glisshop">' +
      "<meta content='Glisshop' property='og:site_name'><meta property=\"og:image\" content=\"//img.glisshop.com/fart.jpg\">" +
      '<meta property="product:price:amount" content="19,90"><meta property="product:price:currency" content="EUR"><meta name="description" content="Fart universel"></head></html>',
    'https://boutique.exemple.fr/casque': '<html><head><title>Casque &eacute;cole</title></head><body><span itemprop="price" content="1.299,00">1 299 €</span></body></html>',
    // ProductGroup (une variante par taille) : photo et prix dans les variantes
    'https://www.glisshop.com/semelles': '<script type="application/ld+json">{"@type":"ProductGroup","name":"Semelle Sidas Walk Traction","hasVariant":[' +
      '{"@type":"Product","name":"Taille S","image":"https://img.glisshop.com/s.jpeg","offers":{"@type":"Offer","price":16.9,"priceCurrency":"EUR"}}]}</script>',
    'https://vide.exemple.fr/page': '<html><body>Chargement…</body></html>'
  };
  const env = createEnv(fixtures(), {
    fetch(url) {
      if (url.indexOf('bloque') >= 0) return { getResponseCode: () => 403, getContentText: () => 'Access denied' };
      return { getResponseCode: () => 200, getContentText: () => pages[url] || '' };
    }
  });
  const admin = login(env, ADMIN);
  const info = (url) => env.call('admin.linkInfo', { token: admin, url });
  let i = ok(info('https://www.decathlon.fr/p/ski-boost-500'));
  assert.deepStrictEqual([i.name, i.image, i.price, i.currency, i.shop, i.description],
    ['Ski alpin homme avec fixations & Boost 500', 'https://cdn.decathlon.fr/a.jpg', 249.99, 'EUR', 'Decathlon', 'Ski polyvalent pour progresser']);
  i = ok(info('https://www.glisshop.com/fart.html'));
  assert.deepStrictEqual([i.name, i.image, i.price, i.shop, i.description], ['Fart Holmenkol Ultramix – 150 g', 'https://img.glisshop.com/fart.jpg', 19.9, 'Glisshop', 'Fart universel']);
  i = ok(info('https://boutique.exemple.fr/casque'));
  assert.deepStrictEqual([i.name, i.image, i.price, i.shop], ['Casque école', '', 1299, 'boutique.exemple.fr']);
  i = ok(info('https://www.glisshop.com/semelles'));
  assert.deepStrictEqual([i.name, i.image, i.price, i.shop], ['Semelle Sidas Walk Traction', 'https://img.glisshop.com/s.jpeg', 16.9, 'glisshop.com']);
  err(info('https://bloque.exemple.fr/x'), 'lien_bloque');
  err(info('https://vide.exemple.fr/page'), 'lien_vide');
  err(info('pas un lien'), 'lien');
  err(env.call('admin.linkInfo', { token: login(env, LEA), url: 'https://www.decathlon.fr/p/ski-boost-500' }), 'interdit');
  assert.strictEqual(env.events.fetches.length, 6); // ni le mauvais lien ni l'étudiant ne déclenchent d'appel
});

// ------------------------------------------------------------------ fermeture du local
test('local fermé (vacances) : pas de location ces jours-là, retour repoussé après, un admin peut quand même prêter', () => {
  const fx = fixtures();
  fx['Paramètres'].push([], ['Local fermé (vacances)', 'du 18/01/2027 au 24/01/2027']);
  const env = createEnv(fx);
  const s = ok(env.call('settings', {}, 'GET'));
  assert.deepStrictEqual(s.closures, [{ from: '2027-01-18', to: '2027-01-24', label: 'du lundi 18 janvier au dimanche 24 janvier' }]);

  // week-end juste avant : retrait le jeudi 14, retour repoussé au premier jeudi ouvert (le 21 est fermé)
  let c = ok(env.call('catalogue', WE, 'GET'));
  assert.deepStrictEqual([c.period.pickup, c.period.due], ['2027-01-14', '2027-01-28']);
  // week-end pendant la fermeture : refusé, avec la date de réouverture
  const e = err(env.call('catalogue', WE2, 'GET'), 'ferme');
  assert.ok(/fermé du lundi 18 janvier au dimanche 24 janvier/.test(e.message) && /à partir du lundi 25 janvier/.test(e.message), e.message);
  // une période qui chevauche la fermeture aussi
  err(env.call('quote', { start: '2027-01-16', end: '2027-01-19', items: ['SKI-06'] }), 'ferme');
  const lea = login(env, LEA);
  err(env.call('reservation.create', Object.assign({ token: lea }, WE2, RESA)), 'ferme');
  // après la fermeture : de nouveau possible
  c = ok(env.call('catalogue', { start: '2027-01-30', end: '2027-01-31' }, 'GET'));
  assert.deepStrictEqual([c.period.pickup, c.period.due], ['2027-01-28', '2027-02-04']);

  // l'admin peut prêter pendant la fermeture (arrangement à la main)
  const admin = login(env, ADMIN);
  const r = ok(env.call('admin.create', Object.assign({ token: admin, email: 'hugo.bernard@etu.unice.fr' }, WE2, RESA, { name: 'Hugo Bernard' }))).reservation;
  assert.strictEqual(r.due, '2027-01-28');
});

// ------------------------------------------------------------------ bilan
const failed = results.filter((r) => r[0] !== 'ok');
results.forEach((r) => console.log((r[0] === 'ok' ? '  ✓ ' : '  ✗ ') + r[1] + (r[2] ? '\n      ' + r[2] : '')));
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' tests réussis');
process.exit(failed.length ? 1 : 0);
