/**
 * ll-mail.js – E-Mail-Anschluss des Vermieter-Bereichs: Postfach per IMAP lesen, per SMTP antworten
 *
 * Der Vermieter verbindet sein eigenes Postfach (Gmail, GMX, WEB.DE …). Alle 5 Minuten schaut Flatswipe in
 * den Posteingang und übernimmt nur Anfragen der Portale (ll-mail-parse.js) und Antworten von Adressen, mit
 * denen schon eine Unterhaltung besteht. Andere Mails werden nicht gespeichert und nicht als gelesen markiert
 * (BODY.PEEK). Beim ersten Verbinden werden die letzten 14 Tage gelesen.
 *
 * Antworten gehen per SMTP an die Antwortadresse der Unterhaltung – bei Kleinanzeigen das Weiterleitungs-
 * Postfach, sodass die Antwort im Kleinanzeigen-Chat erscheint. Optional landet eine Kopie in "Gesendet".
 *
 * Das Passwort liegt verschlüsselt in der Datenbank (secretbox.js) und verlässt den Server nie wieder.
 * Server im privaten Netz sind gesperrt (sonst ließe sich Flatswipe als Sprungbrett ins eigene Netz
 * missbrauchen) – Selbst-Hoster mit eigenem Mailserver im LAN setzen LL_MAIL_ALLOW_PRIVATE=1.
 * Verbunden wird mit der zuvor geprüften IP (kein Umweg über eine zweite DNS-Antwort), TLS ist Pflicht.
 */
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');
const { ImapFlow } = require('imapflow');
const nodemailer = require('nodemailer');
const MailComposer = require('nodemailer/lib/mail-composer');
const { simpleParser } = require('mailparser');
const Parse = require('./ll-mail-parse');
const box = require('./secretbox');

const INTERVAL_MIN = 5;
const FIRST_DAYS = 14;
const MAX_PER_RUN = 200;
const MAX_SIZE = 5 * 1024 * 1024;
const MANUAL_MIN_MS = 30 * 1000;
const EXT_FALLBACK_MIN = 30;      // so lange darf eine Antwort auf die Erweiterung warten, bevor sie per E-Mail rausgeht
const IMAP_PORTS = [993, 143], SMTP_PORTS = [465, 587, 25];

// Anbieter: Server, und was man vorher wissen muss. saves_sent = legt per SMTP Verschicktes selbst in "Gesendet" ab.
const PRESETS = [
  { id: 'gmail', name: 'Gmail', match: ['gmail.com', 'googlemail.com'], imap: ['imap.gmail.com', 993], smtp: ['smtp.gmail.com', 465], saves_sent: true,
    hint: 'Google verlangt ein App-Passwort: Google-Konto → Sicherheit → Bestätigung in zwei Schritten → App-Passwörter.' },
  { id: 'gmx', name: 'GMX', match: ['gmx.de', 'gmx.net', 'gmx.at', 'gmx.ch'], imap: ['imap.gmx.net', 993], smtp: ['mail.gmx.net', 587],
    hint: 'Bei GMX zuerst in den E-Mail-Einstellungen „POP3/IMAP Abruf“ erlauben.' },
  { id: 'webde', name: 'WEB.DE', match: ['web.de'], imap: ['imap.web.de', 993], smtp: ['smtp.web.de', 587],
    hint: 'Bei WEB.DE zuerst in den E-Mail-Einstellungen „POP3/IMAP Abruf“ erlauben.' },
  { id: 'tonline', name: 'T-Online', match: ['t-online.de', 'magenta.de'], imap: ['secureimap.t-online.de', 993], smtp: ['securesmtp.t-online.de', 465],
    hint: 'T-Online braucht das eigene E-Mail-Passwort (im Kundencenter festlegen), nicht das Passwort fürs Kundencenter.' },
  { id: 'outlook', name: 'Outlook / Hotmail', match: ['outlook.com', 'outlook.de', 'hotmail.com', 'hotmail.de', 'live.com', 'live.de', 'msn.com'],
    imap: ['outlook.office365.com', 993], smtp: ['smtp-mail.outlook.com', 587], saves_sent: true,
    hint: 'Microsoft lässt bei vielen Konten keine Anmeldung mit Passwort mehr zu. Scheitert sie, geht Outlook hier derzeit nicht.' },
  { id: 'icloud', name: 'iCloud', match: ['icloud.com', 'me.com', 'mac.com'], imap: ['imap.mail.me.com', 993], smtp: ['smtp.mail.me.com', 587],
    hint: 'Apple verlangt ein app-spezifisches Passwort: account.apple.com → Anmeldung und Sicherheit.' },
  { id: 'posteo', name: 'Posteo', match: ['posteo.de', 'posteo.net'], imap: ['posteo.de', 993], smtp: ['posteo.de', 465] },
  { id: 'mailboxorg', name: 'mailbox.org', match: ['mailbox.org'], imap: ['imap.mailbox.org', 993], smtp: ['smtp.mailbox.org', 465] },
  { id: 'ionos', name: 'IONOS (1&1)', match: [], imap: ['imap.ionos.de', 993], smtp: ['smtp.ionos.de', 465] },
  { id: 'strato', name: 'Strato', match: [], imap: ['imap.strato.de', 993], smtp: ['smtp.strato.de', 465] },
];

