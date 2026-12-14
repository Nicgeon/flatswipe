/**
 * ll-mail-parse.js – erkennt in E-Mails Anfragen von Interessenten (Vermieter-Bereich, E-Mail-Anschluss)
 *
 * Eingabe ist eine schon zerlegte Mail (mailparser), Ausgabe der Teil, den Flatswipe braucht:
 *   { portal, platform, ad: { ad_ref, title }, name, reply_to, body, msg_id }
 * oder null, wenn die Mail keine Anfrage ist (Newsletter, Konto-Hinweise, private Post).
 *
 *   Kleinanzeigen   Absender "<Vorname> über Kleinanzeigen" <…@mail.kleinanzeigen.de>. Die Adresse ist ein
 *                   Weiterleitungs-Postfach je Unterhaltung: eine Antwort dorthin landet im Kleinanzeigen-Chat.
 *                   Im Text: "Nachricht von …"/"Antwort von …", die Nachricht, "Anzeigennummer: …".
 *   ImmoScout24, Immowelt/Immonet, WG-Gesucht
 *                   vorläufig allgemein erkannt (Absender-Domain, Betreff, Antwortadresse) – genaue Muster
 *                   folgen, sobald es Beispiel-Mails gibt.
 *   direkt          Mails von einer Adresse, mit der schon eine Unterhaltung besteht (known)
 */
const PORTALS = [
  { portal: 'kleinanzeigen', platform: 'kleinanzeigen', domains: ['kleinanzeigen.de'] },
  { portal: 'immoscout24', platform: 'immoscout24', domains: ['immobilienscout24.de', 'immoscout24.de', 'is24.de'] },
  { portal: 'immowelt', platform: 'immowelt', domains: ['immowelt.de', 'immonet.de', 'immowelt.ag'] },
  { portal: 'wggesucht', platform: 'wggesucht', domains: ['wg-gesucht.de'] },
];
const domainOf = a => String(a || '').toLowerCase().split('@')[1] || '';
const portalOf = addr => {
  const d = domainOf(addr);
  return d ? PORTALS.find(p => p.domains.some(x => d === x || d.endsWith('.' + x))) || null : null;
};
const firstAddr = v => {
  const list = v && (v.value || (Array.isArray(v) ? v : [v]));
  const a = Array.isArray(list) ? list.find(x => x && x.address) : null;
  return a ? { address: String(a.address).toLowerCase(), name: String(a.name || '').trim() } : null;
};

