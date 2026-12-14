// E-Mail-Anschluss: Anfragen in Portal-Mails erkennen (alle Beispiele frei erfunden).
const { simpleParser } = require('mailparser');
const { parseInquiry, worthFetching, portalOf, cleanText } = require('../../server/ll-mail-parse');
const LlMail = require('../../server/ll-mail');
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };

const raw = ({ from, replyTo, subject, body, html, id = '<a1@test>' }) => [
  `From: ${from}`, replyTo ? `Reply-To: ${replyTo}` : null, 'To: vermieter@example.org', `Subject: ${subject}`,
  'Date: Mon, 14 Dec 2026 10:00:00 +0100', `Message-ID: ${id}`, 'MIME-Version: 1.0',
  `Content-Type: ${html ? 'text/html' : 'text/plain'}; charset=utf-8`, 'Content-Transfer-Encoding: 8bit', '', html || body, ''].filter(x => x !== null).join('\r\n');
const parse = async (o, known) => parseInquiry(await simpleParser(raw(o)), { known: new Set(known || []) });

(async () => {
  // Kleinanzeigen: erste Anfrage
  let r = await parse({ from: '"Lena über Kleinanzeigen" <abc123-xyz@mail.kleinanzeigen.de>', subject: 'Nutzer-Anfrage zu deiner Anzeige "Helle 2-Zimmer-Wohnung"',
    body: 'Hallo Vera,\n\nNachricht von Lena\n\nGuten Tag, ist die Wohnung noch frei? Ich würde sie gern ansehen.\nViele Grüße\nLena\n\nAnzeigennummer: 3012345678\nAntworte einfach auf diese E-Mail.\nSchütze dich vor Betrug: …' });
  ok(r && r.portal === 'kleinanzeigen' && r.platform === 'kleinanzeigen', 'Kleinanzeigen-Anfrage erkannt');
  ok(r.name === 'Lena' && r.ad.ad_ref === '3012345678' && r.ad.title === 'Helle 2-Zimmer-Wohnung', 'Name, Anzeigennummer, Titel');
  ok(r.reply_to === 'abc123-xyz@mail.kleinanzeigen.de' && r.msg_id === '<a1@test>', 'Antwortadresse = Weiterleitungs-Postfach');
  ok(r.body.startsWith('Guten Tag, ist die Wohnung noch frei?') && r.body.endsWith('Lena') && !/Anzeigennummer|Antworte|Betrug/.test(r.body), 'nur die Nachricht, ohne Kopf und Fußzeile');

  // Kleinanzeigen: Antwort mit zitiertem Verlauf
  r = await parse({ from: '"Lena über Kleinanzeigen" <abc123-xyz@mail.kleinanzeigen.de>', subject: 'Re: Helle 2-Zimmer-Wohnung',
    body: 'Antwort von Lena\n\nSamstag passt mir gut!\n\nAm 14.12.2026 um 10:00 schrieb Vera:\n> Gern, Samstag 11 Uhr?\n\nAnzeigennummer: 3012345678' });
  ok(r && r.body === 'Samstag passt mir gut!', 'Antwort ohne zitierten Verlauf');

  // Kleinanzeigen: HTML-only
  r = await parse({ from: '"Tom über Kleinanzeigen" <t1@mail.kleinanzeigen.de>', subject: 'Nutzer-Anfrage zu deiner Anzeige „Altbau mit Balkon“',
    html: '<p>Nachricht von Tom</p><p>Hallo,<br>wir sind zu zweit &amp; Nichtraucher.</p><p>Anzeigennummer: 3099999999</p>' });
  ok(r && r.body === 'Hallo,\nwir sind zu zweit & Nichtraucher.' && r.ad.title === 'Altbau mit Balkon', 'HTML-Mail und deutsche Anführungszeichen');

  // keine Anfrage: Konto-Mail von Kleinanzeigen, private Post
  ok(!(await parse({ from: 'Kleinanzeigen <noreply@kleinanzeigen.de>', subject: 'Deine Anzeige läuft bald ab', body: 'Verlängere jetzt.' })), 'Kleinanzeigen-Hinweis ist keine Anfrage');
  ok(!(await parse({ from: 'Oma <oma@example.org>', subject: 'Weihnachten', body: 'Kommst du?' })), 'private Mail wird ignoriert');
  ok(!(await parse({ from: 'Fake <x@mail.kleinanzeigen.de.evil.example>', subject: 'Nutzer-Anfrage', body: 'Nachricht von X\nHi' })), 'nachgemachte Domain zählt nicht');

  // ImmoScout24 (vorläufig allgemein): Antwortadresse des Interessenten
  r = await parse({ from: 'ImmoScout24 <noreply@immobilienscout24.de>', replyTo: '"Mia Kern" <mia.kern@example.com>', subject: 'Kontaktanfrage zu Ihrem Objekt: Ruhige Wohnung am Park',
    body: 'Sehr geehrte Damen und Herren,\nich interessiere mich für die Wohnung.\nMia Kern\n\nScout-ID: 154321987\n--\nIhr ImmoScout24-Team' });
  ok(r && r.portal === 'immoscout24' && r.reply_to === 'mia.kern@example.com' && r.name === 'Mia Kern', 'ImmoScout24: Interessent über Reply-To');
  ok(r.ad.ad_ref === '154321987' && r.ad.title === 'Ruhige Wohnung am Park' && !/Scout-ID|Team/.test(r.body.split('\n').slice(-1)[0]), 'ImmoScout24: Scout-ID, Titel, Text ohne Fußzeile');
  // WG-Gesucht ohne Antwortadresse: übernehmen, aber ohne Weg zum Antworten
  r = await parse({ from: 'WG-Gesucht <noreply@wg-gesucht.de>', subject: 'Neue Nachricht von Jan', body: 'Name: Jan\nHi, ist das Zimmer noch frei?\n\nhttps://www.wg-gesucht.de/wg-zimmer-in-Bremen.1234567.html' });
  ok(r && r.portal === 'wggesucht' && r.reply_to === null && r.name === 'Jan' && r.ad.ad_ref === '1234567', 'WG-Gesucht: Nachricht ohne Antwortadresse');
  ok(r.ad.title === null && r.body.startsWith('Hi, ist das Zimmer noch frei?'), 'Betreff "Neue Nachricht von …" ist kein Titel, Namenszeile nicht im Text');
  ok(!(await parse({ from: 'immowelt <news@immowelt.de>', subject: 'Die besten Tipps für Vermieter', body: 'Newsletter' })), 'Portal-Newsletter wird ignoriert');

  // bekannte Gegenstelle (nach einer Antwort per E-Mail)
  r = await parse({ from: '"Mia Kern" <Mia.Kern@example.com>', subject: 'Re: Ruhige Wohnung am Park', body: 'Danke, Dienstag passt.\n\nOn Tue, Dec 15, 2026 Vera wrote:\n> Hallo' }, ['mia.kern@example.com']);
  ok(r && r.portal === 'direct' && r.reply_to === 'mia.kern@example.com' && r.body === 'Danke, Dienstag passt.', 'Antwort einer bekannten Adresse');

  ok(worthFetching({ from: [{ address: 'a1@mail.kleinanzeigen.de' }] }, new Set()) && worthFetching({ from: [{ address: 'x@y.de' }] }, new Set(['x@y.de']))
    && !worthFetching({ from: [{ address: 'x@y.de' }] }, new Set()), 'Vorauswahl nur nach Umschlag');
  ok(portalOf('a@immonet.de').portal === 'immowelt' && !portalOf('a@notkleinanzeigen.de'), 'Portale an der Domain');
  ok(cleanText('Hi\r\n\r\n\r\n\r\nDu\n> alt') === 'Hi\n\nDu', 'Text aufräumen');

  // private Netze sind gesperrt
  ok(['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0']
    .every(LlMail.privateIp) && !['8.8.8.8', '212.227.17.168', '2a00:1450:4001::1'].some(LlMail.privateIp), 'private Adressen erkannt');

  console.log(fails ? `${fails} FAILS` : 'alle Prüfungen bestanden');
  process.exit(fails ? 1 : 0);
})();