const allowPrivate = () => process.env.LL_MAIL_ALLOW_PRIVATE === '1';
const insecure = () => process.env.LL_MAIL_INSECURE === '1';      // nur für die Tests (Klartext, beliebige Ports)
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const toDb = d => (d instanceof Date && !isNaN(d) ? d : new Date()).toISOString().replace('T', ' ').slice(0, 19);

class MailError extends Error { constructor(msg, kind = 'other') { super(msg); this.kind = kind; } }

// ── Netz: nur öffentliche Server ──
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
  return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff');
}
async function resolveHost(host) {
  host = String(host || '').trim().toLowerCase();
  if (!host || host.length > 253 || !(net.isIP(host) || /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host)))
    throw new MailError('Ungültiger Servername', 'config');
  let addrs;
  try { addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }); }
  catch (_) { throw new MailError(`Server „${host}“ nicht gefunden – bitte die Adresse prüfen`, 'config'); }
  if (!addrs.length) throw new MailError(`Server „${host}“ nicht gefunden`, 'config');
  if (!allowPrivate() && addrs.some(a => privateIp(a.address))) throw new MailError('Dieser Server liegt in einem privaten Netz – das ist hier nicht erlaubt', 'config');
  return { ip: addrs[0].address, servername: net.isIP(host) ? undefined : host };
}

// Fehler der Bibliotheken → verständlicher Text (ohne Zugangsdaten)
function explain(e, preset) {
  if (e instanceof MailError) return e;
  const code = e && (e.code || e.serverResponseCode) || '';
  const msg = String(e && (e.responseText || e.response || e.message) || '');
  if (e && (e.authenticationFailed || code === 'EAUTH' || code === 'AUTHENTICATIONFAILED' || /auth|login|credentials|password/i.test(msg) && /fail|invalid|denied|reject|incorrect/i.test(msg)))
    return new MailError('Anmeldung abgelehnt – Benutzername und Passwort prüfen.' + (preset && preset.hint ? ' ' + preset.hint : ''), 'auth');
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|altnames|certificate/i.test(code + ' ' + msg)) return new MailError('Das Zertifikat des Servers ist ungültig – Servername prüfen', 'config');
  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ESOCKET' || code === 'ECONNECTION' || code === 'NoConnection' || /timeout|timed out|ECONNRESET/i.test(code + ' ' + msg))
    return new MailError('Server nicht erreichbar – Servername und Port prüfen, später erneut versuchen', 'net');
  if (/STARTTLS|TLS/i.test(msg)) return new MailError('Der Server bietet keine verschlüsselte Verbindung an', 'config');
  return new MailError('Verbindung fehlgeschlagen: ' + msg.replace(/\s+/g, ' ').slice(0, 160), 'other');
}