// Text aufräumen: Zeilenenden, zitierte Teile ("> …", "Am … schrieb …:"), überzählige Leerzeilen
function cleanText(t) {
  let s = String(t || '').replace(/\r\n?/g, '\n').replace(/ /g, ' ');
  const quote = s.search(/^\s*(Am|On) .{4,200}(schrieb|wrote).{0,120}:\s*$/m);
  if (quote > 0) s = s.slice(0, quote);
  const orig = s.search(/^-{2,}\s*(Ursprüngliche Nachricht|Original Message)\s*-{2,}/mi);
  if (orig > 0) s = s.slice(0, orig);
  s = s.split('\n').filter(l => !/^\s*>/.test(l)).join('\n');
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
// Text aus HTML, falls es keinen Klartext-Teil gibt
function htmlText(h) {
  return String(h || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
const textOf = mail => mail.text && mail.text.trim() ? mail.text : htmlText(mail.html);
const quoted = s => (/["„“”»«]([^"„“”»«]{2,200})["“”«»]/.exec(String(s || '')) || [])[1] || '';
const firstName = n => (String(n || '').trim().split(/\s+/)[0] || '').toLowerCase().replace(/[^\p{L}-]/gu, '');

// Was nach der eigentlichen Nachricht kommt (Fußzeilen der Portale)
const KA_FOOTER = /^\s*(Anzeigennummer|Anzeige ansehen|Zur Anzeige|Antworte(n)?\s*$|Antworte (einfach|direkt|hier)|Beantworte|Du kannst (direkt )?auf diese|Schütze dich|Sicherheitshinweis|Sicher (handeln|bezahlen)|Tipps? für (sicheres|deine Sicherheit)|Dein Kleinanzeigen|Kleinanzeigen GmbH|Du erhältst diese|Diese (E-Mail|Nachricht) wurde|Impressum)/mi;
const GENERIC_FOOTER = /^\s*(--\s*$|Scout-?ID\s*:|Objekt-?(ID|Nr\.?|nummer)\s*:|Online-?ID\s*:|Ihr (ImmoScout24|Immowelt|immowelt|Immonet|WG-Gesucht)|Dein (ImmoScout24|Immowelt|WG-Gesucht)|Diese (E-Mail|Nachricht) wurde|Sie erhalten diese|Du erhältst diese|Impressum|Datenschutz)/mi;
const cutAt = (s, re) => { const i = s.search(re); return i > 0 ? s.slice(0, i) : s; };

function parseKleinanzeigen(mail, from) {
  // Nur das Weiterleitungs-Postfach (mail.kleinanzeigen.de) – nicht Konto-/Werbe-Mails von Kleinanzeigen
  if (!/(^|\.)mail\.kleinanzeigen\.de$/.test(domainOf(from.address))) return null;
  const name = from.name.replace(/\s+\S{1,5}\s+(eBay[ -])?Kleinanzeigen.*$/i, '').trim();   // "<Vorname> über Kleinanzeigen"
  const text = textOf(mail).replace(/\r\n?/g, '\n');
  const ref = /Anzeigen-?(?:nummer|nr\.?|ID)\s*:?\s*(\d{6,12})/i.exec(text) || /\/s-anzeige\/[^\s/]*\/(\d{6,12})/.exec(text);
  let body = text;
  const head = /^\s*(Nachricht|Antwort|Neue Nachricht) von .{1,100}$/mi.exec(body);
  if (head) body = body.slice(head.index + head[0].length);
  body = cleanText(cutAt(body, KA_FOOTER));
  if (!body) return null;
  return { portal: 'kleinanzeigen', platform: 'kleinanzeigen', ad: { ad_ref: ref ? ref[1] : null, title: quoted(mail.subject) || null },
           name, reply_to: from.address, body };
}

function parseGenericPortal(p, mail, from, replyTo) {
  const subject = String(mail.subject || '');
  const text = textOf(mail).replace(/\r\n?/g, '\n');
  // Antworten gehen nur an eine echte Adresse des Interessenten (nicht an ein noreply des Portals)
  const reply = replyTo && !portalOf(replyTo.address) && replyTo.address !== from.address ? replyTo : null;
  const looksLikeInquiry = /anfrage|nachricht|interesse|kontakt|message|bewerbung/i.test(subject);
  if (!reply && !looksLikeInquiry) return null;
  const nameLine = /^\s*(?:Name|Absender|Von|Interessent(?:in)?)\s*:\s*(.{2,80})$/mi.exec(text);
  const name = (reply && reply.name) || (nameLine && nameLine[1].trim()) ||
    (!portalOf(from.address) || !/scout|immowelt|immonet|wg-gesucht/i.test(from.name) ? from.name : '') || '';
  const ref = /(?:Scout-?ID|Objekt-?(?:ID|Nr\.?|nummer)|Online-?ID|Anzeigen-?(?:ID|nummer)|Inserat(?:s)?-?(?:ID|Nr\.?|nummer)|Angebots-?(?:ID|nummer))\s*:?\s*([A-Za-z0-9-]{4,20})/i.exec(text)
    || /\/expose\/([A-Za-z0-9-]{4,20})/i.exec(text) || /wg-gesucht\.de\/[^\s"]*?\.(\d{5,10})\.html/i.exec(text);
  // Titel: in Anführungszeichen, oder was nach "Kontaktanfrage zu Ihrem Objekt:" kommt – sonst keiner (Betreff wie "Neue Nachricht von Jan")
  const bare = subject.replace(/^\s*((Re|AW|Fwd?|WG)\s*:\s*)+/i, '');
  const stripped = bare.replace(/^(Neue\s+)?(Kontakt)?anfrage\s*(zu|für|zum|zur)?\s*(Ihre[mr]?|deine[mr]?)?\s*(Objekt|Anzeige|Angebot|Inserat|Immobilie)?\s*:?\s*/i, '').trim();
  const title = quoted(subject) || (stripped !== bare.trim() ? stripped : '');
  let body = cleanText(cutAt(text, GENERIC_FOOTER));
  if (nameLine && name === nameLine[1].trim()) body = body.replace(nameLine[0].trim(), '').trim();
  if (!body) return null;
  return { portal: p.portal, platform: p.platform, ad: { ad_ref: ref ? ref[1] : null, title: title.slice(0, 200) || null },
           name: name.slice(0, 100), reply_to: reply ? reply.address : null, body };
}

/**
 * @param mail   mailparser-Ergebnis (from, replyTo, subject, text, html, messageId)
 * @param known  Set bekannter Gegenstellen (kleingeschrieben) – Mails von dort gehören zu einer Unterhaltung
 */
function parseInquiry(mail, { known = new Set() } = {}) {
  const from = firstAddr(mail.from);
  if (!from) return null;
  const replyTo = firstAddr(mail.replyTo);
  const msg_id = String(mail.messageId || '').trim().slice(0, 300) || null;
  let r = null;
  if (known.has(from.address) || (replyTo && known.has(replyTo.address) && !portalOf(replyTo.address))) {
    // Bekannte Gegenstelle: bei Kleinanzeigen mit dem Portal-Aufbau, sonst einfach der Text
    if (portalOf(from.address)?.portal === 'kleinanzeigen') r = parseKleinanzeigen(mail, from);
    if (!r) {
      const addr = known.has(from.address) ? from : replyTo;
      const body = cleanText(textOf(mail));
      r = body ? { portal: 'direct', platform: null, ad: null, name: addr.name, reply_to: addr.address, body } : null;
    }
  } else {
    const p = portalOf(from.address) || (mail.sender && portalOf(firstAddr(mail.sender)?.address));
    if (!p) return null;
    r = p.portal === 'kleinanzeigen' ? parseKleinanzeigen(mail, from) : parseGenericPortal(p, mail, from, replyTo);
  }
  return r ? { ...r, body: r.body.slice(0, 20000), msg_id } : null;
}

// Vor dem Abholen ganzer Mails: lohnt sich diese (nur Umschlag: Absender, Antwortadresse)?
function worthFetching(envelope, known) {
  const addrs = [...(envelope.from || []), ...(envelope.replyTo || []), ...(envelope.sender || [])]
    .map(a => String(a && a.address || '').toLowerCase()).filter(Boolean);
  return addrs.some(a => known.has(a) || portalOf(a));
}

module.exports = { parseInquiry, worthFetching, portalOf, firstName, cleanText, PORTALS };
