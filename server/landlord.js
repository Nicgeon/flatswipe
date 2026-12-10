/**
 * landlord.js – Vermieter-Bereich: Interessenten zu den eigenen Anzeigen organisieren
 *
 *   ll_ads       eigene Anzeigen (bei Kleinanzeigen: Anzeigennummer), Status, Ordner
 *   ll_contacts  ein Interessent = eine Unterhaltung zu einer Anzeige: Stufe, Daumen, Labels,
 *                Notizen, Bewerberprofil (profile_json)
 *   ll_messages  Nachrichten einer Unterhaltung (in = vom Interessenten, out = von dir)
 *   ll_stages    Stufen je Vermieter (anpassbar); kind: open | won (Zusage) | lost (Absage)
 *
 * Woher die Nachrichten kommen (Kleinanzeigen-Chat, E-Mail), regeln die Anschlüsse; sie legen
 * über importMessage() an. Interessenten lassen sich auch von Hand anlegen (Anruf, Aushang …).
 * Die Daten sind sensibel: jeder Zugriff ist auf den eigenen Vermieter beschränkt.
 */
const { extract } = require('./ll-extract');
const secretbox = require('./secretbox');
const ka = require('./ka-browser');

const DEFAULT_STAGES = [
  ['Neu', 'open'], ['Angeschrieben', 'open'], ['Besichtigung', 'open'], ['Unterlagen da', 'open'],
  ['Zusage', 'won'], ['Absage', 'lost'],
];
// Bewerberprofil: erlaubte Felder (Text, außer docs = Häkchen)
const PROFILE_TEXT = ['phone', 'email', 'move_in', 'persons', 'occupation', 'income', 'cost_coverage', 'guarantor', 'pets', 'smoker', 'children'];
const PROFILE_DOCS = ['schufa', 'income_proof', 'rent_free', 'id', 'self_disclosure'];
const CHANNELS = ['kleinanzeigen', 'email', 'manual'];

