/**
 * ll-extract.js – Angaben in Nachrichten von Interessenten erkennen (Vermieter-Bereich)
 *
 * Liefert nur VORSCHLÄGE: [{ field, value, label, snippet }]. Der Vermieter übernimmt sie mit
 * einem Klick ins Bewerberprofil; nichts wird ungefragt eingetragen. Lieber etwas übersehen als
 * etwas Falsches vorschlagen – die Muster sind deshalb eng.
 */

const FIELD_LABELS = {
  phone: 'Telefon', email: 'E-Mail', move_in: 'Einzug ab', persons: 'Personen', occupation: 'Tätigkeit',
  cost_coverage: 'Kostenübernahme', pets: 'Haustiere', smoker: 'Raucher', children: 'Kinder',
};

const MONTHS = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];

// Ausschnitt rund um einen Treffer, damit der Vermieter sieht, woher der Vorschlag kommt
function snippetAt(text, index, len) {
  const a = Math.max(0, index - 40), b = Math.min(text.length, index + len + 40);
  return `${a > 0 ? '…' : ''}${text.slice(a, b).replace(/\s+/g, ' ').trim()}${b < text.length ? '…' : ''}`;
}

function extract(messages) {
  const out = [];
  const seen = new Set();
  const add = (field, value, text, m) => {
    const key = `${field}:${String(value).toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ field, label: FIELD_LABELS[field], value, snippet: snippetAt(text, m.index, m[0].length) });
  };
  for (const raw of messages) {
    const text = String(raw || '');
    let m;
    // Telefon: deutsche Mobil- und Festnetznummern, auch +49
    const phoneRe = /(?:\+49[\s/-]?|0)(?:1[5-7]\d|[2-9]\d{1,4})[\s/-]?\d{3,4}[\s-]?\d{2,5}\b/g;
    while ((m = phoneRe.exec(text))) {
      const digits = m[0].replace(/\D/g, '');
      if (digits.length >= 9 && digits.length <= 14) add('phone', m[0].trim(), text, m);
    }
    const mailRe = /[A-Za-z0-9._%+-]+@(?!mail\.kleinanzeigen\.de)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
    while ((m = mailRe.exec(text))) add('email', m[0], text, m);
    // Einzug: "ab 1.12.", "ab dem 15.12.2026", "zum 1. Januar", "ab Januar"
    const dateRe = /\b(?:ab|zum|von|einziehen am|einzug(?:\s+am)?)\s+(?:dem\s+)?(\d{1,2}\.\s?(?:\d{1,2}\.?(?:\d{2,4})?|(?:januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)(?:\s+\d{4})?)|(?:januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)(?:\s+\d{4})?)/gi;
    while ((m = dateRe.exec(text))) {
      const v = m[1].trim().replace(/\.$/, '.');
      if (/^\d{1,2}\.\s?\d{1,2}/.test(v) || MONTHS.some(mo => v.toLowerCase().includes(mo))) add('move_in', v, text, m);
    }
    // Kostenübernahme
    const covRe = /\b(jobcenter|bürgergeld|grundsicherung|wohngeld|sozialamt|bafög)\b/gi;
    while ((m = covRe.exec(text))) add('cost_coverage', m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase(), text, m);
    // Personen
    const persRe = /\b(zu zweit|zu dritt|zu viert|(\d|zwei|drei|vier|fünf)\s+personen|mit meine[rm]\s+(?:freundin|freund|partnerin|partner|frau|mann|tochter|sohn))\b/gi;
    while ((m = persRe.exec(text))) add('persons', m[1], text, m);
    // Tätigkeit
    const jobRe = /\b(?:ich\s+(?:arbeite|bin)\s+als\s+([A-Za-zÄÖÜäöüß/-]{3,40})|(student(?:in)?|auszubildende[rn]?|azubi|rentner(?:in)?|beamte[rn]?|selbstständig))\b/gi;
    while ((m = jobRe.exec(text))) add('occupation', (m[1] || m[2]).trim(), text, m);
    // Haustiere, Rauchen, Kinder
    const petRe = /\b(hund|katze|katzen|hunde|kaninchen|haustier(?:e)?)\b/gi;
    while ((m = petRe.exec(text))) add('pets', m[1], text, m);
    const smokeRe = /\b(nichtraucher(?:in)?|raucher(?:in)?)\b/gi;
    while ((m = smokeRe.exec(text))) add('smoker', /^nicht/i.test(m[1]) ? 'Nein' : 'Ja', text, m);
    const kidRe = /\b(\d|ein|zwei|drei)\s+(kind|kinder)\b/gi;
    while ((m = kidRe.exec(text))) add('children', `${m[1]} ${m[2]}`, text, m);
  }
  return out;
}

module.exports = { extract, FIELD_LABELS };
