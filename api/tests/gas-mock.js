'use strict';
/**
 * Simulation minimale des services Apps Script utilisés par Code.gs,
 * pour tester l'API en local avec Node (aucun accès réseau).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function toSigned(buf) { return Array.from(buf).map((b) => (b > 127 ? b - 256 : b)); }
function toBuf(bytes) { return Buffer.from(bytes.map((b) => b & 0xff)); }

function formatDate(date, tz, pattern) {
  const parts = {};
  new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(date).forEach((p) => { parts[p.type] = p.value; });
  if (parts.hour === '24') parts.hour = '00';
  return pattern
    .replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day)
    .replace('HH', parts.hour).replace('mm', parts.minute).replace('ss', parts.second);
}

function makeSheet(name, rows, events) {
  const data = rows.map((r) => r.slice());
  const empty = (v) => v === '' || v === null || v === undefined;
  const lastRow = () => {
    for (let i = data.length - 1; i >= 0; i--) if (data[i].some((v) => !empty(v))) return i + 1;
    return 0;
  };
  const width = () => Math.max(0, ...data.slice(0, lastRow()).map((r) => r.length));
  const display = (v) => (v instanceof Object && typeof v.getTime === 'function' ? formatDate(v, 'Europe/Paris', 'dd/MM/yyyy') : String(v === null || v === undefined ? '' : v));
  const store = (v) => {
    if (typeof v === 'string' && v.startsWith('=')) { events.formulas.push({ sheet: name, value: v }); return v; }
    if (typeof v === 'string' && v.startsWith("'")) return v.slice(1);
    return v; // les objets Date gardent leur référence (même « royaume » que Code.gs)
  };
  return {
    getName: () => name,
    getLastRow: lastRow,
    deleteRow(n) {
      if (!Number.isInteger(n) || n < 1 || n > data.length) throw new Error('deleteRow : ligne hors limites ' + n);
      data.splice(n - 1, 1);
    },
    getDataRange() {
      const lr = lastRow();
      const w = width();
      const pad = (r) => { const x = r.slice(); while (x.length < w) x.push(''); return x; };
      return {
        getValues: () => data.slice(0, lr).map(pad),
        getDisplayValues: () => data.slice(0, lr).map((r) => pad(r).map(display))
      };
    },
    getRange(row, col, nr = 1, nc = 1) {
      return {
        setValues(vals) {
          if (vals.length !== nr || vals.some((r) => r.length !== nc)) throw new Error('setValues : dimensions incorrectes');
          for (let i = 0; i < nr; i++) {
            while (data.length < row + i) data.push([]);
            const r = data[row - 1 + i];
            for (let j = 0; j < nc; j++) {
              while (r.length < col + j) r.push('');
              r[col - 1 + j] = store(vals[i][j]);
            }
          }
        },
        setValue(v) { this.setValues([[v]]); },
        getValues() { return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => ((data[row - 1 + i] || [])[col - 1 + j]) ?? '')); },
        // mise en forme : sans effet sur les valeurs, gardée pour vérifier qu'elle est demandée
        setFontWeight(w) { events.formats.push({ sheet: name, row, col, fontWeight: w }); return this; },
        setNumberFormat(f) { events.formats.push({ sheet: name, row, col, numberFormat: f }); return this; },
        setDataValidation(v) { events.formats.push({ sheet: name, row, col, validation: v }); return this; }
      };
    },
    setFrozenRows(n) { events.formats.push({ sheet: name, frozenRows: n }); },
    _data: data
  };
}

function createEnv(fixtures, opts = {}) {
  const events = { mails: [], formulas: [], fetches: [], triggers: [], formats: [] };
  const sheets = {};
  Object.keys(fixtures).forEach((n) => { sheets[n] = makeSheet(n, fixtures[n], events); });
  const book = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet(n) { if (sheets[n]) throw new Error('Onglet déjà présent : ' + n); return (sheets[n] = makeSheet(n, [], events)); },
    getUrl: () => 'https://docs.google.com/spreadsheets/d/TEST/edit'
  };

  const cacheStore = new Map();
  const cache = {
    get(k) { const e = cacheStore.get(k); if (!e) return null; if (e.exp < Date.now()) { cacheStore.delete(k); return null; } return e.v; },
    put(k, v, ttl = 600) {
      if (ttl > 21600) throw new Error('CacheService : expiration > 21600 s');
      if (typeof v !== 'string') throw new Error('CacheService : valeur non texte');
      if (v.length > 100000) throw new Error('CacheService : valeur trop grande');
      cacheStore.set(k, { v, exp: Date.now() + ttl * 1000 });
    },
    remove(k) { cacheStore.delete(k); },
    removeAll(keys) { keys.forEach((k) => cacheStore.delete(k)); }
  };
  const propStore = Object.assign({}, opts.properties || {});
  const props = {
    getProperty: (k) => (k in propStore ? propStore[k] : null),
    setProperty: (k, v) => { propStore[k] = String(v); return props; },
    getProperties: () => Object.assign({}, propStore),
    deleteProperty: (k) => { delete propStore[k]; return props; }
  };

  const sandbox = {
    console: { log() {}, error: (...a) => events.errors ? events.errors.push(a.join(' ')) : (events.errors = [a.join(' ')]) },
    Logger: { log() {} },
    SpreadsheetApp: {
      openById: () => book,
      flush() {},
      newDataValidation() {
        const rule = { list: null, allowInvalid: true };
        const b = {
          requireValueInList(list) { rule.list = list.slice(); return b; },
          setAllowInvalid(v) { rule.allowInvalid = v; return b; },
          build: () => rule
        };
        return b;
      }
    },
    CacheService: { getScriptCache: () => cache },
    PropertiesService: { getScriptProperties: () => props },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {}, tryLock: () => true }) },
    MailApp: {
      sendEmail(o) { events.mails.push(o); },
      getRemainingDailyQuota: () => (opts.mailQuota === undefined ? 100 : opts.mailQuota)
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(s) { return { content: s, setMimeType() { return this; } }; }
    },
    UrlFetchApp: {
      fetch(url, o) {
        events.fetches.push({ url, o });
        if (opts.fetch) return opts.fetch(url, o);
        throw new Error('Pas de réseau dans les tests');
      }
    },
    ScriptApp: {
      getProjectTriggers: () => [],
      deleteTrigger() {},
      newTrigger(fn) {
        const t = {
          timeBased: () => t, everyDays: () => t, everyMinutes: () => t, atHour: () => t, inTimezone: () => t,
          forSpreadsheet: () => t, onEdit: () => t, onChange: () => t,
          create: () => { events.triggers.push(fn); return t; }
        };
        return t;
      }
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      formatDate,
      getUuid: () => crypto.randomUUID(),
      computeDigest: (alg, s) => toSigned(crypto.createHash(alg).update(Buffer.from(String(s), 'utf8')).digest()),
      computeHmacSha256Signature: (v, k) => toSigned(crypto.createHmac('sha256', Buffer.from(String(k), 'utf8')).update(Buffer.from(String(v), 'utf8')).digest()),
      base64EncodeWebSafe(data) {
        const buf = Array.isArray(data) ? toBuf(data) : Buffer.from(String(data), 'utf8');
        return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
      },
      base64DecodeWebSafe(s) {
        if (String(s).length % 4 !== 0) throw new Error('base64 : remplissage manquant');
        return toSigned(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
      },
      newBlob: (bytes) => ({ getDataAsString: () => toBuf(bytes).toString('utf8') })
    }
  };
  const ctx = vm.createContext(sandbox);
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  vm.runInContext(code, ctx, { filename: 'Code.gs' });

  function call(action, params = {}, method = 'POST') {
    const out = method === 'GET'
      ? ctx.doGet({ parameter: Object.assign({ action }, params) })
      : ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ action }, params)) } });
    return JSON.parse(out.content);
  }
  return { ctx, call, events, sheets, cache, props: propStore };
}

module.exports = { createEnv };