async function imapConnect(acc, pass) {
  const { ip, servername } = await resolveHost(acc.imap_host);
  const secure = acc.imap_port === 993 || (!insecure() && acc.imap_port !== 143);
  const c = new ImapFlow({
    host: ip, servername, port: acc.imap_port, secure, doSTARTTLS: secure ? undefined : !insecure(),
    auth: { user: acc.username, pass }, logger: false, emitLogs: false, disableAutoIdle: true,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 60000,
    tls: { rejectUnauthorized: !insecure(), servername },
  });
  c.on('error', () => {});
  await c.connect();
  return c;
}
async function smtpTransport(acc, pass) {
  const { ip, servername } = await resolveHost(acc.smtp_host);
  return nodemailer.createTransport({
    host: ip, port: acc.smtp_port, secure: acc.smtp_port === 465, requireTLS: acc.smtp_port !== 465 && !insecure(), ignoreTLS: insecure() && acc.smtp_port !== 465,
    auth: { user: acc.username, pass }, tls: { servername, rejectUnauthorized: !insecure() },
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 60000,
  });
}

function init(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ll_mail_accounts (
      user_id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT DEFAULT '', preset TEXT DEFAULT '',
      imap_host TEXT, imap_port INTEGER, smtp_host TEXT, smtp_port INTEGER, username TEXT, password_enc TEXT,
      enabled INTEGER DEFAULT 1, save_sent INTEGER DEFAULT 1, sent_folder TEXT DEFAULT '',
      uidvalidity TEXT, last_uid INTEGER DEFAULT 0, since TEXT,
      status TEXT DEFAULT 'new', last_error TEXT DEFAULT '', last_sync DATETIME, fail_count INTEGER DEFAULT 0, next_try DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

function create(ll, { dbAll, dbGet, dbRun, saveDb, dataDir }) {
  const accOf = uid => dbGet('SELECT * FROM ll_mail_accounts WHERE user_id=?', [uid]);
  const presetOf = acc => PRESETS.find(p => p.id === acc.preset) || null;
  const passOf = acc => box.open(dataDir, acc.password_enc);
  const running = new Set();
  const lastManual = new Map();

  function view(acc) {
    if (!acc) return null;
    return { email: acc.email, name: acc.name, preset: acc.preset, imap_host: acc.imap_host, imap_port: acc.imap_port, smtp_host: acc.smtp_host,
             smtp_port: acc.smtp_port, username: acc.username, enabled: !!acc.enabled, save_sent: !!acc.save_sent, sent_folder: acc.sent_folder || '',
             status: acc.status, last_error: acc.last_error || '', last_sync: acc.last_sync, interval_min: INTERVAL_MIN };
  }
  function fail(uid, err) {
    const acc = accOf(uid);
    const n = (acc && acc.fail_count || 0) + 1;
    // Anmeldefehler: schnell seltener versuchen (Anbieter sperren sonst das Konto), Netzfehler: mäßig
    const waitMin = err.kind === 'auth' ? Math.min(360, 15 * 2 ** (n - 1)) : Math.min(60, 5 * n);
    dbRun(`UPDATE ll_mail_accounts SET status='error', last_error=?, fail_count=?, next_try=datetime('now', ?), updated_at=CURRENT_TIMESTAMP WHERE user_id=?`,
      [err.message.slice(0, 300), n, `+${waitMin} minutes`, uid]);
    saveDb();
  }
  const ok = uid => dbRun("UPDATE ll_mail_accounts SET status='ok', last_error='', fail_count=0, next_try=NULL, last_sync=?, updated_at=CURRENT_TIMESTAMP WHERE user_id=?", [now(), uid]);

  // Verbindung prüfen (beim Einrichten): IMAP anmelden + Ordner "Gesendet" suchen, SMTP anmelden
  async function test(acc, pass) {
    let sent = '';
    let c;
    try {
      c = await imapConnect(acc, pass);
      const list = await c.list();
      sent = (list.find(f => f.specialUse === '\\Sent') || list.find(f => /^(sent|gesendet|gesendete (objekte|elemente))$/i.test(f.name)) || {}).path || '';
      await c.logout();
    } catch (e) { try { c && c.close(); } catch (_) {} const err = explain(e, presetOf(acc)); err.message = 'Posteingang (IMAP): ' + err.message; throw err; }
    try { await (await smtpTransport(acc, pass)).verify(); }
    catch (e) { const err = explain(e, presetOf(acc)); err.message = 'Postausgang (SMTP): ' + err.message; throw err; }
    return { sent_folder: sent };
  }

  // ── Abholen ──
  async function poll(uid, { manual = false } = {}) {
    const acc = accOf(uid);
    if (!acc || !acc.enabled) return { skipped: true };
    const pass = passOf(acc);
    if (!pass) { fail(uid, new MailError('Gespeichertes Passwort nicht lesbar – bitte das Postfach neu verbinden', 'auth')); return { error: 'Passwort fehlt' }; }
    let c, imported = 0, contacts = 0, autoReplies = 0;
    try {
      c = await imapConnect(acc, pass);
      const lock = await c.getMailboxLock('INBOX', { readOnly: true });
      try {
        const validity = String(c.mailbox.uidValidity);
        const fresh = acc.uidvalidity !== validity || !acc.last_uid;
        let uids;
        if (fresh) uids = await c.search({ since: new Date(acc.since ? Date.parse(acc.since.replace(' ', 'T') + 'Z') : Date.now() - FIRST_DAYS * 864e5) }, { uid: true });
        else uids = (await c.search({ uid: `${acc.last_uid + 1}:*` }, { uid: true })).filter(u => u > acc.last_uid);
        uids = (uids || []).sort((a, b) => a - b).slice(-MAX_PER_RUN);
        const known = new Set(dbAll('SELECT mail_ref FROM ll_contacts WHERE user_id=? AND mail_ref IS NOT NULL', [uid]).map(r => r.mail_ref));
        // beim ersten Mal gilt alles, was schon da ist, als gesehen (auch ältere Mails mit höherer UID)
        let maxUid = fresh ? Math.max(0, Number(c.mailbox.uidNext || 1) - 1) : acc.last_uid;
        const wanted = [];
        if (uids.length) for await (const m of c.fetch(uids, { uid: true, envelope: true, size: true, internalDate: true }, { uid: true })) {
          maxUid = Math.max(maxUid, m.uid);
          if (m.size <= MAX_SIZE && Parse.worthFetching(m.envelope || {}, known)) wanted.push(m);
        }
        const newContacts = new Set();
        for (const w of wanted) {
          const full = await c.fetchOne(String(w.uid), { source: true }, { uid: true });
          if (!full || !full.source) continue;
          const mail = await simpleParser(full.source, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
          const r = Parse.parseInquiry(mail, { known });
          if (!r) continue;
          const date = mail.date && mail.date <= new Date(Date.now() + 3600e3) ? mail.date : w.internalDate;
          const extId = 'mail:' + (r.msg_id || crypto.createHash('sha1').update(`${r.reply_to}|${toDb(date)}|${mail.subject}`).digest('hex'));
          const res = ll.importMessage(uid, {
            channel: r.portal === 'kleinanzeigen' ? 'kleinanzeigen' : 'email', name: r.name,
            ad: r.ad && (r.ad.ad_ref || r.ad.title) ? { platform: r.platform || 'email', ad_ref: r.ad.ad_ref, title: r.ad.title } : null,
            mail: r.reply_to ? { ref: r.reply_to, subject: mail.subject || '', msg_id: r.msg_id } : null,
            direction: 'in', body: r.body, sent_at: toDb(date), ext_id: extId, noAuto: true,
          });
          if (r.reply_to) known.add(r.reply_to);
          if (res.isNewMessage) imported++;
          if (res.isNewContact) { contacts++; newContacts.add(res.contactId); }
        }
        for (const id of newContacts) if (ll.autoReplyIfFresh(uid, id)) autoReplies++;
        dbRun('UPDATE ll_mail_accounts SET uidvalidity=?, last_uid=? WHERE user_id=?', [validity, maxUid, uid]);
      } finally { lock.release(); }
      await c.logout();
      ok(uid);
      saveDb();
    } catch (e) {
      try { c && c.close(); } catch (_) {}
      const err = explain(e, presetOf(acc));
      fail(uid, err);
      return { error: err.message };
    }
    await sendQueued(uid, { force: true });
    return { imported, contacts, auto_replies: autoReplies };
  }

  // ── Senden ──
  function reroute(uid) {
    // Ohne Weg gemerkte (z. B. automatische Antwort vor dem Verbinden) → jetzt einen wählen
    for (const m of dbAll(`SELECT m.id, m.contact_id FROM ll_messages m JOIN ll_contacts c ON c.id = m.contact_id
                           WHERE c.user_id=? AND m.status='queued' AND m.via IS NULL`, [uid])) {
      const via = ll.pickVia(uid, dbGet('SELECT * FROM ll_contacts WHERE id=?', [m.contact_id]));
      if (via) dbRun('UPDATE ll_messages SET via=? WHERE id=?', [via, m.id]);
    }
    // Erweiterung meldet sich nicht (Browser zu) → nach einer Weile per E-Mail
    for (const m of dbAll(`SELECT m.id, m.contact_id FROM ll_messages m JOIN ll_contacts c ON c.id = m.contact_id
                           WHERE c.user_id=? AND m.status='queued' AND m.via='ext' AND m.sent_at < datetime('now', ?)`, [uid, `-${EXT_FALLBACK_MIN} minutes`])) {
      const o = ll.sendOptions(uid, dbGet('SELECT * FROM ll_contacts WHERE id=?', [m.contact_id]));
      if (o.mail && !o.ext_fresh) dbRun("UPDATE ll_messages SET via='mail' WHERE id=?", [m.id]);
    }
    // Abgebrochen (Server-Neustart mitten im Senden): nicht blind wiederholen
    dbRun(`UPDATE ll_messages SET status='failed', error='Unklar, ob die E-Mail rausging – bitte im Postfach unter „Gesendet“ nachsehen'
           WHERE status='sending' AND via='mail' AND claimed_at < datetime('now', '-10 minutes') AND contact_id IN (SELECT id FROM ll_contacts WHERE user_id=?)`, [uid]);
  }

  const sendAgain = new Set();
  async function sendQueued(uid, { force = false } = {}) {
    if (running.has('send:' + uid)) { sendAgain.add(uid); return; }     // läuft schon → danach gleich noch einmal
    running.add('send:' + uid);
    try {
      reroute(uid);
      const acc = accOf(uid);
      // Nach abgelehnter Anmeldung nicht bei jeder neuen Antwort erneut anmelden (Anbieter sperren sonst) – der Abruf versucht es wieder
      if (!force && acc && acc.next_try && Date.parse(acc.next_try.replace(' ', 'T') + 'Z') > Date.now()) return;
      const items = acc && acc.enabled ? dbAll(`SELECT m.id, m.body, c.id AS contact_id FROM ll_messages m JOIN ll_contacts c ON c.id = m.contact_id
                                               WHERE c.user_id=? AND m.status='queued' AND m.via='mail' AND c.mail_ref IS NOT NULL ORDER BY m.id LIMIT 20`, [uid]) : [];
      if (!items.length) { saveDb(); return; }
      const pass = passOf(acc);
      let transport;
      try { transport = await smtpTransport(acc, pass); } catch (e) { fail(uid, explain(e, presetOf(acc))); return; }
      const copies = [];
      for (const it of items) {
        const c = dbGet('SELECT * FROM ll_contacts WHERE id=?', [it.contact_id]);
        const ad = c.ad_id ? dbGet('SELECT title FROM ll_ads WHERE id=?', [c.ad_id]) : null;
        const subj = String(c.mail_subject || '').trim() || (ad && ad.title) || 'Deine Anfrage';
        const domain = acc.email.split('@')[1] || 'flatswipe.local';
        const messageId = `<${crypto.randomUUID()}@${domain}>`;
        const mail = {
          from: { name: acc.name || '', address: acc.email }, to: c.mail_ref, subject: /^\s*(re|aw)\s*:/i.test(subj) ? subj : 'Re: ' + subj,
          text: it.body, messageId, date: new Date(),
          ...(c.mail_msgid ? { inReplyTo: c.mail_msgid, references: [c.mail_msgid] } : {}),
        };
        dbRun("UPDATE ll_messages SET status='sending', claimed_at=CURRENT_TIMESTAMP WHERE id=?", [it.id]);
        saveDb();
        try {
          const raw = await new MailComposer(mail).compile().build();
          await transport.sendMail({ envelope: { from: acc.email, to: [c.mail_ref] }, raw });
          dbRun("UPDATE ll_messages SET status='sent', error='', ext_id=?, sent_at=CURRENT_TIMESTAMP WHERE id=?", ['mail:' + messageId, it.id]);
          copies.push(raw);
        } catch (e) {
          const err = explain(e, presetOf(acc));
          dbRun("UPDATE ll_messages SET status='failed', error=? WHERE id=?", [err.message.slice(0, 300), it.id]);
          if (err.kind === 'auth' || err.kind === 'net') { fail(uid, err); break; }
        }
        saveDb();
      }
      try { transport.close(); } catch (_) {}
      // Kopie in "Gesendet" (sonst fehlen die Antworten im eigenen Mailprogramm) – Fehler hier stören das Senden nicht
      if (copies.length && acc.save_sent && acc.sent_folder) {
        let c;
        try { c = await imapConnect(acc, pass); for (const raw of copies) await c.append(acc.sent_folder, raw, ['\\Seen']); await c.logout(); }
        catch (_) { try { c && c.close(); } catch (__) {} }
      }
    } finally {
      running.delete('send:' + uid); saveDb();
      if (sendAgain.delete(uid)) setImmediate(() => sendQueued(uid).catch(() => {}));
    }
  }

  async function run(uid, opts) {
    if (running.has(uid)) return { busy: true };
    running.add(uid);
    try { return await poll(uid, opts); } finally { running.delete(uid); }
  }
  async function tickAll() {
    const due = dbAll(`SELECT a.user_id FROM ll_mail_accounts a JOIN users u ON u.id = a.user_id
                       WHERE a.enabled=1 AND u.landlord=1 AND (a.next_try IS NULL OR a.next_try <= datetime('now'))`);
    for (const { user_id } of due) { try { await run(user_id); } catch (e) { console.error('[E-Mail] Abruf:', e.message); } }
  }
  ll.onQueued((uid, via) => { if (via === 'mail') sendQueued(uid).catch(e => console.error('[E-Mail] Senden:', e.message)); });

  return { accOf, view, test, run, tickAll, sendQueued, presetOf, passOf, lastManual };
}

function routes(app, mail, { dbGet, dbRun, saveDb, guard, testLimiter, dataDir }) {
  const str = (v, max) => (typeof v === 'string' ? v : '').trim().slice(0, max);
  const publicPresets = PRESETS.map(({ id, name, match, imap, smtp, hint, saves_sent }) => ({ id, name, match, imap, smtp, hint: hint || '', saves_sent: !!saves_sent }));

  app.get('/api/ll/mail', guard, (req, res) => res.json({ account: mail.view(mail.accOf(req.session.userId)), presets: publicPresets, interval_min: INTERVAL_MIN }));

  // Einrichten/ändern: erst die Verbindung prüfen, nur bei Erfolg speichern
  app.put('/api/ll/mail', guard, testLimiter, async (req, res) => {
    const uid = req.session.userId;
    const b = req.body || {};
    const old = mail.accOf(uid);
    const email = str(b.email, 200).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Bitte eine gültige E-Mail-Adresse angeben' });
    const acc = {
      email, name: str(b.name, 100), preset: PRESETS.some(p => p.id === b.preset) ? b.preset : '',
      imap_host: str(b.imap_host, 253).toLowerCase(), imap_port: Number(b.imap_port), smtp_host: str(b.smtp_host, 253).toLowerCase(), smtp_port: Number(b.smtp_port),
      username: str(b.username, 200) || email,
    };
    if (!acc.imap_host || !acc.smtp_host) return res.status(400).json({ error: 'Bitte die Server angeben' });
    if (!insecure() && (!IMAP_PORTS.includes(acc.imap_port) || !SMTP_PORTS.includes(acc.smtp_port)))
      return res.status(400).json({ error: `Erlaubte Ports: IMAP ${IMAP_PORTS.join('/')}, SMTP ${SMTP_PORTS.join('/')}` });
    if (insecure() && !(acc.imap_port > 0 && acc.imap_port < 65536 && acc.smtp_port > 0 && acc.smtp_port < 65536)) return res.status(400).json({ error: 'Ungültiger Port' });
    // Passwort leer lassen = bisheriges behalten (nur wenn Server und Benutzer gleich bleiben)
    const same = old && old.imap_host === acc.imap_host && old.smtp_host === acc.smtp_host && old.username === acc.username;
    const pass = typeof b.password === 'string' && b.password ? b.password.slice(0, 500) : (same ? mail.passOf(old) : null);
    if (!pass) return res.status(400).json({ error: 'Bitte das Passwort angeben' });
    let t;
    try { t = await mail.test(acc, pass); } catch (e) { return res.status(400).json({ error: e.message }); }
    const sameBox = old && old.imap_host === acc.imap_host && old.username === acc.username;
    const saveSent = b.save_sent !== undefined ? (b.save_sent ? 1 : 0) : old ? old.save_sent : (PRESETS.find(p => p.id === acc.preset)?.saves_sent ? 0 : 1);
    if (old) {
      dbRun(`UPDATE ll_mail_accounts SET email=?, name=?, preset=?, imap_host=?, imap_port=?, smtp_host=?, smtp_port=?, username=?, password_enc=?, enabled=1,
             save_sent=?, sent_folder=?, status='ok', last_error='', fail_count=0, next_try=NULL, updated_at=CURRENT_TIMESTAMP
             ${sameBox ? '' : ", uidvalidity=NULL, last_uid=0, since=datetime('now', '-" + FIRST_DAYS + " days')"} WHERE user_id=?`,
        [acc.email, acc.name, acc.preset, acc.imap_host, acc.imap_port, acc.smtp_host, acc.smtp_port, acc.username, box.seal(dataDir, pass), saveSent, t.sent_folder, uid]);
    } else {
      dbRun(`INSERT INTO ll_mail_accounts (user_id, email, name, preset, imap_host, imap_port, smtp_host, smtp_port, username, password_enc, save_sent, sent_folder, status, since)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'ok', datetime('now', ?))`,
        [uid, acc.email, acc.name, acc.preset, acc.imap_host, acc.imap_port, acc.smtp_host, acc.smtp_port, acc.username, box.seal(dataDir, pass), saveSent, t.sent_folder, `-${FIRST_DAYS} days`]);
    }
    saveDb();
    mail.run(uid).catch(() => {});      // erster Abruf im Hintergrund
    res.json({ success: true, account: mail.view(mail.accOf(uid)) });
  });

  // Kleinigkeiten ohne neue Prüfung: pausieren, Absendername, Kopie in "Gesendet"
  app.patch('/api/ll/mail', guard, (req, res) => {
    const uid = req.session.userId;
    if (!mail.accOf(uid)) return res.status(404).json({ error: 'Kein Postfach verbunden' });
    const b = req.body || {};
    if (b.enabled !== undefined) dbRun("UPDATE ll_mail_accounts SET enabled=?, next_try=NULL, fail_count=0 WHERE user_id=?", [b.enabled ? 1 : 0, uid]);
    if (b.save_sent !== undefined) dbRun('UPDATE ll_mail_accounts SET save_sent=? WHERE user_id=?', [b.save_sent ? 1 : 0, uid]);
    if (b.name !== undefined) dbRun('UPDATE ll_mail_accounts SET name=? WHERE user_id=?', [str(b.name, 100), uid]);
    saveDb();
    res.json({ success: true, account: mail.view(mail.accOf(uid)) });
  });

  app.post('/api/ll/mail/sync', guard, async (req, res) => {
    const uid = req.session.userId;
    const acc = mail.accOf(uid);
    if (!acc) return res.status(404).json({ error: 'Kein Postfach verbunden' });
    if (!acc.enabled) return res.status(400).json({ error: 'Der Abruf ist pausiert' });
    if (!insecure() && Date.now() - (mail.lastManual.get(uid) || 0) < MANUAL_MIN_MS) return res.status(429).json({ error: 'Gerade erst abgerufen – bitte einen Moment warten' });
    mail.lastManual.set(uid, Date.now());
    const r = await mail.run(uid, { manual: true });
    if (r.busy) return res.json({ success: true, busy: true, account: mail.view(mail.accOf(uid)) });
    if (r.error) return res.status(502).json({ error: r.error, account: mail.view(mail.accOf(uid)) });
    res.json({ success: true, ...r, account: mail.view(mail.accOf(uid)) });
  });

  // Trennen: Zugangsdaten weg, Unterhaltungen bleiben; wartende E-Mail-Antworten verlieren ihren Weg
  app.delete('/api/ll/mail', guard, (req, res) => {
    const uid = req.session.userId;
    dbRun('DELETE FROM ll_mail_accounts WHERE user_id=?', [uid]);
    dbRun(`UPDATE ll_messages SET via=NULL WHERE status='queued' AND via='mail' AND contact_id IN (SELECT id FROM ll_contacts WHERE user_id=?)`, [uid]);
    saveDb();
    res.json({ success: true, account: null });
  });
}

module.exports = { init, create, routes, PRESETS, privateIp, INTERVAL_MIN };
