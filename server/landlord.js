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
const Profile = require('./ll-profile');
const { portalOf } = require('./ll-mail-parse');
const Templates = require('./ll-templates');

const DEFAULT_STAGES = [
  ['Neu', 'open'], ['Angeschrieben', 'open'], ['Besichtigung', 'open'], ['Unterlagen da', 'open'],
  ['Zusage', 'won'], ['Absage', 'lost'],
];
// Bewerberprofil: Felder und ihre Typen stehen in ll-profile.js
const PROFILE_TEXT = Profile.FIELDS;
const PROFILE_DOCS = Profile.DOCS;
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
    -- Kleinanzeigen-Anschluss (Browser-Erweiterung, ll-extension.js): Status, letzter Abgleich, Diagnose.
    -- password_enc/state_enc stammen vom früheren Server-Browser und bleiben leer.
    CREATE TABLE IF NOT EXISTS ll_connections (
      user_id INTEGER NOT NULL, kind TEXT NOT NULL, account TEXT DEFAULT '', password_enc TEXT, state_enc TEXT,
      status TEXT DEFAULT 'disconnected', last_error TEXT DEFAULT '', last_sync DATETIME, diagnose_json TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (user_id, kind)
    );
    -- Antwort-Vorlagen: optional Ziel-Stufe, optional automatisch bei der ersten Nachricht (für alle oder bestimmte Anzeigen)
    CREATE TABLE IF NOT EXISTS ll_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, body TEXT DEFAULT '',
      stage_id INTEGER, auto_first INTEGER DEFAULT 0, ad_ids_json TEXT DEFAULT '[]', position INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    -- Einstellungen je Vermieter: Unterschrift, Aufbewahrung (Monate ohne Aktivität, 0 = aus)
    CREATE TABLE IF NOT EXISTS ll_settings (
      user_id INTEGER PRIMARY KEY, signature TEXT DEFAULT '', retention_months INTEGER DEFAULT 6, templates_seeded INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_ll_contacts_user ON ll_contacts(user_id);
    CREATE INDEX IF NOT EXISTS idx_ll_messages_contact ON ll_messages(contact_id);
  `);

  try { db.run("ALTER TABLE ll_ads ADD COLUMN viewing_slots TEXT DEFAULT ''"); } catch (_) {}   // freie Besichtigungstermine, je Zeile einer
  // E-Mail-Anschluss (ll-mail.js): Antwortadresse der Unterhaltung (bei Kleinanzeigen das Weiterleitungs-Postfach),
  // Betreff und letzte Message-ID für "Re:"/In-Reply-To. via = über welchen Weg eine wartende Antwort rausgeht (ext | mail).
  for (const sql of ['ALTER TABLE ll_contacts ADD COLUMN mail_ref TEXT', "ALTER TABLE ll_contacts ADD COLUMN mail_subject TEXT DEFAULT ''",
                     'ALTER TABLE ll_contacts ADD COLUMN mail_msgid TEXT', 'ALTER TABLE ll_messages ADD COLUMN via TEXT']) {
    try { db.run(sql); } catch (_) {}
  }
  const queuedHooks = [];   // Anschlüsse, die bei neuen wartenden Antworten sofort loslegen (E-Mail)

  // Profil-Umbau: Raucher/Haustiere/Bürgschaft/Kostenübernahme dreistufig, Personen/Kinder/Einkommen als Zahl.
  // Alte Freitexte werden umgesetzt; was nicht passt, hängt als Zeile an den Notizen (nichts geht verloren).
  // Erkennbar am Marker _manual – wer ihn hat, ist schon umgestellt.
  for (const c of dbAll('SELECT id, notes, profile_json FROM ll_contacts')) {
    let raw; try { raw = JSON.parse(c.profile_json || '{}'); } catch (_) { raw = {}; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Array.isArray(raw._manual)) continue;
    const { profile, leftovers } = Profile.normalize(raw);
    const notes = leftovers.length ? `${c.notes ? c.notes + '\n\n' : ''}Aus dem alten Profil:\n${leftovers.join('\n')}`.slice(0, 5000) : c.notes;
    dbRun('UPDATE ll_contacts SET profile_json=?, notes=? WHERE id=?', [JSON.stringify(profile), notes || '', c.id]);
  }

  function settingsOf(uid) {
    let s = dbGet('SELECT * FROM ll_settings WHERE user_id=?', [uid]);
    if (!s) { dbRun('INSERT INTO ll_settings (user_id) VALUES (?)', [uid]); s = dbGet('SELECT * FROM ll_settings WHERE user_id=?', [uid]); }
    return s;
  }
  // Vorlagen (beim ersten Zugriff mit drei Startvorlagen)
  function templatesOf(uid) {
    const st = settingsOf(uid);
    if (!st.templates_seeded) {
      const stages = stagesOf(uid);
      Templates.STARTER.forEach((t, i) => dbRun('INSERT INTO ll_templates (user_id,name,body,stage_id,position) VALUES (?,?,?,?,?)',
        [uid, t.name, t.body, (stages.find(s => s.name === t.stage) || {}).id || null, i]));
      dbRun('UPDATE ll_settings SET templates_seeded=1 WHERE user_id=?', [uid]);
    }
    return dbAll('SELECT * FROM ll_templates WHERE user_id=? ORDER BY position, id', [uid])
      .map(t => ({ ...t, auto_first: !!t.auto_first, ad_ids: parse(t.ad_ids_json, []) }));
  }
  function renderFor(uid, body, contact) {
    const ad = contact && contact.ad_id ? dbGet('SELECT * FROM ll_ads WHERE id=?', [contact.ad_id]) : null;
    return Templates.render(body, { contact, ad, settings: settingsOf(uid) });
  }
  // Antwort festhalten (status: manual = selbst verschickt, queued = wartet auf den Anschluss); Vorlage → Ziel-Stufe
  function addReply(uid, contact, body, { status = 'manual', template = null } = {}) {
    const via = status === 'queued' ? pickVia(uid, contact) : null;
    dbRun('INSERT INTO ll_messages (contact_id,direction,body,status,via) VALUES (?,?,?,?,?)', [contact.id, 'out', body, status, via]);
    if (via) kickQueued(uid, via);
    // Ziel-Stufe der Vorlage: nur vorwärts (Zusage/Absage immer), damit z. B. "Erste Antwort" niemanden zurückstuft
    let stage = template && template.stage_id && dbGet('SELECT id, position, kind FROM ll_stages WHERE id=? AND user_id=?', [template.stage_id, uid]);
    const cur = contact.stage_id && dbGet('SELECT position, kind FROM ll_stages WHERE id=?', [contact.stage_id]);
    if (stage && cur && stage.kind === 'open' && (cur.kind !== 'open' || cur.position >= stage.position)) stage = null;
    dbRun(`UPDATE ll_contacts SET last_message_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP${stage ? ', stage_id=?' : ''} WHERE id=?`,
      stage ? [stage.id, contact.id] : [contact.id]);
  }

  // ── Aufbewahrung ──
  // Letzte Aktivität = jüngstes von letzter Nachricht, letzter Änderung, Anlage. Wer in einer Zusage-Stufe ist, bleibt.
  const LAST_ACTIVITY = "MAX(COALESCE(c.last_message_at,''), COALESCE(c.updated_at,''), COALESCE(c.created_at,''))";
  const NOT_WON = "COALESCE((SELECT kind FROM ll_stages s WHERE s.id = c.stage_id), 'open') <> 'won'";
  function deleteContacts(ids) {
    for (const id of ids) { dbRun('DELETE FROM ll_messages WHERE contact_id=?', [id]); dbRun('DELETE FROM ll_contacts WHERE id=?', [id]); }
    return ids.length;
  }
  // Interessenten, die automatisch gelöscht würden (bzw. in `soonDays` Tagen fällig werden)
  function expiredIds(uid, months, soonDays = 0) {
    if (!months) return [];
    return dbAll(`SELECT c.id FROM ll_contacts c WHERE c.user_id=? AND ${NOT_WON}
                  AND ${LAST_ACTIVITY} < datetime('now', ?, ?)`, [uid, `-${months} months`, `+${soonDays} days`]).map(r => r.id);
  }
  function purgeExpired() {
    let n = 0;
    for (const { user_id } of dbAll('SELECT DISTINCT user_id FROM ll_contacts'))
      n += deleteContacts(expiredIds(user_id, settingsOf(user_id).retention_months));
    return n;
  }
  // Nach dem Ende einer Anzeige: alle Interessenten dieser Anzeige außer Zusage
  function adCleanup(uid, adId, { run = false } = {}) {
    const rows = dbAll(`SELECT c.id, ${NOT_WON} AS del FROM ll_contacts c WHERE c.user_id=? AND c.ad_id=?`, [uid, adId]);
    const ids = rows.filter(r => r.del).map(r => r.id);
    return { count: ids.length, kept: rows.length - ids.length, deleted: run ? deleteContacts(ids) : 0 };
  }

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
    } else if (title) {
      // ohne Nummer (manche Portal-Mails): gleiche Anzeige am Titel erkennen
      const ex = dbGet('SELECT id FROM ll_ads WHERE user_id=? AND platform=? AND title=? ORDER BY id LIMIT 1', [uid, platform, String(title).slice(0, 200)]);
      if (ex) return ex.id;
    }
    const r = dbRun('INSERT INTO ll_ads (user_id,platform,ad_ref,title,url) VALUES (?,?,?,?,?)',
      [uid, platform, ad_ref ? String(ad_ref) : null, (title || '').slice(0, 200), (url || '').slice(0, 2000)]);
    return r.lastInsertRowid;
  }

  // ── Wege zum Senden ──
  // Erweiterung: Kleinanzeigen-Unterhaltung mit bekannter Kennung und ein Gerät, das senden kann.
  // E-Mail: Antwortadresse bekannt und ein eingerichtetes Postfach. Beides möglich → die Erweiterung,
  // solange sie sich in den letzten 15 Minuten gemeldet hat, sonst E-Mail.
  const EXT_FRESH_MIN = 15;
  // (Tabellen der Anschlüsse fehlen, wenn landlord.js allein läuft – z. B. in Unit-Tests)
  const safe = (fn, d) => { try { return fn(); } catch (_) { return d; } };
  function sendOptions(uid, c) {
    const devs = c.channel === 'kleinanzeigen' && c.conv_ref
      ? safe(() => dbAll("SELECT last_seen FROM ll_devices WHERE user_id=? AND (',' || caps || ',') LIKE '%,send,%'", [uid]), []) : [];
    const fresh = devs.some(d => d.last_seen && Date.now() - Date.parse(String(d.last_seen).replace(' ', 'T') + 'Z') < EXT_FRESH_MIN * 60e3);
    const mail = !!(c.mail_ref && safe(() => dbGet('SELECT 1 FROM ll_mail_accounts WHERE user_id=? AND enabled=1', [uid]), null));
    const ext = devs.length > 0;
    return { ext, ext_fresh: fresh, mail, via: ext && (fresh || !mail) ? 'ext' : mail ? 'mail' : null };
  }
  const pickVia = (uid, c) => sendOptions(uid, c).via;
  const onQueued = fn => queuedHooks.push(fn);
  const kickQueued = (uid, via) => { for (const fn of queuedHooks) setImmediate(() => { try { fn(uid, via); } catch (_) {} }); };

  // Gleiche Nachricht über zwei Wege (Erweiterung und E-Mail-Benachrichtigung)? Vergleich ohne Leer- und Satzzeichen,
  // eine darf die andere fortsetzen (Mails kürzen manchmal), zeitlich nah beieinander.
  const norm = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  // Nur über Wege hinweg (Kennung "mail:…" gegen Kleinanzeigen-Kennung) – zweimal "Hallo" im selben Chat bleibt zweimal.
  function duplicateOf(contactId, direction, body, sentAt, extId) {
    const n = norm(body);
    if (!n || !extId) return null;
    const rows = dbAll(`SELECT id, body FROM ll_messages WHERE contact_id=? AND direction=? AND ext_id IS NOT NULL
                        AND (CASE WHEN ext_id LIKE 'mail:%' THEN 1 ELSE 0 END) <> ?
                        AND ABS(julianday(sent_at) - julianday(?)) < 2`, [contactId, direction, /^mail:/.test(extId) ? 1 : 0, sentAt]);
    return rows.find(r => {
      const o = norm(r.body);
      if (o === n) return true;
      const [a, b] = o.length < n.length ? [o, n] : [n, o];
      return a.length >= 20 && b.startsWith(a);
    }) || null;
  }
  const firstName = n => (String(n || '').trim().split(/\s+/)[0] || '').toLowerCase().replace(/[^\p{L}-]/gu, '');
  // Dieselbe Kleinanzeigen-Unterhaltung, schon über den anderen Weg bekannt (Erweiterung ↔ E-Mail):
  // gleiche Anzeige, gleicher Vorname, und nur genau ein Kandidat – sonst lieber getrennt lassen.
  function mergeCandidate(uid, { ad, name, missing }) {
    const fn = firstName(name);
    if (!fn || !ad || !ad.ad_ref) return null;
    const rows = dbAll(`SELECT c.* FROM ll_contacts c JOIN ll_ads a ON a.id = c.ad_id WHERE c.user_id=? AND c.channel='kleinanzeigen'
                        AND a.platform='kleinanzeigen' AND a.ad_ref=? AND c.${missing === 'conv' ? 'conv_ref' : 'mail_ref'} IS NULL
                        AND c.${missing === 'conv' ? 'mail_ref' : 'conv_ref'} IS NOT NULL`, [uid, String(ad.ad_ref)])
      .filter(c => firstName(c.name) === fn);
    return rows.length === 1 ? rows[0] : null;
  }

  /**
   * Nachricht aus einem Anschluss übernehmen. Legt Anzeige und Interessent bei Bedarf an.
   * m = { channel, conv_ref | mail: { ref, subject, msg_id }, name, ad: { platform, ad_ref, title, url }, direction, body, sent_at, ext_id }
   * @returns { contactId, isNewContact, isNewMessage }
   */
  function importMessage(uid, m) {
    const channel = CHANNELS.includes(m.channel) ? m.channel : 'manual';
    const mailRef = m.mail && m.mail.ref ? String(m.mail.ref).toLowerCase().slice(0, 200) : null;
    let c = m.conv_ref ? dbGet('SELECT * FROM ll_contacts WHERE user_id=? AND channel=? AND conv_ref=?', [uid, channel, String(m.conv_ref)]) : null;
    if (!c && mailRef) c = dbGet('SELECT * FROM ll_contacts WHERE user_id=? AND mail_ref=? ORDER BY id LIMIT 1', [uid, mailRef]);
    if (!c && channel === 'kleinanzeigen') {
      c = mergeCandidate(uid, { ad: m.ad, name: m.name, missing: m.conv_ref ? 'conv' : 'mail' });
      if (c && m.conv_ref) dbRun('UPDATE ll_contacts SET conv_ref=? WHERE id=?', [String(m.conv_ref), c.id]);
    }
    let isNewContact = false;
    if (!c) {
      const adId = m.ad ? adFor(uid, m.ad) : null;
      const r = dbRun('INSERT INTO ll_contacts (user_id,ad_id,name,channel,conv_ref,stage_id) VALUES (?,?,?,?,?,?)',
        [uid, adId, (m.name || '').slice(0, 100), channel, m.conv_ref ? String(m.conv_ref) : null, firstStage(uid)]);
      c = dbGet('SELECT * FROM ll_contacts WHERE id=?', [r.lastInsertRowid]);
      isNewContact = true;
    }
    if (mailRef) {
      // Antwortadresse, Betreff (für "Re:") und die Message-ID der letzten eingehenden Mail merken
      dbRun(`UPDATE ll_contacts SET mail_ref=COALESCE(mail_ref, ?), mail_subject=CASE WHEN COALESCE(mail_subject,'')='' THEN ? ELSE mail_subject END,
             mail_msgid=COALESCE(?, mail_msgid) WHERE id=?`,
        [mailRef, String(m.mail.subject || '').slice(0, 300), m.direction !== 'out' && m.mail.msg_id ? String(m.mail.msg_id).slice(0, 300) : null, c.id]);
      if (!c.name && m.name) dbRun('UPDATE ll_contacts SET name=? WHERE id=?', [String(m.name).slice(0, 100), c.id]);
      c = dbGet('SELECT * FROM ll_contacts WHERE id=?', [c.id]);
    }
    if (m.ext_id && dbGet('SELECT 1 FROM ll_messages WHERE contact_id=? AND ext_id=?', [c.id, String(m.ext_id)]))
      return { contactId: c.id, isNewContact, isNewMessage: false };
    // Eigene Nachricht, die Flatswipe schon kennt (selbst festgehalten oder über die Erweiterung gesendet):
    // nur die Kennung nachtragen statt doppelt anlegen
    if (m.direction === 'out' && m.ext_id) {
      const known = dbGet(`SELECT id, status FROM ll_messages WHERE contact_id=? AND direction='out' AND ext_id IS NULL AND TRIM(body)=TRIM(?)
                           ORDER BY id LIMIT 1`, [c.id, String(m.body || '')]);
      if (known) {
        dbRun(`UPDATE ll_messages SET ext_id=?, status=CASE WHEN status IN ('queued','sending','failed') THEN 'sent' ELSE status END, error='' WHERE id=?`,
          [String(m.ext_id), known.id]);
        return { contactId: c.id, isNewContact, isNewMessage: false };
      }
    }
    const sentAt = m.sent_at || new Date().toISOString().replace('T', ' ').slice(0, 19);
    if (!isNewContact && duplicateOf(c.id, m.direction === 'out' ? 'out' : 'in', m.body, sentAt, m.ext_id ? String(m.ext_id) : null))
      return { contactId: c.id, isNewContact, isNewMessage: false };
    dbRun('INSERT INTO ll_messages (contact_id,direction,body,sent_at,ext_id) VALUES (?,?,?,?,?)',
      [c.id, m.direction === 'out' ? 'out' : 'in', String(m.body || '').slice(0, 20000), sentAt, m.ext_id ? String(m.ext_id) : null]);
    dbRun(`UPDATE ll_contacts SET last_message_at = MAX(COALESCE(last_message_at, ''), ?), updated_at = CURRENT_TIMESTAMP,
           unread = unread + ? WHERE id = ?`, [sentAt, m.direction === 'out' ? 0 : 1, c.id]);
    if (m.direction !== 'out') autoFillContact(dbGet('SELECT * FROM ll_contacts WHERE id=?', [c.id]));
    // Automatische erste Antwort: neue Unterhaltung aus einem Anschluss, erste Vorlage mit "automatisch", die für die Anzeige gilt.
    // Sie wartet als "queued", bis der Anschluss sie verschickt.
    let autoReply = null;
    if (isNewContact && m.direction !== 'out' && channel !== 'manual' && !m.noAuto) autoReply = queueAutoReply(uid, c);
    return { contactId: c.id, isNewContact, isNewMessage: true, autoReply };
  }

  function queueAutoReply(uid, c) {
    const t = templatesOf(uid).find(x => x.auto_first && (!x.ad_ids.length || x.ad_ids.includes(c.ad_id)));
    if (!t) return null;
    const { text } = renderFor(uid, t.body, c);
    addReply(uid, c, text, { status: 'queued', template: t });
    return { template: t.name };
  }

  /**
   * Automatische erste Antwort nach dem Abgleich einer ganzen Unterhaltung (Erweiterung):
   * nur, wenn noch niemand geantwortet hat und die Anfrage frisch ist – beim ersten Verbinden
   * bekommen alte Unterhaltungen also keine automatische Antwort.
   */
  const AUTO_MAX_AGE_H = 24;
  function autoReplyIfFresh(uid, contactId) {
    const c = dbGet('SELECT * FROM ll_contacts WHERE id=? AND user_id=?', [contactId, uid]);
    if (!c || c.channel === 'manual') return null;
    if (dbGet("SELECT 1 FROM ll_messages WHERE contact_id=? AND direction='out'", [c.id])) return null;
    const last = dbGet("SELECT MAX(sent_at) AS at FROM ll_messages WHERE contact_id=? AND direction='in'", [c.id]);
    if (!last || !last.at) return null;
    const age = Date.now() - Date.parse(String(last.at).replace(' ', 'T') + 'Z');
    if (!(age <= AUTO_MAX_AGE_H * 3600e3)) return null;
    return queueAutoReply(uid, c);
  }

  const parse = (j, d) => { try { const v = JSON.parse(j); return v == null ? d : v; } catch (_) { return d; } };

  // Profil eines Interessenten in gültiger Form (ohne interne Merker _manual)
  const profileOf = c => Profile.normalize(parse(c.profile_json, {})).profile;
  const publicProfile = p => { const { _manual, ...rest } = p; return rest; };

  /**
   * Angaben aus den Nachrichten des Interessenten in leere Profilfelder übernehmen (eindeutig, nie etwas
   * Eingetragenes überschreiben); bei E-Mail-Unterhaltungen mit echter Absenderadresse auch die E-Mail.
   * @returns { profile, filled: [Feld, …], suggestions } – suggestions = was noch offen/widersprüchlich ist
   */
  function autoFillContact(c, messages) {
    const msgs = messages || dbAll("SELECT direction, body FROM ll_messages WHERE contact_id=? AND direction='in' ORDER BY sent_at, id", [c.id]);
    const profile = profileOf(c);
    const sugg = extract(msgs.filter(m => m.direction === 'in').map(m => m.body));
    if (c.channel === 'email' && c.mail_ref && !portalOf(c.mail_ref) && !/^(no-?reply|donotreply|do-not-reply)@/i.test(c.mail_ref))
      sugg.push({ field: 'email', label: 'E-Mail', value: c.mail_ref, note: '', snippet: 'Absender der E-Mail' });
    const filled = Profile.autoFill(profile, sugg);
    if (filled.length) dbRun('UPDATE ll_contacts SET profile_json=? WHERE id=?', [JSON.stringify(profile), c.id]);
    return { profile, filled, suggestions: Profile.pending(profile, sugg) };
  }

  function contactSummary(c) {
    const last = dbGet('SELECT body, direction, sent_at FROM ll_messages WHERE contact_id=? ORDER BY sent_at DESC, id DESC LIMIT 1', [c.id]);
    return {
      id: c.id, name: c.name, ad_id: c.ad_id, channel: c.channel, stage_id: c.stage_id, thumb: c.thumb,
      labels: parse(c.labels_json, []), unread: c.unread, last_message_at: c.last_message_at, created_at: c.created_at,
      facts: Profile.facts(profileOf(c)),
      last: last ? { direction: last.direction, text: last.body.replace(/\s+/g, ' ').slice(0, 140), at: last.sent_at } : null,
    };
  }

  return { stagesOf, adFor, importMessage, autoReplyIfFresh, contactSummary, parse, profileOf, publicProfile, autoFillContact, settingsOf, templatesOf, renderFor, addReply,
           deleteContacts, expiredIds, purgeExpired, adCleanup, sendOptions, pickVia, onQueued, kickQueued };
}

/**
 * HTTP-Schnittstellen unter /api/ll/… (nur mit eingeschaltetem Vermieter-Modus)
 */
function routes(app, ll, { dbAll, dbGet, dbRun, saveDb, requireAuth }) {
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
    const messages = dbAll('SELECT id, direction, body, sent_at, status, error, via FROM ll_messages WHERE contact_id=? ORDER BY sent_at, id', [c.id]);
    const ad = c.ad_id ? dbGet('SELECT * FROM ll_ads WHERE id=?', [c.ad_id]) : null;
    // Eindeutige Angaben aus den Nachrichten landen in leeren Feldern (auch bei älteren Unterhaltungen);
    // Vorschläge bleiben nur, wo etwas widerspricht oder schon etwas anderes eingetragen ist
    const filled = ll.autoFillContact(c, messages);
    if (filled.filled.length) saveDb();
    const profile = ll.publicProfile(filled.profile), suggestions = filled.suggestions;
    if (c.unread) dbRun('UPDATE ll_contacts SET unread=0 WHERE id=?', [c.id]);
    const so = ll.sendOptions(req.session.userId, c);
    res.json({ contact: { ...ll.contactSummary(c), unread: 0, notes: c.notes, profile }, ad, messages, suggestions,
               send: { via: so.via, ext: so.ext, ext_fresh: so.ext_fresh, mail: so.mail, has_mail_ref: !!c.mail_ref, has_conv: !!c.conv_ref } });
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
      if (!b.profile || typeof b.profile !== 'object' || Array.isArray(b.profile)) return res.status(400).json({ error: 'Ungültiges Profil' });
      sets.push('profile_json=?'); vals.push(JSON.stringify(Profile.applyInput(ll.parse(c.profile_json, {}), b.profile).profile));
    }
    if (!sets.length) return res.json({ success: true });
    dbRun(`UPDATE ll_contacts SET ${sets.join(', ')}, updated_at=CURRENT_TIMESTAMP WHERE id=?`, [...vals, c.id]);
    saveDb();
    const fresh = dbGet('SELECT * FROM ll_contacts WHERE id=?', [c.id]);
    const out = { success: true, contact: { ...ll.contactSummary(fresh), notes: fresh.notes, profile: ll.publicProfile(ll.profileOf(fresh)) } };
    if (b.profile !== undefined) out.suggestions = ll.autoFillContact(fresh).suggestions;   // was nach der Änderung noch abweicht
    res.json(out);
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
      ll.autoFillContact(dbGet('SELECT * FROM ll_contacts WHERE id=?', [r.lastInsertRowid]));
    }
    saveDb();
    res.json({ success: true, contact: ll.contactSummary(dbGet('SELECT * FROM ll_contacts WHERE id=?', [r.lastInsertRowid])) });
  });

  app.delete('/api/ll/contacts/:id', guard, (req, res) => {
    const c = own('ll_contacts', req.params.id, req.session.userId);
    if (!c) return res.status(404).json({ error: 'Interessent nicht gefunden' });
    ll.deleteContacts([c.id]);
    saveDb();
    res.json({ success: true });
  });

  // Antwort festhalten. Senden über den Anschluss kommt mit dem Kleinanzeigen-/E-Mail-Anschluss;
  // bis dahin gilt sie als "selbst verschickt" (kopiert und im Portal abgeschickt).
  app.post('/api/ll/contacts/:id/messages', guard, (req, res) => {
    const uid = req.session.userId;
    const c = own('ll_contacts', req.params.id, uid);
    if (!c) return res.status(404).json({ error: 'Interessent nicht gefunden' });
    const body = str(req.body?.body, 20000);
    if (!body) return res.status(400).json({ error: 'Die Nachricht ist leer' });
    const template = req.body?.template_id ? own('ll_templates', req.body.template_id, uid) : null;
    ll.addReply(uid, c, body, { status: 'manual', template });
    saveDb();
    res.json({ success: true, stage_id: dbGet('SELECT stage_id FROM ll_contacts WHERE id=?', [c.id]).stage_id });
  });

  // Vorlage für einen Interessenten ausfüllen (zum Einfügen ins Antwortfeld)
  app.post('/api/ll/contacts/:id/render', guard, (req, res) => {
    const uid = req.session.userId;
    const c = own('ll_contacts', req.params.id, uid);
    const t = own('ll_templates', req.body?.template_id, uid);
    if (!c || !t) return res.status(404).json({ error: 'Nicht gefunden' });
    res.json(ll.renderFor(uid, t.body, c));
  });

  // Vorschau beim Bearbeiten: Beispiel-Interessent, optional eine echte Anzeige (für Titel/Nummer/Termine)
  app.post('/api/ll/templates/preview', guard, (req, res) => {
    const uid = req.session.userId;
    const ad = req.body?.ad_id ? own('ll_ads', req.body.ad_id, uid) : null;
    res.json(Templates.render(str(req.body?.body, 5000), {
      contact: { name: 'Alex Beispiel' },
      ad: ad || { title: 'Helle 2-Zimmer-Wohnung', ad_ref: '1234567890', viewing_slots: 'Di, 18:00 Uhr\nSa, 11:00 Uhr' },
      settings: ll.settingsOf(uid) }));
  });

  // ── Vorlagen und Unterschrift ──
  app.get('/api/ll/templates', guard, (req, res) => {
    const uid = req.session.userId;
    res.json({ templates: ll.templatesOf(uid), placeholders: Templates.PLACEHOLDERS, signature: ll.settingsOf(uid).signature });
  });
  function templateInput(uid, b) {
    const name = str(b.name, 60);
    if (!name) return { error: 'Bitte einen Namen angeben' };
    const body = str(b.body, 5000);
    if (!body) return { error: 'Die Vorlage ist leer' };
    if (b.stage_id != null && !own('ll_stages', b.stage_id, uid)) return { error: 'Unbekannte Stufe' };
    const adIds = Array.isArray(b.ad_ids) ? [...new Set(b.ad_ids.map(Number))].filter(id => own('ll_ads', id, uid)).slice(0, 100) : [];
    return { value: [name, body, b.stage_id ?? null, b.auto_first ? 1 : 0, JSON.stringify(adIds)] };
  }
  app.post('/api/ll/templates', guard, (req, res) => {
    const uid = req.session.userId;
    if (ll.templatesOf(uid).length >= 30) return res.status(400).json({ error: 'Höchstens 30 Vorlagen' });
    const { value, error } = templateInput(uid, req.body || {});
    if (error) return res.status(400).json({ error });
    dbRun('INSERT INTO ll_templates (user_id,name,body,stage_id,auto_first,ad_ids_json,position) VALUES (?,?,?,?,?,?,?)',
      [uid, ...value, ll.templatesOf(uid).length]);
    saveDb();
    res.json({ success: true, templates: ll.templatesOf(uid) });
  });
  app.patch('/api/ll/templates/:id', guard, (req, res) => {
    const uid = req.session.userId;
    const t = own('ll_templates', req.params.id, uid);
    if (!t) return res.status(404).json({ error: 'Vorlage nicht gefunden' });
    const { value, error } = templateInput(uid, { ...t, ad_ids: JSON.parse(t.ad_ids_json || '[]'), ...req.body });
    if (error) return res.status(400).json({ error });
    dbRun('UPDATE ll_templates SET name=?, body=?, stage_id=?, auto_first=?, ad_ids_json=? WHERE id=?', [...value, t.id]);
    saveDb();
    res.json({ success: true, templates: ll.templatesOf(uid) });
  });
  app.delete('/api/ll/templates/:id', guard, (req, res) => {
    const uid = req.session.userId;
    const t = own('ll_templates', req.params.id, uid);
    if (!t) return res.status(404).json({ error: 'Vorlage nicht gefunden' });
    dbRun('DELETE FROM ll_templates WHERE id=?', [t.id]);
    saveDb();
    res.json({ success: true, templates: ll.templatesOf(uid) });
  });
  app.patch('/api/ll/settings', guard, (req, res) => {
    const uid = req.session.userId;
    ll.settingsOf(uid);
    const b = req.body || {};
    if (b.signature !== undefined) dbRun('UPDATE ll_settings SET signature=? WHERE user_id=?', [str(b.signature, 500), uid]);
    if (b.retention_months !== undefined) {
      const m = Number(b.retention_months);
      if (![0, 1, 3, 6, 12, 24].includes(m)) return res.status(400).json({ error: 'Ungültige Frist' });
      dbRun('UPDATE ll_settings SET retention_months=? WHERE user_id=?', [m, uid]);
    }
    saveDb();
    res.json({ success: true, settings: ll.settingsOf(uid) });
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
    dbRun('UPDATE ll_templates SET stage_id=NULL WHERE user_id=? AND stage_id=?', [uid, st.id]);
    dbRun('DELETE FROM ll_stages WHERE id=?', [st.id]);
    saveDb();
    res.json({ success: true, stages: ll.stagesOf(uid), movedTo: fallback.name });
  });

  // ── Aufbewahrung ──
  app.get('/api/ll/retention', guard, (req, res) => {
    const uid = req.session.userId, months = ll.settingsOf(uid).retention_months;
    res.json({ months, due_soon: ll.expiredIds(uid, months, 14).length });
  });
  app.get('/api/ll/ads/:id/cleanup', guard, (req, res) => {
    const a = own('ll_ads', req.params.id, req.session.userId);
    if (!a) return res.status(404).json({ error: 'Anzeige nicht gefunden' });
    res.json(ll.adCleanup(req.session.userId, a.id));
  });
  app.post('/api/ll/ads/:id/cleanup', guard, (req, res) => {
    const a = own('ll_ads', req.params.id, req.session.userId);
    if (!a) return res.status(404).json({ error: 'Anzeige nicht gefunden' });
    const r = ll.adCleanup(req.session.userId, a.id, { run: true });
    saveDb();
    res.json({ success: true, ...r });
  });

  // ── Export: Tabelle (CSV) und Druckansicht (für PDF) ──
  // Auswahl: ids=1,2,3 (die gerade sichtbaren) oder alle; optional stage=<id>
  function exportRows(uid, q) {
    const stages = ll.stagesOf(uid);
    const ids = String(q.ids || '').split(',').map(Number).filter(Boolean).slice(0, 5000);
    let rows = dbAll('SELECT * FROM ll_contacts WHERE user_id=? ORDER BY COALESCE(last_message_at, created_at) DESC', [uid]);
    if (ids.length) rows = rows.filter(c => ids.includes(c.id));
    if (q.stage) rows = rows.filter(c => c.stage_id === Number(q.stage));
    const ads = Object.fromEntries(dbAll('SELECT * FROM ll_ads WHERE user_id=?', [uid]).map(a => [a.id, a]));
    return rows.map(c => ({ c, ad: ads[c.ad_id] || null, stage: stages.find(s => s.id === c.stage_id) || null,
      profile: ll.profileOf(c), labels: ll.parse(c.labels_json, []) }));
  }
  const PROFILE_LABELS = { phone: 'Telefon', email: 'E-Mail', move_in: 'Einzug ab', persons: 'Personen', occupation: 'Beruf',
    income: 'Nettoeinkommen', cost_coverage: 'Kostenübernahme', guarantor: 'Bürgschaft', pets: 'Haustiere', smoker: 'Raucher', children: 'Kinder' };
  const DOC_LABELS = { schufa: 'SCHUFA', income_proof: 'Einkommensnachweise', rent_free: 'Mietschuldenfreiheit', id: 'Ausweis', self_disclosure: 'Selbstauskunft' };
  const thumbText = t => t === 1 ? 'Daumen hoch' : t === -1 ? 'Daumen runter' : '';
  const docsText = p => Object.keys(DOC_LABELS).filter(k => p.docs && p.docs[k]).map(k => DOC_LABELS[k]).join(', ');
  const stamp = () => new Date().toISOString().slice(0, 10);

  app.get('/api/ll/export.csv', guard, (req, res) => {
    const uid = req.session.userId;
    // Excel (deutsch): Semikolon, UTF-8 mit BOM; Formel-Injektion verhindern (=, +, -, @ am Anfang)
    const cell = v => {
      let t = String(v ?? '').replace(/\r\n?/g, '\n');
      if (/^[=+\-@\t]/.test(t)) t = "'" + t;
      return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const head = ['Name', 'Anzeige', 'Anzeigennummer', 'Stufe', 'Bewertung', 'Labels', ...Object.values(PROFILE_LABELS), 'Unterlagen', 'Notizen',
      'Kanal', 'Nachrichten', 'Erste Nachricht', 'Letzte Nachricht'];
    const lines = exportRows(uid, req.query).map(({ c, ad, stage, profile, labels }) => {
      const m = dbGet("SELECT COUNT(*) AS n, MIN(sent_at) AS first, MAX(sent_at) AS last FROM ll_messages WHERE contact_id=?", [c.id]);
      return [c.name, ad?.title, ad?.ad_ref, stage?.name, thumbText(c.thumb), labels.join(', '), ...Object.keys(PROFILE_LABELS).map(k => k in Profile.NUM ? profile[k] : Profile.show(profile, k)),
        docsText(profile), c.notes, { kleinanzeigen: 'Kleinanzeigen', email: 'E-Mail', manual: 'von Hand' }[c.channel] || c.channel, m.n, m.first, m.last];
    });
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="interessenten-${stamp()}.csv"`);
    res.set('Cache-Control', 'no-store');
    res.send('\ufeff' + [head, ...lines].map(r => r.map(cell).join(';')).join('\r\n') + '\r\n');
  });

  // Druckansicht: eigene Seite ohne App-Rahmen, "Drucken" → als PDF speichern
  app.get('/api/ll/print', guard, (req, res) => {
    const uid = req.session.userId;
    const h = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const withMsgs = req.query.messages === '1';
    const rows = exportRows(uid, req.query);
    const body = rows.map(({ c, ad, stage, profile, labels }) => {
      const facts = Object.entries(PROFILE_LABELS).filter(([k]) => Profile.show(profile, k)).map(([k, l]) => `<dt>${h(l)}</dt><dd>${h(Profile.show(profile, k))}</dd>`).join('');
      const msgs = withMsgs ? dbAll('SELECT direction, body, sent_at FROM ll_messages WHERE contact_id=? ORDER BY sent_at, id', [c.id]) : [];
      return `<section>
        <h2>${h(c.name || 'Ohne Namen')}</h2>
        <p class="meta">${[ad && (ad.title || ad.ad_ref), stage && stage.name, thumbText(c.thumb), labels.join(', ')].filter(Boolean).map(h).join(' · ')}</p>
        ${facts ? `<dl>${facts}</dl>` : ''}
        ${docsText(profile) ? `<p><b>Unterlagen:</b> ${h(docsText(profile))}</p>` : ''}
        ${c.notes ? `<p class="notes"><b>Notizen:</b> ${h(c.notes)}</p>` : ''}
        ${msgs.map(m => `<div class="msg ${m.direction}"><small>${m.direction === 'out' ? 'Du' : h(c.name || 'Interessent')} · ${h(m.sent_at)}</small>${h(m.body)}</div>`).join('')}
      </section>`;
    }).join('');
    res.set('Cache-Control', 'no-store');
    res.type('html').send(`<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Interessenten ${stamp()}</title><style>
body{font:14px/1.45 system-ui,sans-serif;color:#111;background:#fff;max-width:820px;margin:24px auto;padding:0 16px}
h1{font-size:20px;margin:0 0 4px} h2{font-size:16px;margin:0 0 2px} .meta{color:#555;margin:0 0 8px}
section{border-top:1px solid #ccc;padding:14px 0;break-inside:avoid-page}
dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px;margin:6px 0} dt{color:#555} dd{margin:0}
.notes{white-space:pre-wrap} .msg{white-space:pre-wrap;border-left:3px solid #ddd;padding:4px 10px;margin:6px 0}
.msg.out{border-color:#c9a227} .msg small{display:block;color:#777}
.bar{display:flex;gap:8px;align-items:center;margin:8px 0 16px} button{font:inherit;padding:6px 12px;cursor:pointer}
@media print{.bar{display:none} body{margin:0}}
</style></head><body>
<h1>Interessenten</h1><p class="meta">${rows.length} Einträge · Stand ${h(new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }))}</p>
<div class="bar"><button type="button" id="print">Drucken / als PDF speichern</button><span class="meta">Enthält persönliche Daten – vertraulich behandeln.</span></div>
${body || '<p>Keine Einträge.</p>'}
<script src="/js/ll-print.js"></script></body></html>`);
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
    if (b.viewing_slots !== undefined) dbRun('UPDATE ll_ads SET viewing_slots=? WHERE id=?', [str(b.viewing_slots, 1000), a.id]);
    dbRun(`UPDATE ll_ads SET title=?, folder=?, status=?, closed_at=? WHERE id=?`, [
      b.title !== undefined ? str(b.title, 200) : a.title,
      b.folder !== undefined ? str(b.folder, 40) : a.folder,
      b.status || a.status,
      (b.status || a.status) === 'closed' ? (a.closed_at || new Date().toISOString().replace('T', ' ').slice(0, 19)) : null,
      a.id]);
    saveDb();
    res.json({ success: true, ad: dbGet('SELECT * FROM ll_ads WHERE id=?', [a.id]) });
  });
  return { guard };
}

module.exports = { init, routes, DEFAULT_STAGES, PROFILE_TEXT, PROFILE_DOCS };
