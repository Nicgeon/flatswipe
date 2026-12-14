/**
 * ll-extension.js – Kleinanzeigen-Chat über die Flatswipe-Browser-Erweiterung (Vermieter-Bereich)
 *
 * Die Erweiterung läuft im eigenen Browser des Vermieters, in dem er ganz normal bei Kleinanzeigen
 * angemeldet ist. Sie holt neue Nachrichten und schickt sie hierher (/api/ext/sync), und sie
 * verschickt, was in Flatswipe auf Versand wartet (/api/ext/outbox). Flatswipe selbst spricht nie
 * mit Kleinanzeigen – keine Zugangsdaten auf dem Server, kein Server-Browser.
 *
 * Koppeln: In Flatswipe entsteht ein Kopplungsschlüssel (Adresse + Einmal-Code, 10 Min. gültig).
 * Die Erweiterung tauscht ihn gegen ein Geräte-Token (gespeichert wird nur dessen SHA-256).
 * /api/ext/* nimmt nur dieses Token (Authorization: Bearer …), keine Cookies – deshalb ist CORS
 * hier offen, und ein fremde Seite kann damit nichts anfangen.
 *
 * Diagnose: Die Erweiterung zeichnet auf, welche Anfragen die Kleinanzeigen-Nachrichtenseite selbst
 * macht – nur Adressen ohne IDs, Feldnamen und Typen. Der Server prüft das noch einmal und lässt
 * nur Aufbau-Angaben durch.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { zipDir } = require('./zip');
const EXT_DIR = path.join(__dirname, '..', 'extension');

const PAIR_TTL_MS = 10 * 60 * 1000;
const SYNC_INTERVAL_MIN = 5;
const STALE_SENDING_MS = 15 * 60 * 1000;
const MAX_DEVICES = 5;
// Was eine Erweiterung kann (meldet sie selbst): sync = Nachrichten abholen, send = Antworten senden
const CAPS = ['sync', 'send'];
const capsOf = v => (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim()).filter(x => CAPS.includes(x)).join(',');
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');

function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ll_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT DEFAULT '', token_hash TEXT NOT NULL UNIQUE,
      version TEXT DEFAULT '', created_at DATETIME DEFAULT CURRENT_TIMESTAMP, last_seen DATETIME
    );
  `);
  for (const sql of ['ALTER TABLE ll_messages ADD COLUMN claimed_at DATETIME', "ALTER TABLE ll_messages ADD COLUMN error TEXT DEFAULT ''",
                     "ALTER TABLE ll_devices ADD COLUMN caps TEXT DEFAULT ''"]) {
    try { db.run(sql); } catch (_) {}
  }
  // Früherer Server-Browser: gespeicherte Passwörter/Sitzungen endgültig löschen
  try { db.run("UPDATE ll_connections SET password_enc=NULL, state_enc=NULL, status='disconnected' WHERE password_enc IS NOT NULL OR state_enc IS NOT NULL"); } catch (_) {}
}

// ── Diagnose prüfen: nur Aufbau (Typnamen), keine Werte ─────────
const TYPES = new Set(['string', 'number', 'boolean', 'null', 'object', 'array', 'leer', 'unbekannt', 'kein JSON', 'Text', 'Formular']);
const cleanKey = k => {
  k = String(k).slice(0, 60);
  return /@|\d{5,}|^[0-9a-f-]{12,}$/i.test(k) ? ':key' : k;
};
function cleanShape(v, depth = 0) {
  if (depth > 6) return '…';
  if (typeof v === 'string') return TYPES.has(v) ? v : 'string';
  if (typeof v === 'number') return Math.min(Math.max(0, Math.round(v)), 100000);      // nur Listenlängen
  if (Array.isArray(v)) return v.slice(0, 3).map(x => cleanShape(x, depth + 1));
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).slice(0, 60)) out[cleanKey(k)] = cleanShape(v[k], depth + 1);
    return out;
  }
  return 'unbekannt';
}
// Zeitangaben der Erweiterung (ISO, auch mit Zeitzone) → UTC "YYYY-MM-DD HH:MM:SS"
function toDbTime(v) {
  if (!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d/.test(v)) return null;
  const hasZone = /(Z|[+-]\d\d:?\d\d)$/.test(v);
  const t = Date.parse(hasZone ? v.replace(' ', 'T') : v.replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) : null;
}
// Pfadsegment, das wie eine Kennung aussieht (lange Zahl, lange Zeichenfolge mit Ziffern, z. B. "k7m:4npqrs:8tuv9wx1")
const idSeg = seg => /\d{4,}/.test(seg) || (/\d/.test(seg) && seg.length >= 8 && /^[\w:.~-]+$/.test(seg) && !/\.(json|html?)$/i.test(seg));

function cleanUrl(u) {
  // Pfadsegmente mit IDs/Zahlen/E-Mails ersetzen, Werte in der Query entfernen
  const s = String(u || '').slice(0, 400);
  const [path, query = ''] = s.split('?');
  const p = path.split('/').map(seg => /@/.test(seg) ? ':email' : idSeg(seg) ? ':id' : seg).join('/');
  const q = query ? query.split('&').map(kv => cleanKey(kv.split('=')[0])).filter(Boolean).join('&') : '';
  return q ? `${p}?${q}` : p;
}
// Werte nur für harmlose Angaben (Client-Kennung, Formate, Seiten-/Schalter-Parameter) – gleiche Regeln wie in der Erweiterung
const VALUE_KEYS = /^\??(x-ecg-user-agent|accept|content-type|x-requested-with|page|size|include|contentWarnings|warnPhoneNumber|warnEmail|warnBankDetails|v|action|source)$/i;
function cleanValues(v) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  for (const k of Object.keys(v).slice(0, 20)) {
    const val = v[k];
    if (VALUE_KEYS.test(k) && typeof val === 'string' && /^[A-Za-z0-9._,:/ ;=+-]{1,80}$/.test(val) && !/\d{5,}/.test(val)) out[k] = val;
  }
  return out;
}

// Zähler der Erweiterung (nur Zahlen): lief das Seitenskript, was hat es gesehen
const STAT_KEYS = ['aktiv', 'fetch', 'xhr', 'ws', 'geladen', 'uebersprungen', 'adresse_als_objekt', 'worker', 'service_worker'];

function cleanDiagnose(b) {
  const caps = Array.isArray(b.captures) ? b.captures.slice(0, 150) : [];
  const stats = {};
  if (b.stats && typeof b.stats === 'object') {
    for (const k of STAT_KEYS) if (Number.isFinite(b.stats[k])) stats[k] = Math.min(Math.max(0, Math.round(b.stats[k])), 1e6);
  }
  return {
    at: new Date().toISOString(),
    version: String(b.version || '').slice(0, 20),
    pages: (Array.isArray(b.pages) ? b.pages : []).slice(0, 20).map(cleanUrl),
    captures: caps.map(c => ({
      kind: ['xhr', 'ws', 'res', 'cookie'].includes(c.kind) ? c.kind : 'fetch',
      method: String(c.method || 'GET').toUpperCase().replace(/[^A-Z-]/g, '').slice(0, 16),
      url: cleanUrl(c.url),
      status: Number.isInteger(c.status) ? c.status : 0,
      count: Number.isInteger(c.count) ? Math.min(c.count, 9999) : 1,
      reqHeaders: (Array.isArray(c.reqHeaders) ? c.reqHeaders : []).slice(0, 30).map(h => String(h).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 60)),
      ...(c.auth && typeof c.auth === 'object' ? { auth: {
        scheme: /^[A-Za-z]{1,12}$/.test(c.auth.scheme) ? c.auth.scheme : '',
        shape: c.auth.shape === 'jwt' ? 'jwt' : 'opaque',
        len: Number.isFinite(c.auth.len) ? Math.min(Math.max(0, Math.round(c.auth.len / 50) * 50), 5000) : 0 } } : {}),
      values: cleanValues(c.values),
      credentials: c.credentials === 'include' || c.credentials === 'same-origin' || c.credentials === 'omit' ? c.credentials : '',
      resHeaders: (Array.isArray(c.resHeaders) ? c.resHeaders : []).slice(0, 40).map(h => String(h).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 60)),
      reqType: String(c.reqType || '').slice(0, 40),
      req: cleanShape(c.req ?? 'leer'),
      resType: String(c.resType || '').slice(0, 40),
      res: cleanShape(c.res ?? 'leer'),
    })),
    dom: (Array.isArray(b.dom) ? b.dom : []).slice(0, 80).map(cleanKey),
    stats,
  };
}

function routes(app, ll, { dbAll, dbGet, dbRun, saveDb, guard, pairLimiter }) {
  const pairCodes = new Map();   // code → { uid, exp }
  const conn = uid => dbGet("SELECT * FROM ll_connections WHERE user_id=? AND kind='kleinanzeigen'", [uid]);
  const setConn = (uid, fields) => {
    if (!conn(uid)) dbRun("INSERT INTO ll_connections (user_id, kind) VALUES (?, 'kleinanzeigen')", [uid]);
    const keys = Object.keys(fields);
    dbRun(`UPDATE ll_connections SET ${keys.map(k => `${k}=?`).join(', ')}, updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND kind='kleinanzeigen'`,
      [...keys.map(k => fields[k]), uid]);
  };
  const devicesOf = uid => dbAll('SELECT id, name, version, caps, created_at, last_seen FROM ll_devices WHERE user_id=? ORDER BY created_at', [uid])
    .map(d => ({ ...d, caps: d.caps ? d.caps.split(',') : [] }));
  const view = uid => {
    const c = conn(uid), devices = devicesOf(uid);
    return { status: devices.length ? 'connected' : 'disconnected', account: c?.account || '', last_sync: c?.last_sync || null,
             last_error: c?.last_error || '', diagnose: c?.diagnose_json ? JSON.parse(c.diagnose_json) : null, devices, interval_min: SYNC_INTERVAL_MIN,
             can_sync: devices.some(d => d.caps.includes('sync')), can_send: devices.some(d => d.caps.includes('send')) };
  };
  // Hängengebliebene Sendungen (Erweiterung hat sich nicht zurückgemeldet) → fehlgeschlagen, nie doppelt senden
  const expireSending = uid => dbRun(`UPDATE ll_messages SET status='failed', error='Keine Rückmeldung der Erweiterung – bitte prüfen, ob die Nachricht bei Kleinanzeigen angekommen ist'
    WHERE status='sending' AND COALESCE(via,'ext')='ext' AND claimed_at < datetime('now', ?) AND contact_id IN (SELECT id FROM ll_contacts WHERE user_id=?)`, [`-${STALE_SENDING_MS / 1000} seconds`, uid]);

  // ── In Flatswipe (Sitzung) ──
  app.get('/api/ll/ka', guard, (req, res) => res.json({ connection: view(req.session.userId) }));

  app.post('/api/ll/ka/pair-code', guard, (req, res) => {
    const uid = req.session.userId;
    if (devicesOf(uid).length >= MAX_DEVICES) return res.status(400).json({ error: `Höchstens ${MAX_DEVICES} Geräte – bitte erst eines entfernen` });
    for (const [k, v] of pairCodes) if (v.uid === uid || v.exp < Date.now()) pairCodes.delete(k);
    const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code = Array.from(crypto.randomBytes(8), b => ABC[b % ABC.length]).join('').replace(/^(.{4})/, '$1-');
    pairCodes.set(code, { uid, exp: Date.now() + PAIR_TTL_MS });
    const origin = `${req.protocol}://${req.get('host')}`;
    res.json({ code, key: `${origin}/#koppeln=${code}`, expires_in: PAIR_TTL_MS / 1000 });
  });

  app.delete('/api/ll/ka/devices/:id', guard, (req, res) => {
    const uid = req.session.userId;
    const d = dbGet('SELECT id FROM ll_devices WHERE id=? AND user_id=?', [req.params.id, uid]);
    if (!d) return res.status(404).json({ error: 'Gerät nicht gefunden' });
    dbRun('DELETE FROM ll_devices WHERE id=?', [d.id]);
    saveDb();
    res.json({ success: true, connection: view(uid) });
  });

  // Erweiterung zum Installieren (Ordner extension/ als ZIP, einmal gebaut)
  let extZip = null;
  app.get('/api/ll/ka/extension.zip', guard, (req, res) => {
    if (!fs.existsSync(path.join(EXT_DIR, 'manifest.json'))) return res.status(404).json({ error: 'Erweiterung fehlt in diesem Build' });
    if (!extZip) {
      const version = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8')).version;
      extZip = { version, data: zipDir(EXT_DIR) };
    }
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="flatswipe-erweiterung-${extZip.version}.zip"`, 'Cache-Control': 'no-store' });
    res.send(extZip.data);
  });

  // Alles trennen: Geräte, Diagnose, Status
  app.delete('/api/ll/ka', guard, (req, res) => {
    const uid = req.session.userId;
    dbRun('DELETE FROM ll_devices WHERE user_id=?', [uid]);
    dbRun("DELETE FROM ll_connections WHERE user_id=? AND kind='kleinanzeigen'", [uid]);
    saveDb();
    res.json({ success: true, connection: view(uid) });
  });

  // Antwort senden lassen: über die Erweiterung (Outbox) oder per E-Mail (ll-mail.js) – wartet als "queued"
  app.post('/api/ll/contacts/:id/send', guard, (req, res) => {
    const uid = req.session.userId;
    const c = dbGet('SELECT * FROM ll_contacts WHERE id=? AND user_id=?', [req.params.id, uid]);
    if (!c) return res.status(404).json({ error: 'Interessent nicht gefunden' });
    if (!ll.pickVia(uid, c)) return res.status(400).json({ error: c.channel === 'kleinanzeigen' && c.conv_ref ? 'Erst die Flatswipe-Erweiterung verbinden'
      : c.mail_ref ? 'Erst das E-Mail-Postfach verbinden' : 'Für diesen Interessenten gibt es keinen Weg zum Senden – bitte selbst antworten' });
    const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
    if (!body) return res.status(400).json({ error: 'Die Nachricht ist leer' });
    const template = req.body?.template_id ? dbGet('SELECT * FROM ll_templates WHERE id=? AND user_id=?', [req.body.template_id, uid]) : null;
    ll.addReply(uid, c, body, { status: 'queued', template });
    saveDb();
    const m = dbGet("SELECT via FROM ll_messages WHERE contact_id=? AND direction='out' ORDER BY id DESC LIMIT 1", [c.id]);
    res.json({ success: true, via: m && m.via, stage_id: dbGet('SELECT stage_id FROM ll_contacts WHERE id=?', [c.id]).stage_id });
  });

  // Fehlgeschlagene Nachricht erneut in die Warteschlange (oder verwerfen); der Weg wird neu gewählt
  app.post('/api/ll/messages/:id/retry', guard, (req, res) => {
    const uid = req.session.userId;
    const m = dbGet(`SELECT m.* FROM ll_messages m JOIN ll_contacts c ON c.id = m.contact_id WHERE m.id=? AND c.user_id=?`, [req.params.id, uid]);
    if (!m || m.status !== 'failed') return res.status(404).json({ error: 'Keine fehlgeschlagene Nachricht' });
    const via = ll.pickVia(uid, dbGet('SELECT * FROM ll_contacts WHERE id=?', [m.contact_id]));
    if (!via) return res.status(400).json({ error: 'Gerade gibt es keinen Weg zum Senden – Erweiterung oder E-Mail-Postfach verbinden' });
    dbRun("UPDATE ll_messages SET status='queued', error='', claimed_at=NULL, via=? WHERE id=?", [via, m.id]);
    ll.kickQueued(uid, via);
    saveDb();
    res.json({ success: true });
  });
  app.delete('/api/ll/messages/:id', guard, (req, res) => {
    const m = dbGet(`SELECT m.* FROM ll_messages m JOIN ll_contacts c ON c.id = m.contact_id WHERE m.id=? AND c.user_id=?`, [req.params.id, req.session.userId]);
    if (!m || !['queued', 'failed'].includes(m.status)) return res.status(404).json({ error: 'Nur wartende oder fehlgeschlagene Nachrichten lassen sich verwerfen' });
    dbRun('DELETE FROM ll_messages WHERE id=?', [m.id]);
    saveDb();
    res.json({ success: true });
  });

  // ── Für die Erweiterung (Geräte-Token) ──
  app.use('/api/ext', (req, res, next) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Flatswipe-Ext, X-Flatswipe-Caps',
              'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '600', 'Cache-Control': 'no-store' });
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  app.post('/api/ext/pair', pairLimiter, (req, res) => {
    const code = String(req.body?.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(.{4})/, '$1-');
    const p = pairCodes.get(code);
    if (!p || p.exp < Date.now()) return res.status(400).json({ error: 'Code ungültig oder abgelaufen – in Flatswipe einen neuen erzeugen' });
    pairCodes.delete(code);
    const user = dbGet('SELECT id, username, landlord FROM users WHERE id=?', [p.uid]);
    if (!user || !user.landlord) return res.status(403).json({ error: 'Vermieter-Modus ist aus' });
    const token = 'fsx_' + crypto.randomBytes(32).toString('base64url');
    const name = String(req.body?.name || 'Browser').slice(0, 60);
    dbRun('INSERT INTO ll_devices (user_id, name, token_hash, version, caps, last_seen) VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)',
      [user.id, name, sha256(token), String(req.body?.version || '').slice(0, 20), capsOf(req.body?.caps)]);
    setConn(user.id, { last_error: '' });
    saveDb();
    res.json({ success: true, token, user: user.username, interval_min: SYNC_INTERVAL_MIN });
  });

  const device = (req, res, next) => {
    const m = /^Bearer (fsx_[A-Za-z0-9_-]{20,})$/.exec(req.get('authorization') || '');
    const d = m && dbGet('SELECT d.*, u.landlord, u.username FROM ll_devices d JOIN users u ON u.id = d.user_id WHERE d.token_hash=?', [sha256(m[1])]);
    if (!d) return res.status(401).json({ error: 'Nicht gekoppelt – bitte in Flatswipe neu koppeln' });
    if (!d.landlord) return res.status(403).json({ error: 'Vermieter-Modus ist aus' });
    const version = String(req.get('x-flatswipe-ext') || d.version || '').slice(0, 20);
    const caps = req.get('x-flatswipe-caps') !== undefined ? capsOf(req.get('x-flatswipe-caps')) : d.caps;
    if (!d.last_seen || version !== d.version || caps !== d.caps || Date.now() - new Date(d.last_seen.replace(' ', 'T') + 'Z').getTime() > 60000) {
      dbRun('UPDATE ll_devices SET last_seen=CURRENT_TIMESTAMP, version=?, caps=? WHERE id=?', [version, caps, d.id]);
    }
    req.device = d;
    next();
  };

  // Erweiterung trennt sich selbst (Token wird ungültig)
  app.post('/api/ext/unpair', device, (req, res) => {
    dbRun('DELETE FROM ll_devices WHERE id=?', [req.device.id]);
    saveDb();
    res.json({ success: true });
  });

  app.get('/api/ext/status', device, (req, res) => {
    const uid = req.device.user_id;
    expireSending(uid);
    const pending = dbGet(`SELECT COUNT(*) AS n FROM ll_messages m JOIN ll_contacts c ON c.id = m.contact_id
                           WHERE c.user_id=? AND m.status='queued' AND COALESCE(m.via,'ext')='ext' AND c.channel='kleinanzeigen' AND c.conv_ref IS NOT NULL`, [uid]).n;
    res.json({ user: req.device.username, device: req.device.name, interval_min: SYNC_INTERVAL_MIN, outbox: pending, last_sync: conn(uid)?.last_sync || null });
  });

  app.post('/api/ext/diagnose', device, (req, res) => {
    const d = cleanDiagnose(req.body || {});
    if (!d.captures.length && !d.dom.length && !d.stats.aktiv) return res.status(400).json({ error: 'Leere Diagnose – erst die Nachrichten bei Kleinanzeigen öffnen' });
    setConn(req.device.user_id, { diagnose_json: JSON.stringify(d) });
    saveDb();
    res.json({ success: true, captures: d.captures.length });
  });

  // Neue/aktualisierte Unterhaltungen übernehmen
  app.post('/api/ext/sync', device, (req, res) => {
    const uid = req.device.user_id;
    const convs = Array.isArray(req.body?.conversations) ? req.body.conversations.slice(0, 300) : null;
    if (!convs) return res.status(400).json({ error: 'conversations fehlt' });
    const s = v => (typeof v === 'string' || typeof v === 'number') ? String(v) : '';
    let messages = 0, contacts = 0, autoReplies = 0;
    for (const cv of convs) {
      const conv_ref = s(cv?.conv_ref).slice(0, 100);
      if (!conv_ref) continue;
      const ad = cv.ad && s(cv.ad.ad_ref) ? { ad_ref: s(cv.ad.ad_ref).slice(0, 30), title: s(cv.ad.title).slice(0, 200), url: s(cv.ad.url).slice(0, 500) } : null;
      let newContact = null;
      for (const m of (Array.isArray(cv.messages) ? cv.messages : []).slice(0, 300)) {
        const body = s(m?.body).slice(0, 20000);
        if (!body.trim() || !s(m.ext_id)) continue;
        const r = ll.importMessage(uid, { channel: 'kleinanzeigen', conv_ref, name: s(cv.name).slice(0, 100), ad, direction: m.direction === 'out' ? 'out' : 'in',
          body, sent_at: toDbTime(s(m.sent_at)), ext_id: s(m.ext_id).slice(0, 100), noAuto: true });
        if (r.isNewMessage) messages++;
        if (r.isNewContact) { contacts++; newContact = r.contactId; }
      }
      // erst nach der ganzen Unterhaltung entscheiden: nur neue, unbeantwortete, frische Anfragen
      if (newContact && ll.autoReplyIfFresh(uid, newContact)) autoReplies++;
    }
    setConn(uid, { last_sync: new Date().toISOString().replace('T', ' ').slice(0, 19), last_error: '', ...(req.body?.account ? { account: s(req.body.account).slice(0, 100) } : {}) });
    saveDb();
    res.json({ success: true, messages, contacts, auto_replies: autoReplies });
  });

  // Fehler der Erweiterung (z. B. bei Kleinanzeigen abgemeldet) – erscheint in Flatswipe
  app.post('/api/ext/error', device, (req, res) => {
    setConn(req.device.user_id, { last_error: String(req.body?.error || '').slice(0, 300) });
    saveDb();
    res.json({ success: true });
  });

  // Wartende Antworten abholen – jede wird genau einem Gerät übergeben ("sending")
  app.get('/api/ext/outbox', device, (req, res) => {
    const uid = req.device.user_id;
    expireSending(uid);
    const items = dbAll(`SELECT m.id, m.body, c.conv_ref, c.name FROM ll_messages m JOIN ll_contacts c ON c.id = m.contact_id
      WHERE c.user_id=? AND m.status='queued' AND COALESCE(m.via,'ext')='ext' AND c.channel='kleinanzeigen' AND c.conv_ref IS NOT NULL ORDER BY m.id LIMIT 10`, [uid]);
    for (const it of items) dbRun("UPDATE ll_messages SET status='sending', claimed_at=CURRENT_TIMESTAMP WHERE id=?", [it.id]);
    if (items.length) saveDb();
    res.json({ items });
  });
  app.post('/api/ext/outbox/:id', device, (req, res) => {
    const m = dbGet(`SELECT m.* FROM ll_messages m JOIN ll_contacts c ON c.id = m.contact_id WHERE m.id=? AND c.user_id=?`, [req.params.id, req.device.user_id]);
    if (!m || m.status !== 'sending') return res.status(404).json({ error: 'Nicht in Zustellung' });
    if (req.body?.ok) {
      dbRun("UPDATE ll_messages SET status='sent', error='', ext_id=COALESCE(?, ext_id), sent_at=CURRENT_TIMESTAMP WHERE id=?",
        [req.body.ext_id ? String(req.body.ext_id).slice(0, 100) : null, m.id]);
    } else {
      dbRun("UPDATE ll_messages SET status='failed', error=? WHERE id=?", [String(req.body?.error || 'Senden fehlgeschlagen').slice(0, 300), m.id]);
    }
    saveDb();
    res.json({ success: true });
  });
}

module.exports = { init, routes, cleanDiagnose, cleanUrl };
