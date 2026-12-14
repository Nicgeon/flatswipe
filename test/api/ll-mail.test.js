// E-Mail-Anschluss: Postfach verbinden (Prüfung vor dem Speichern, Passwort verschlüsselt), Abruf nur von Anfragen,
// automatische Antwort per SMTP an das Weiterleitungs-Postfach, Antworten per E-Mail, Zusammenführen mit der
// Erweiterung (gleiche Anzeige + Vorname, Doppelte fallen weg), Wahl des Sendewegs, Fehler, Trennen, nur eigene Daten.
// Alle Namen und Texte frei erfunden.
const fs = require('fs');
const { startMailServers } = require('../helpers/mail');
const B = process.env.TEST_BASE;
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const client = () => { let cookie = ''; return async (method, p, body) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const j = await r.json().catch(() => ({})); j._status = r.status; return j; }; };
const ext = token => async (method, p, body) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Flatswipe-Ext': '0.2.0', 'X-Flatswipe-Caps': 'sync,send' },
    body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); j._status = r.status; return j; };

(async () => {
  const M = await startMailServers();
  const V = client(), X = client();
  await V('POST', '/api/auth/register', { username: 'Vera', email: 'vera@x.de', password: 'secret123' });
  await X('POST', '/api/auth/register', { username: 'Xaver', email: 'xaver@x.de', password: 'secret123' });
  ok((await V('GET', '/api/ll/mail'))._status === 403, 'needs landlord mode');
  await V('PUT', '/api/user/landlord', { enabled: true }); await X('PUT', '/api/user/landlord', { enabled: true });
  const syncNow = async (C = V) => { for (let i = 0; i < 50; i++) { const r = await C('POST', '/api/ll/mail/sync'); if (!r.busy) return r; await sleep(100); } };

  let g = await V('GET', '/api/ll/mail');
  ok(g.account === null && g.presets.some(p => p.id === 'gmail' && p.imap[0] === 'imap.gmail.com' && p.hint) && g.interval_min === 5, 'not connected, presets with hints');

  // Vorlage "Erste Antwort" automatisch
  const tpl = (await V('GET', '/api/ll/templates')).templates[0];
  await V('PATCH', `/api/ll/templates/${tpl.id}`, { auto_first: true });

  // Posteingang vorbereiten
  const now = Date.now();
  await M.deliver({ from: '"Lena über Kleinanzeigen" <lena-r1@mail.kleinanzeigen.de>', subject: 'Nutzer-Anfrage zu deiner Anzeige "Helle 2-Zimmer-Wohnung"', id: '<ka-1@test>',
    body: 'Nachricht von Lena\n\nHallo, ist die Wohnung noch frei? Ich arbeite als Pflegerin und bin Nichtraucherin.\n\nAnzeigennummer: 3012345678\nAntworte einfach auf diese E-Mail.', date: new Date(now - 600e3) });
  await M.deliver({ from: 'ImmoScout24 <noreply@immobilienscout24.de>', replyTo: '"Mia Kern" <mia.kern@example.com>', subject: 'Kontaktanfrage zu Ihrem Objekt: Ruhige Wohnung am Park',
    id: '<is-1@test>', body: 'Guten Tag, ich interessiere mich für die Wohnung.\nMia Kern\n\nScout-ID: 154321987', date: new Date(now - 3 * 86400e3) });
  await M.deliver({ from: 'Kleinanzeigen <noreply@kleinanzeigen.de>', subject: 'Deine Anzeige läuft bald ab', body: 'Verlängern?' });
  await M.deliver({ from: 'Oma <oma@example.org>', subject: 'Weihnachten', body: 'Kommst du? (privat)' });
  await M.deliver({ from: '"Alt über Kleinanzeigen" <alt-r1@mail.kleinanzeigen.de>', subject: 'Nutzer-Anfrage zu deiner Anzeige "Helle 2-Zimmer-Wohnung"',
    body: 'Nachricht von Alt\n\nVor drei Wochen gefragt\n\nAnzeigennummer: 3012345678', date: new Date(now - 21 * 86400e3) });

  const base = { email: 'vera@example.org', name: 'Vera Vermieterin', imap_host: '127.0.0.1', imap_port: M.imapPort, smtp_host: '127.0.0.1', smtp_port: M.smtpPort };
  let r = await V('PUT', '/api/ll/mail', { ...base, password: 'falsch' });
  ok(r._status === 400 && /IMAP.*Anmeldung abgelehnt/.test(r.error), 'wrong password → clear error, nothing saved');
  ok((await V('GET', '/api/ll/mail')).account === null, 'nothing saved after a failed test');
  r = await V('PUT', '/api/ll/mail', { ...base, imap_host: 'gibt-es-nicht.invalid', password: M.pass });
  ok(r._status === 400 && /nicht gefunden/.test(r.error), 'unknown server → clear error');
  r = await V('PUT', '/api/ll/mail', { ...base, smtp_host: 'bad host!', password: M.pass });
  ok(r._status === 400 && /Ungültiger Servername/.test(r.error), 'invalid server name rejected');
  r = await V('PUT', '/api/ll/mail', { ...base, password: '' });
  ok(r._status === 400 && /Passwort/.test(r.error), 'password required for a new account');

  r = await V('PUT', '/api/ll/mail', { ...base, password: M.pass });
  ok(r.success && r.account.status === 'ok' && r.account.username === 'vera@example.org' && r.account.sent_folder === 'Gesendet', 'connected (user name defaults to the address), "Sent" folder found');
  ok(!JSON.stringify(r).includes(M.pass) && !JSON.stringify(await V('GET', '/api/ll/mail')).includes(M.pass), 'password never sent back');

  r = await syncNow();
  ok(r.success, 'manual fetch works');
  let ov = await V('GET', '/api/ll/overview');
  const lena = ov.contacts.find(c => c.name === 'Lena'), mia = ov.contacts.find(c => c.name === 'Mia Kern');
  ok(ov.contacts.length === 2 && lena && mia, 'only inquiries imported (no newsletter, no private mail, nothing older than 14 days)');
  ok(lena.channel === 'kleinanzeigen' && mia.channel === 'email', 'channel: Kleinanzeigen via mail stays Kleinanzeigen');
  const adL = ov.ads.find(a => a.id === lena.ad_id), adM = ov.ads.find(a => a.id === mia.ad_id);
  ok(adL && adL.platform === 'kleinanzeigen' && adL.ad_ref === '3012345678' && adL.title === 'Helle 2-Zimmer-Wohnung', 'Kleinanzeigen ad by number and title');
  ok(adM && adM.platform === 'immoscout24' && adM.ad_ref === '154321987' && adM.title === 'Ruhige Wohnung am Park', 'ImmoScout24 ad');
  ok(M.inbox().every(m => !m.flags.includes('\\Seen')), 'mails stay unread in the mailbox');

  // automatische Antwort: nur für die frische Anfrage, per E-Mail an das Weiterleitungs-Postfach
  for (let i = 0; i < 50 && !M.sent.length; i++) await sleep(100);
  let d = await V('GET', `/api/ll/contacts/${lena.id}`);
  const auto = d.messages.find(m => m.direction === 'out');
  ok(auto && auto.status === 'sent' && auto.via === 'mail', 'auto reply sent by mail');
  ok(M.sent.length === 1 && M.sent[0].envelope.rcptTo[0].address === 'lena-r1@mail.kleinanzeigen.de' && M.sent[0].mail.from.value[0].address === 'vera@example.org',
     'to the Kleinanzeigen relay, from the own address');
  ok(M.sent[0].mail.subject === 'Re: Nutzer-Anfrage zu deiner Anzeige "Helle 2-Zimmer-Wohnung"' && M.sent[0].mail.inReplyTo === '<ka-1@test>', 'Re: subject and In-Reply-To');
  ok(M.sent[0].mail.text.trim() === auto.body.trim(), 'body as in Flatswipe');
  ok(M.sentFolder().length === 1, 'copy saved in "Gesendet"');
  ok(!(await V('GET', `/api/ll/contacts/${mia.id}`)).messages.some(m => m.direction === 'out'), 'no auto reply for the 3-day-old inquiry');
  ok(d.send.via === 'mail' && d.send.mail && !d.send.ext, 'contact detail: sending goes by mail');
  ok(d.messages[0].body.startsWith('Hallo, ist die Wohnung noch frei?') && !/Anzeigennummer/.test(d.messages[0].body), 'message text without portal footer');

  // Antwort an Mia per E-Mail, Mia antwortet
  r = await V('POST', `/api/ll/contacts/${mia.id}/send`, { body: 'Hallo Mia, gern am Dienstag um 18 Uhr.' });
  ok(r.success && r.via === 'mail', 'reply queued by mail');
  for (let i = 0; i < 50 && M.sent.length < 2; i++) await sleep(100);
  ok(M.sent[1] && M.sent[1].envelope.rcptTo[0].address === 'mia.kern@example.com' && M.sent[1].mail.subject === 'Re: Kontaktanfrage zu Ihrem Objekt: Ruhige Wohnung am Park',
     'sent to the address from Reply-To');
  await M.deliver({ from: '"Mia Kern" <mia.kern@example.com>', subject: 'Re: Kontaktanfrage', id: '<mia-2@test>', inReplyTo: M.sent[1].mail.messageId,
    body: 'Super, Dienstag passt!\n\nAm 15.12.2026 schrieb Vera Vermieterin:\n> Hallo Mia' });
  await M.deliver({ from: '"Mia Kern" <mia.kern@example.com>', subject: 'Re: Kontaktanfrage', id: '<mia-2@test>', body: 'Super, Dienstag passt!' });   // doppelt zugestellt
  await syncNow();
  ov = await V('GET', '/api/ll/overview');
  ok(ov.contacts.length === 2 && ov.contacts.find(c => c.id === mia.id).unread === 1, 'no new contact, marked unread');
  d = await V('GET', `/api/ll/contacts/${mia.id}`);
  ok(d.messages.length === 3 && d.messages[2].direction === 'in' && d.messages[2].body === 'Super, Dienstag passt!', 'reply of a known address imported once, without quote');

  // Erweiterung kommt dazu: dieselbe Unterhaltung wird zusammengeführt, Doppelte fallen weg
  const pc = await V('POST', '/api/ll/ka/pair-code');
  const tok = (await (await fetch(B + '/api/ext/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: pc.code, name: 'Laptop', version: '0.2.0', caps: ['sync', 'send'] }) })).json()).token;
  const E = ext(tok);
  const ad = { ad_ref: '3012345678', title: 'Helle 2-Zimmer-Wohnung' };
  r = await E('POST', '/api/ext/sync', { conversations: [
    { conv_ref: 'conv-lena', name: 'Lena K.', ad, messages: [
      { ext_id: 'k1', direction: 'in', body: 'Hallo, ist die Wohnung noch frei? Ich arbeite als Pflegerin und bin Nichtraucherin.', sent_at: new Date(now - 600e3).toISOString() },
      { ext_id: 'k2', direction: 'out', body: auto.body, sent_at: new Date().toISOString() },
      { ext_id: 'k3', direction: 'in', body: 'Danke! Wann kann ich vorbeikommen?', sent_at: new Date().toISOString() }] },
    { conv_ref: 'conv-paul', name: 'Paul', ad, messages: [{ ext_id: 'p1', direction: 'in', body: 'Moin, noch zu haben?', sent_at: new Date().toISOString() }] },
  ] });
  ok(r.success && r.contacts === 1 && r.messages === 1 + 1, 'extension: Lena merged (only her new message counts), Paul is new');
  d = await V('GET', `/api/ll/contacts/${lena.id}`);
  ok(d.messages.length === 3 && d.messages.filter(m => m.direction === 'in').length === 2, 'no duplicate messages after merging');
  ok(d.send.ext && d.send.mail && d.send.via === 'ext', 'both ways known → the (active) extension sends');
  r = await V('POST', `/api/ll/contacts/${lena.id}/send`, { body: 'Morgen um 17 Uhr?' });
  ok(r.via === 'ext', 'reply goes to the extension outbox');
  const out = await E('GET', '/api/ext/outbox');
  ok(out.items.length === 2 && out.items.some(i => i.conv_ref === 'conv-lena') && out.items.some(i => i.conv_ref === 'conv-paul'),
     'extension picks it up (with the auto reply for the new extension conversation)');
  for (const it of out.items) await E('POST', `/api/ext/outbox/${it.id}`, { ok: true, ext_id: 'x-' + it.id });

  // umgekehrt: erst Erweiterung (Paul), dann die Benachrichtigungs-Mail → zusammengeführt, Antwortadresse ergänzt
  await M.deliver({ from: '"Paul über Kleinanzeigen" <paul-r9@mail.kleinanzeigen.de>', subject: 'Nutzer-Anfrage zu deiner Anzeige "Helle 2-Zimmer-Wohnung"',
    body: 'Nachricht von Paul\n\nMoin, noch zu haben?\n\nAnzeigennummer: 3012345678' });
  // zwei "Kim" zur selben Anzeige: lieber getrennt lassen
  await E('POST', '/api/ext/sync', { conversations: [
    { conv_ref: 'conv-kim1', name: 'Kim', ad, messages: [{ ext_id: 'q1', direction: 'in', body: 'Hallo von Kim eins', sent_at: new Date().toISOString() }] },
    { conv_ref: 'conv-kim2', name: 'Kim', ad, messages: [{ ext_id: 'q2', direction: 'in', body: 'Hallo von Kim zwei', sent_at: new Date().toISOString() }] }] });
  await M.deliver({ from: '"Kim über Kleinanzeigen" <kim-r3@mail.kleinanzeigen.de>', subject: 'Nutzer-Anfrage zu deiner Anzeige "Helle 2-Zimmer-Wohnung"',
    body: 'Nachricht von Kim\n\nHallo von Kim zwei\n\nAnzeigennummer: 3012345678' });
  await syncNow();
  ov = await V('GET', '/api/ll/overview');
  const pauls = ov.contacts.filter(c => c.name === 'Paul');
  ok(pauls.length === 1 && (await V('GET', `/api/ll/contacts/${pauls[0].id}`)).messages.filter(m => m.direction === 'in').length === 1, 'Paul: mail merged into the extension conversation, message not doubled');
  ok((await V('GET', `/api/ll/contacts/${pauls[0].id}`)).send.mail, 'Paul can now also be answered by mail');
  ok(ov.contacts.filter(c => c.name === 'Kim').length === 3, 'ambiguous first name → not merged');

  // Nur per E-Mail erreichbare Antworten landen nie in der Outbox der Erweiterung
  r = await V('POST', `/api/ll/contacts/${mia.id}/send`, { body: 'Bis Dienstag!' });
  const ob = await E('GET', '/api/ext/outbox');
  ok(ob.items.length === 2 && ob.items.every(i => /^conv-kim/.test(i.conv_ref)) && (await E('GET', '/api/ext/status')).outbox === 0,
     'mail replies are not handed to the extension (only the auto replies of the two new extension conversations)');

  // Passwort beim Anbieter geändert → Fehler sichtbar, nichts geht verloren
  for (let i = 0; i < 50 && M.sent.length < 3; i++) await sleep(100);
  M.setPassword('neu-und-anders');
  r = await syncNow();
  ok(r._status === 502 && /Anmeldung abgelehnt/.test(r.error) && r.account.status === 'error', 'login rejected → error shown');
  r = await V('POST', `/api/ll/contacts/${mia.id}/send`, { body: 'Noch eine Frage …' });
  await sleep(500);
  d = await V('GET', `/api/ll/contacts/${mia.id}`);
  ok(d.messages.slice(-1)[0].status === 'queued' || d.messages.slice(-1)[0].status === 'failed', 'reply waits or fails visibly while the login is broken');
  r = await V('PUT', '/api/ll/mail', { ...base, password: '' });
  ok(r._status === 400 && /Anmeldung abgelehnt/.test(r.error), 'stored password re-tested on save');
  M.setPassword(M.pass);

  // Passwort verschlüsselt gespeichert
  await sleep(300);
  const dbBytes = fs.readFileSync(process.env.TEST_DB);
  ok(!dbBytes.includes(Buffer.from(M.pass)), 'password not stored in plain text');

  // Pausieren, nur eigene Daten, Trennen
  r = await V('PATCH', '/api/ll/mail', { enabled: false });
  ok(r.account.enabled === false && (await V('POST', '/api/ll/mail/sync'))._status === 400, 'paused → no fetch');
  ok((await X('GET', '/api/ll/mail')).account === null && (await X('POST', '/api/ll/mail/sync'))._status === 404, 'other landlords see nothing');
  ok((await X('GET', `/api/ll/contacts/${mia.id}`))._status === 404, 'other landlords cannot open the contacts');
  r = await V('DELETE', '/api/ll/mail');
  ok(r.success && (await V('GET', '/api/ll/mail')).account === null && (await V('GET', '/api/ll/overview')).contacts.length === 6, 'disconnected, conversations stay');
  d = await V('GET', `/api/ll/contacts/${mia.id}`);
  ok(d.send.via === null && (await V('POST', `/api/ll/contacts/${mia.id}/send`, { body: 'x' }))._status === 400, 'without mailbox no way to send to Mia');

  await M.stop();
  console.log(fails ? `${fails} FAILS` : 'alle Prüfungen bestanden');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