function init(db, { dbAll, dbGet, dbRun }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ll_ads (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, platform TEXT DEFAULT 'kleinanzeigen',
      ad_ref TEXT, title TEXT, url TEXT, folder TEXT DEFAULT '', status TEXT DEFAULT 'active', closed_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE (user_id, platform, ad_ref)
    );
    CREATE TABLE IF NOT EXISTS ll_stages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL,
      position INTEGER DEFAULT 0, kind TEXT DEFAULT 'open'
    );
    CREATE TABLE IF NOT EXISTS ll_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, ad_id INTEGER, name TEXT DEFAULT '',
      channel TEXT DEFAULT 'manual', conv_ref TEXT, stage_id INTEGER, thumb INTEGER, labels_json TEXT DEFAULT '[]',
      notes TEXT DEFAULT '', profile_json TEXT DEFAULT '{}', unread INTEGER DEFAULT 0, last_message_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (user_id, channel, conv_ref)
    );
    CREATE TABLE IF NOT EXISTS ll_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, contact_id INTEGER NOT NULL, direction TEXT NOT NULL, body TEXT DEFAULT '',
      sent_at DATETIME DEFAULT CURRENT_TIMESTAMP, ext_id TEXT, status TEXT DEFAULT 'done',
      UNIQUE (contact_id, ext_id)
    );
    -- Verbindung zum Kleinanzeigen-Konto: Passwort und Sitzung nur verschlüsselt (secretbox.js)
    CREATE TABLE IF NOT EXISTS ll_connections (
      user_id INTEGER NOT NULL, kind TEXT NOT NULL, account TEXT DEFAULT '', password_enc TEXT, state_enc TEXT,
      status TEXT DEFAULT 'disconnected', last_error TEXT DEFAULT '', last_sync DATETIME, diagnose_json TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (user_id, kind)
    );
    CREATE INDEX IF NOT EXISTS idx_ll_contacts_user ON ll_contacts(user_id);
    CREATE INDEX IF NOT EXISTS idx_ll_messages_contact ON ll_messages(contact_id);
  `);

  // Stufen eines Vermieters (beim ersten Zugriff mit der Vorgabe angelegt)
  function stagesOf(uid) {
    let rows = dbAll('SELECT * FROM ll_stages WHERE user_id=? ORDER BY position, id', [uid]);
    if (!rows.length) {
      DEFAULT_STAGES.forEach(([name, kind], i) => dbRun('INSERT INTO ll_stages (user_id,name,position,kind) VALUES (?,?,?,?)', [uid, name, i, kind]));
      rows = dbAll('SELECT * FROM ll_stages WHERE user_id=? ORDER BY position, id', [uid]);
    }
    return rows;
  }
  const firstStage = uid => stagesOf(uid)[0].id;

  // Anzeige finden oder anlegen (Anschlüsse kennen meist nur Nummer und Titel)
  function adFor(uid, { platform = 'kleinanzeigen', ad_ref, title, url }) {
    if (ad_ref) {
      const ex = dbGet('SELECT * FROM ll_ads WHERE user_id=? AND platform=? AND ad_ref=?', [uid, platform, String(ad_ref)]);
      if (ex) {
        if (title && !ex.title) dbRun('UPDATE ll_ads SET title=? WHERE id=?', [title, ex.id]);
        return ex.id;
      }
    }
    const r = dbRun('INSERT INTO ll_ads (user_id,platform,ad_ref,title,url) VALUES (?,?,?,?,?)',
      [uid, platform, ad_ref ? String(ad_ref) : null, (title || '').slice(0, 200), (url || '').slice(0, 2000)]);
    return r.lastInsertRowid;
  }

  /**
   * Nachricht aus einem Anschluss übernehmen. Legt Anzeige und Interessent bei Bedarf an.
   * m = { channel, conv_ref, name, ad: { ad_ref, title, url }, direction, body, sent_at, ext_id }
   * @returns { contactId, isNewContact, isNewMessage }
   */
  function importMessage(uid, m) {
    const channel = CHANNELS.includes(m.channel) ? m.channel : 'manual';
    let c = m.conv_ref ? dbGet('SELECT * FROM ll_contacts WHERE user_id=? AND channel=? AND conv_ref=?', [uid, channel, String(m.conv_ref)]) : null;
    let isNewContact = false;
    if (!c) {
      const adId = m.ad ? adFor(uid, m.ad) : null;
      const r = dbRun('INSERT INTO ll_contacts (user_id,ad_id,name,channel,conv_ref,stage_id) VALUES (?,?,?,?,?,?)',
        [uid, adId, (m.name || '').slice(0, 100), channel, m.conv_ref ? String(m.conv_ref) : null, firstStage(uid)]);
      c = dbGet('SELECT * FROM ll_contacts WHERE id=?', [r.lastInsertRowid]);
      isNewContact = true;
    }
    if (m.ext_id && dbGet('SELECT 1 FROM ll_messages WHERE contact_id=? AND ext_id=?', [c.id, String(m.ext_id)]))
      return { contactId: c.id, isNewContact, isNewMessage: false };
    const sentAt = m.sent_at || new Date().toISOString().replace('T', ' ').slice(0, 19);
    dbRun('INSERT INTO ll_messages (contact_id,direction,body,sent_at,ext_id) VALUES (?,?,?,?,?)',
      [c.id, m.direction === 'out' ? 'out' : 'in', String(m.body || '').slice(0, 20000), sentAt, m.ext_id ? String(m.ext_id) : null]);
    dbRun(`UPDATE ll_contacts SET last_message_at = MAX(COALESCE(last_message_at, ''), ?), updated_at = CURRENT_TIMESTAMP,
           unread = unread + ? WHERE id = ?`, [sentAt, m.direction === 'out' ? 0 : 1, c.id]);
    return { contactId: c.id, isNewContact, isNewMessage: true };
  }

  const parse = (j, d) => { try { const v = JSON.parse(j); return v == null ? d : v; } catch (_) { return d; } };
  function contactSummary(c) {
    const last = dbGet('SELECT body, direction, sent_at FROM ll_messages WHERE contact_id=? ORDER BY sent_at DESC, id DESC LIMIT 1', [c.id]);
    return {
      id: c.id, name: c.name, ad_id: c.ad_id, channel: c.channel, stage_id: c.stage_id, thumb: c.thumb,
      labels: parse(c.labels_json, []), unread: c.unread, last_message_at: c.last_message_at, created_at: c.created_at,
      last: last ? { direction: last.direction, text: last.body.replace(/\s+/g, ' ').slice(0, 140), at: last.sent_at } : null,
    };
  }

  return { stagesOf, adFor, importMessage, contactSummary, parse };
}

/**
 * HTTP-Schnittstellen unter /api/ll/… (nur mit eingeschaltetem Vermieter-Modus)
 */
function routes(app, ll, { dbAll, dbGet, dbRun, saveDb, requireAuth, dataDir }) {
  const requireLandlord = (req, res, next) => {
    const u = dbGet('SELECT landlord FROM users WHERE id=?', [req.session.userId]);
    if (!u || !u.landlord) return res.status(403).json({ error: 'Vermieter-Modus ist nicht eingeschaltet' });
    next();
  };
  const guard = [requireAuth, requireLandlord];
  const own = (table, id, uid) => dbGet(`SELECT * FROM ${table} WHERE id=? AND user_id=?`, [id, uid]);
  const str = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);

  app.get('/api/ll/overview', guard, (req, res) => {
    const uid = req.session.userId;
    const stages = ll.stagesOf(uid);
    const ads = dbAll(`SELECT a.*, (SELECT COUNT(*) FROM ll_contacts c WHERE c.ad_id = a.id) AS contacts
                       FROM ll_ads a WHERE a.user_id=? ORDER BY a.status = 'active' DESC, a.created_at DESC`, [uid]);
    const contacts = dbAll('SELECT * FROM ll_contacts WHERE user_id=? ORDER BY COALESCE(last_message_at, created_at) DESC', [uid]).map(ll.contactSummary);
    res.json({ stages, ads, contacts });
  });

  app.get('/api/ll/contacts/:id', guard, (req, res) => {
    const c = own('ll_contacts', req.params.id, req.session.userId);
    if (!c) return res.status(404).json({ error: 'Interessent nicht gefunden' });
    const messages = dbAll('SELECT id, direction, body, sent_at, status FROM ll_messages WHERE contact_id=? ORDER BY sent_at, id', [c.id]);
    const ad = c.ad_id ? dbGet('SELECT * FROM ll_ads WHERE id=?', [c.ad_id]) : null;
    const profile = ll.parse(c.profile_json, {});
    // Vorschläge nur für Angaben, die im Profil noch fehlen bzw. abweichen
    const suggestions = extract(messages.filter(m => m.direction === 'in').map(m => m.body))
      .filter(s => String(profile[s.field] || '').toLowerCase() !== String(s.value).toLowerCase());
    if (c.unread) dbRun('UPDATE ll_contacts SET unread=0 WHERE id=?', [c.id]);
    res.json({ contact: { ...ll.contactSummary(c), unread: 0, notes: c.notes, profile }, ad, messages, suggestions });
  });

  // Ändern: Stufe, Daumen, Labels, Notizen, Name, Profil (Teilangaben werden zusammengeführt)
  app.patch('/api/ll/contacts/:id', guard, (req, res) => {
    const uid = req.session.userId;
    const c = own('ll_contacts', req.params.id, uid);
    if (!c) return res.status(404).json({ error: 'Interessent nicht gefunden' });
    const b = req.body || {};
    const sets = [], vals = [];
    if (b.stage_id !== undefined) {
      if (!own('ll_stages', b.stage_id, uid)) return res.status(400).json({ error: 'Unbekannte Stufe' });
      sets.push('stage_id=?'); vals.push(Number(b.stage_id));
    }
    if (b.thumb !== undefined) {
      if (![1, -1, null].includes(b.thumb)) return res.status(400).json({ error: 'Ungültige Bewertung' });
      sets.push('thumb=?'); vals.push(b.thumb);
    }
    if (b.labels !== undefined) {
      if (!Array.isArray(b.labels)) return res.status(400).json({ error: 'Ungültige Labels' });
      const labels = [...new Set(b.labels.filter(l => typeof l === 'string').map(l => l.trim().slice(0, 30)).filter(Boolean))].slice(0, 12);
      sets.push('labels_json=?'); vals.push(JSON.stringify(labels));
    }
    if (b.notes !== undefined) { sets.push('notes=?'); vals.push(str(b.notes, 5000)); }
    if (b.name !== undefined) {
      const n = str(b.name, 100);
      if (!n) return res.status(400).json({ error: 'Name darf nicht leer sein' });
      sets.push('name=?'); vals.push(n);
    }
    if (b.ad_id !== undefined) {
      if (b.ad_id !== null && !own('ll_ads', b.ad_id, uid)) return res.status(400).json({ error: 'Unbekannte Anzeige' });
      sets.push('ad_id=?'); vals.push(b.ad_id);
    }
    if (b.profile !== undefined) {
      if (!b.profile || typeof b.profile !== 'object') return res.status(400).json({ error: 'Ungültiges Profil' });
      const p = ll.parse(c.profile_json, {});
      for (const k of PROFILE_TEXT) if (b.profile[k] !== undefined) p[k] = str(String(b.profile[k] ?? ''), 200);
      if (b.profile.docs && typeof b.profile.docs === 'object') {
        p.docs = p.docs || {};
        for (const k of PROFILE_DOCS) if (b.profile.docs[k] !== undefined) p.docs[k] = !!b.profile.docs[k];
      }
      sets.push('profile_json=?'); vals.push(JSON.stringify(p));
    }
    if (!sets.length) return res.json({ success: true });
    dbRun(`UPDATE ll_contacts SET ${sets.join(', ')}, updated_at=CURRENT_TIMESTAMP WHERE id=?`, [...vals, c.id]);
    saveDb();
    const fresh = dbGet('SELECT * FROM ll_contacts WHERE id=?', [c.id]);
    res.json({ success: true, contact: { ...ll.contactSummary(fresh), notes: fresh.notes, profile: ll.parse(fresh.profile_json, {}) } });
  });

  // Von Hand anlegen (z. B. nach einem Anruf), optional mit erster Nachricht/Notiz
  app.post('/api/ll/contacts', guard, (req, res) => {
    const uid = req.session.userId;
    const b = req.body || {};
    const name = str(b.name, 100);
    if (!name) return res.status(400).json({ error: 'Bitte einen Namen angeben' });
    if (b.ad_id != null && !own('ll_ads', b.ad_id, uid)) return res.status(400).json({ error: 'Unbekannte Anzeige' });
    const r = dbRun('INSERT INTO ll_contacts (user_id,ad_id,name,channel,stage_id) VALUES (?,?,?,?,?)',
      [uid, b.ad_id ?? null, name, 'manual', ll.stagesOf(uid)[0].id]);
    const text = str(b.message, 20000);
    if (text) {
      dbRun('INSERT INTO ll_messages (contact_id,direction,body) VALUES (?,?,?)', [r.lastInsertRowid, 'in', text]);
      dbRun('UPDATE ll_contacts SET last_message_at=CURRENT_TIMESTAMP WHERE id=?', [r.lastInsertRowid]);
    }
    saveDb();
    res.json({ success: true, contact: ll.contactSummary(dbGet('SELECT * FROM ll_contacts WHERE id=?', [r.lastInsertRowid])) });
  });

  app.delete('/api/ll/contacts/:id', guard, (req, res) => {
    const c = own('ll_contacts', req.params.id, req.session.userId);
    if (!c) return res.status(404).json({ error: 'Interessent nicht gefunden' });
    dbRun('DELETE FROM ll_messages WHERE contact_id=?', [c.id]);
    dbRun('DELETE FROM ll_contacts WHERE id=?', [c.id]);
    saveDb();
    res.json({ success: true });
  });

  // Antwort festhalten. Senden über den Anschluss kommt mit dem Kleinanzeigen-/E-Mail-Anschluss;
  // bis dahin gilt sie als "selbst verschickt" (kopiert und im Portal abgeschickt).
  app.post('/api/ll/contacts/:id/messages', guard, (req, res) => {
    const c = own('ll_contacts', req.params.id, req.session.userId);
    if (!c) return res.status(404).json({ error: 'Interessent nicht gefunden' });
    const body = str(req.body?.body, 20000);
    if (!body) return res.status(400).json({ error: 'Die Nachricht ist leer' });
    dbRun('INSERT INTO ll_messages (contact_id,direction,body,status) VALUES (?,?,?,?)', [c.id, 'out', body, 'manual']);
    dbRun('UPDATE ll_contacts SET last_message_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id=?', [c.id]);
    saveDb();
    res.json({ success: true });
  });

  // ── Stufen ──
  app.post('/api/ll/stages', guard, (req, res) => {
    const uid = req.session.userId;
    const name = str(req.body?.name, 40);
    if (!name) return res.status(400).json({ error: 'Bitte einen Namen angeben' });
    const st = ll.stagesOf(uid);
    if (st.length >= 12) return res.status(400).json({ error: 'Höchstens 12 Stufen' });
    const kind = ['open', 'won', 'lost'].includes(req.body?.kind) ? req.body.kind : 'open';
    // neue offene Stufen vor "Zusage/Absage" einreihen
    const pos = kind === 'open' ? Math.max(0, ...st.filter(s => s.kind === 'open').map(s => s.position + 1)) : st.length;
    dbAll('SELECT id, position FROM ll_stages WHERE user_id=? AND position>=?', [uid, pos]).forEach(s => dbRun('UPDATE ll_stages SET position=? WHERE id=?', [s.position + 1, s.id]));
    dbRun('INSERT INTO ll_stages (user_id,name,position,kind) VALUES (?,?,?,?)', [uid, name, pos, kind]);
    saveDb();
    res.json({ success: true, stages: ll.stagesOf(uid) });
  });
  app.patch('/api/ll/stages/:id', guard, (req, res) => {
    const uid = req.session.userId;
    const st = own('ll_stages', req.params.id, uid);
    if (!st) return res.status(404).json({ error: 'Stufe nicht gefunden' });
    const name = req.body?.name !== undefined ? str(req.body.name, 40) : st.name;
    if (!name) return res.status(400).json({ error: 'Name darf nicht leer sein' });
    dbRun('UPDATE ll_stages SET name=? WHERE id=?', [name, st.id]);
    if (Number.isInteger(req.body?.move) && [-1, 1].includes(req.body.move)) {
      const list = ll.stagesOf(uid);
      const i = list.findIndex(s => s.id === st.id), j = i + req.body.move;
      if (j >= 0 && j < list.length) { [list[i], list[j]] = [list[j], list[i]]; list.forEach((s, k) => dbRun('UPDATE ll_stages SET position=? WHERE id=?', [k, s.id])); }
    }
    saveDb();
    res.json({ success: true, stages: ll.stagesOf(uid) });
  });
  app.delete('/api/ll/stages/:id', guard, (req, res) => {
    const uid = req.session.userId;
    const st = own('ll_stages', req.params.id, uid);
    if (!st) return res.status(404).json({ error: 'Stufe nicht gefunden' });
    const list = ll.stagesOf(uid);
    if (list.length <= 2) return res.status(400).json({ error: 'Mindestens zwei Stufen müssen bleiben' });
    const fallback = list.find(s => s.id !== st.id);
    dbRun('UPDATE ll_contacts SET stage_id=? WHERE user_id=? AND stage_id=?', [fallback.id, uid, st.id]);
    dbRun('DELETE FROM ll_stages WHERE id=?', [st.id]);
    saveDb();
    res.json({ success: true, stages: ll.stagesOf(uid), movedTo: fallback.name });
  });

  // ── Kleinanzeigen-Konto verbinden (ka-browser.js) ──
  const conn = uid => dbGet("SELECT * FROM ll_connections WHERE user_id=? AND kind='kleinanzeigen'", [uid]);
  const connView = c => c ? { status: c.status, account: c.account, last_error: c.last_error, last_sync: c.last_sync,
                              remembers_password: !!c.password_enc, has_session: !!c.state_enc, diagnose: c.diagnose_json ? JSON.parse(c.diagnose_json) : null }
                          : { status: 'disconnected', account: '', remembers_password: false, has_session: false, diagnose: null };
  const setConn = (uid, fields) => {
    if (!conn(uid)) dbRun("INSERT INTO ll_connections (user_id, kind) VALUES (?, 'kleinanzeigen')", [uid]);
    const keys = Object.keys(fields);
    dbRun(`UPDATE ll_connections SET ${keys.map(k => `${k}=?`).join(', ')}, updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND kind='kleinanzeigen'`,
      [...keys.map(k => fields[k]), uid]);
    saveDb();
  };

  app.get('/api/ll/ka', guard, (req, res) => {
    res.json({ connection: connView(conn(req.session.userId)), login: ka.loginState(req.session.userId), browser: !!ka.chromiumPath() });
  });

  app.post('/api/ll/ka/login', guard, async (req, res) => {
    const uid = req.session.userId;
    const b = req.body || {};
    const old = conn(uid);
    const email = str(b.email, 254) || (old && old.account) || '';
    let password = typeof b.password === 'string' ? b.password.slice(0, 200) : '';
    if (!password && old && old.password_enc) password = secretbox.open(dataDir, old.password_enc) || '';
    if (!email.includes('@')) return res.status(400).json({ error: 'Bitte die E-Mail deines Kleinanzeigen-Kontos angeben' });
    setConn(uid, { account: email, status: 'login', last_error: '',
                   password_enc: b.remember === false ? null : (password ? secretbox.seal(dataDir, password) : (old && old.password_enc) || null) });
    try {
      await ka.startLogin(uid, { email, password, onDone: async state => {
        setConn(uid, { state_enc: secretbox.seal(dataDir, state), status: 'connected', last_error: '' });
        console.log(`[Kleinanzeigen] Nutzer ${uid} verbunden`);
      } });
      res.json({ success: true, login: ka.loginState(uid) });
    } catch (e) {
      setConn(uid, { status: 'error', last_error: e.message });
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/ll/ka/screen', guard, async (req, res) => {
    const img = await ka.screenshot(req.session.userId).catch(() => null);
    if (!img) return res.status(204).end();
    res.set('Cache-Control', 'no-store').type('image/jpeg').send(img);
  });

  app.post('/api/ll/ka/input', guard, async (req, res) => {
    try { await ka.input(req.session.userId, req.body || {}); res.json({ success: true, login: ka.loginState(req.session.userId) }); }
    catch (e) { res.status(400).json({ error: e.message }); }
  });

  app.post('/api/ll/ka/cancel', guard, async (req, res) => {
    const uid = req.session.userId;
    await ka.endLogin(uid);
    const c = conn(uid);
    if (c && c.status === 'login') setConn(uid, { status: c.state_enc ? 'connected' : 'disconnected' });
    res.json({ success: true, connection: connView(conn(uid)) });
  });

  // Diagnose: nur Aufbau (Adressen ohne IDs, Feldnamen, Typen) – zum Weitergeben an die Entwicklung
  app.post('/api/ll/ka/diagnose', guard, async (req, res) => {
    const uid = req.session.userId;
    const c = conn(uid);
    const state = c && secretbox.open(dataDir, c.state_enc);
    if (!state) return res.status(400).json({ error: 'Erst mit Kleinanzeigen verbinden' });
    try {
      const d = await ka.diagnose(state);
      const result = { at: new Date().toISOString(), loggedOut: d.loggedOut, page: d.page, responses: d.responses, domHints: d.domHints };
      setConn(uid, d.loggedOut ? { status: 'needs_login', diagnose_json: JSON.stringify(result) }
                               : { state_enc: secretbox.seal(dataDir, d.state), diagnose_json: JSON.stringify(result) });
      res.json({ success: true, diagnose: result });
    } catch (e) {
      res.status(500).json({ error: `Diagnose fehlgeschlagen: ${e.message}` });
    }
  });

  app.delete('/api/ll/ka', guard, async (req, res) => {
    await ka.endLogin(req.session.userId);
    dbRun("DELETE FROM ll_connections WHERE user_id=? AND kind='kleinanzeigen'", [req.session.userId]);
    saveDb();
    res.json({ success: true, connection: connView(null) });
  });

  // ── Anzeigen ──
  app.post('/api/ll/ads', guard, (req, res) => {
    const uid = req.session.userId;
    const title = str(req.body?.title, 200);
    if (!title) return res.status(400).json({ error: 'Bitte einen Titel angeben' });
    const ref = str(req.body?.ad_ref, 30).replace(/\D/g, '') || null;
    if (ref && dbGet('SELECT 1 FROM ll_ads WHERE user_id=? AND platform=? AND ad_ref=?', [uid, 'kleinanzeigen', ref]))
      return res.status(409).json({ error: 'Diese Anzeige gibt es schon' });
    const id = ll.adFor(uid, { ad_ref: ref, title, url: str(req.body?.url, 2000) });
    saveDb();
    res.json({ success: true, ad: dbGet('SELECT * FROM ll_ads WHERE id=?', [id]) });
  });
  app.patch('/api/ll/ads/:id', guard, (req, res) => {
    const a = own('ll_ads', req.params.id, req.session.userId);
    if (!a) return res.status(404).json({ error: 'Anzeige nicht gefunden' });
    const b = req.body || {};
    if (b.title !== undefined && !str(b.title, 200)) return res.status(400).json({ error: 'Titel darf nicht leer sein' });
    if (b.status !== undefined && !['active', 'reserved', 'closed'].includes(b.status)) return res.status(400).json({ error: 'Ungültiger Status' });
    dbRun(`UPDATE ll_ads SET title=?, folder=?, status=?, closed_at=? WHERE id=?`, [
      b.title !== undefined ? str(b.title, 200) : a.title,
      b.folder !== undefined ? str(b.folder, 40) : a.folder,
      b.status || a.status,
      (b.status || a.status) === 'closed' ? (a.closed_at || new Date().toISOString().replace('T', ' ').slice(0, 19)) : null,
      a.id]);
    saveDb();
    res.json({ success: true, ad: dbGet('SELECT * FROM ll_ads WHERE id=?', [a.id]) });
  });
}

module.exports = { init, routes, DEFAULT_STAGES, PROFILE_TEXT, PROFILE_DOCS };
