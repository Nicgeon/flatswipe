/**
 * ll-extract.js – Angaben in Nachrichten von Interessenten erkennen (Vermieter-Bereich)
 *
 * Liefert [{ field, label, value, note, display, snippet }]. Die Werte sind schon so getypt wie im
 * Profil (ll-profile.js): Zahlen für Personen/Kinder/Einkommen, 'yes'/'no' für Rauchen, Haustiere,
 * Bürgschaft, Kostenübernahme, sonst Text. `note` ist die Einzelheit zu einem Ja (z. B. "Katze").
 *
 * Was davon ins Profil kommt, entscheidet landlord.js: eindeutige Angaben füllen leere Felder von
 * allein (nie etwas Eingetragenes überschreiben), widersprüchliche bleiben Vorschläge. Lieber etwas
 * übersehen als etwas Falsches erkennen – die Muster sind deshalb eng.
 */

const FIELD_LABELS = {
  phone: 'Telefon', email: 'E-Mail', move_in: 'Einzug ab', persons: 'Personen', children: 'Kinder', occupation: 'Tätigkeit',
  income: 'Nettoeinkommen', cost_coverage: 'Kosten übernimmt Amt', guarantor: 'Bürgschaft', pets: 'Haustiere', smoker: 'Raucher',
};

const MONTH_RE = '(?:januar|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)';
const WORD_NUM = { ein: 1, eine: 1, einen: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6 };
const num = s => (/^\d+$/.test(s) ? Number(s) : WORD_NUM[String(s).toLowerCase()]);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

// Ausschnitt rund um einen Treffer, damit der Vermieter sieht, woher die Angabe kommt
function snippetAt(text, index, len) {
  const a = Math.max(0, index - 40), b = Math.min(text.length, index + len + 40);
  return `${a > 0 ? '…' : ''}${text.slice(a, b).replace(/\s+/g, ' ').trim()}${b < text.length ? '…' : ''}`;
}
// "keine Bürgschaft", "ohne Haustiere": Verneinung kurz vor dem Treffer
const negated = (text, index) => /\b(kein|keine|keinen|keiner|ohne|nicht)\b[^.!?\n]{0,18}$/i.test(text.slice(Math.max(0, index - 30), index));

// "Haustiere habe ich keine", "Bürgschaft ist nicht möglich": Verneinung direkt nach dem Treffer (nur im selben Satzteil)
const negatedAfter = (text, end) => /^[^.!?;,\n]{0,25}?\b(keine?|keinen|nicht|nein)\b/i.test(text.slice(end));
// Fragen des Interessenten ("Sind Haustiere erlaubt?", "Brauchen Sie eine Bürgschaft?") sind keine Angaben über ihn.
// Gilt, wenn der Satz mit ? endet und mit einem Fragewort beginnt oder etwas Erlaubnis-/Bedarfsartiges enthält.
const QUESTION_START = /^(sind|ist|darf|dürfen|kann|können|brauch\w*|gibt|muss|müssen|wäre|wären|würde|ob|wie|was|wann|wo|welche\w*|erlaubt|gibt es)\b/i;
const QUESTION_WORDS = /\b(erlaubt|gestattet|möglich|nötig|notwendig|erforderlich|benötig\w*|brauch\w*|verlangt|verlangen|pflicht|ok|okay|in ordnung)\b/i;
function inQuestion(text, from, to) {
  let a = from; while (a > 0 && !/[.!?\n]/.test(text[a - 1])) a--;        // Satzanfang
  const rest = text.slice(to), e = rest.search(/[.!?]+(?=\s|$)|\n/);          // Satzende
  const end = e < 0 ? text.length : to + e;
  if (text[end] !== '?') return false;
  const sentence = text.slice(a, end);
  return QUESTION_START.test(sentence.trim()) || QUESTION_WORDS.test(sentence);
}
// "ab 15.30 Uhr", "von 9.30 bis 11": Uhrzeit, kein Einzugsdatum
function realDate(v, rest) {
  if (/^\s*(uhr\b|h\b|bis\b|-\s*\d|:)/i.test(rest)) return false;
  const m = /^(\d{1,2})\.\s?(\d{1,2})/.exec(v);
  return !m || (+m[1] >= 1 && +m[1] <= 31 && +m[2] >= 1 && +m[2] <= 12);
}

function display(field, value, note) {
  if (value === 'yes') return note ? `Ja (${note})` : 'Ja';
  if (value === 'no') return 'Nein';
  if (field === 'income') return `${Number(value).toLocaleString('de-DE')} €`;
  return String(value);
}

function extract(messages) {
  const out = [];
  const add = (field, value, note, text, m) => {
    if (!['phone', 'email', 'move_in', 'income'].includes(field) && inQuestion(text, m.index, m.index + m[0].length)) return;
    const hit = out.find(o => o.field === field && String(o.value).toLowerCase() === String(value).toLowerCase());
    if (hit) {   // gleiche Angabe nochmal: Einzelheiten zusammenführen (Hund + Katze)
      if (note && !(hit.note || '').toLowerCase().split(', ').includes(note.toLowerCase())) { hit.note = hit.note ? `${hit.note}, ${note}` : note; hit.display = display(field, value, hit.note); }
      return;
    }
    out.push({ field, label: FIELD_LABELS[field], value, note: note || '', display: display(field, value, note), snippet: snippetAt(text, m.index, m[0].length) });
  };
  for (const raw of messages) {
    const text = String(raw || '');
    let m;
    // Telefon: deutsche Mobil- und Festnetznummern, auch +49
    const phoneRe = /(?:\+49[\s/-]?|0)(?:1[5-7]\d|[2-9]\d{1,4})[\s/-]?\d{3,4}[\s-]?\d{2,5}\b/g;
    while ((m = phoneRe.exec(text))) {
      const digits = m[0].replace(/\D/g, '');
      if (digits.length >= 9 && digits.length <= 14) add('phone', m[0].trim(), '', text, m);
    }
    const mailRe = /[A-Za-z0-9._%+-]+@(?!mail\.kleinanzeigen\.de)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
    while ((m = mailRe.exec(text))) add('email', m[0], '', text, m);
    // Einzug: "ab 1.12.", "ab dem 15.12.2026", "zum 1. Januar", "ab Januar"
    const dateRe = new RegExp(`\\b(?:ab|zum|von|einziehen am|einzug(?:\\s+am)?)\\s+(?:dem\\s+)?(\\d{1,2}\\.\\s?(?:\\d{1,2}\\.?(?:\\d{2,4})?|${MONTH_RE}(?:\\s+\\d{4})?)|${MONTH_RE}(?:\\s+\\d{4})?)`, 'gi');
    while ((m = dateRe.exec(text))) {
      const v = m[1].trim();
      if ((/^\d{1,2}\.\s?\d{1,2}/.test(v) || new RegExp(MONTH_RE, 'i').test(v)) && realDate(v, text.slice(m.index + m[0].length))) add('move_in', v, '', text, m);
    }
    // Kostenübernahme (Amt zahlt)
    const covRe = /\b(jobcenter|bürgergeld|grundsicherung|wohngeld|sozialamt|bafög)\b/gi;
    while ((m = covRe.exec(text))) if (!negated(text, m.index) && !negatedAfter(text, m.index + m[0].length)) add('cost_coverage', 'yes', cap(m[1]), text, m);
    // Bürgschaft
    const guaRe = /\b(bürgschaft|bürge|bürgin)\b/gi;
    while ((m = guaRe.exec(text))) add('guarantor', negated(text, m.index) || negatedAfter(text, m.index + m[0].length) ? 'no' : 'yes', '', text, m);
    // Personen
    const persRe = /\b(?:zu (zweit|dritt|viert)|(\d|zwei|drei|vier|fünf|sechs)\s+personen|mit meine[rm]\s+(?:freundin|freund|partnerin|partner|frau|mann|ehemann|ehefrau|lebensgefährt(?:in|e)))\b/gi;
    while ((m = persRe.exec(text))) add('persons', m[1] ? { zweit: 2, dritt: 3, viert: 4 }[m[1].toLowerCase()] : m[2] ? num(m[2]) : 2, '', text, m);
    // Kinder
    const kidRe = /\b(?:(kein|keine)\s+kinder|(\d|ein|eine|zwei|drei|vier)\s+kind(?:er)?|mit meine[rm]\s+(?:tochter|sohn))\b/gi;
    while ((m = kidRe.exec(text))) add('children', m[1] ? 0 : m[2] ? num(m[2]) : 1, '', text, m);
    // Tätigkeit
    const jobRe = /\b(?:ich\s+(?:arbeite|bin)\s+als\s+([A-Za-zÄÖÜäöüß/-]{3,40})|(student(?:in)?|auszubildende[rn]?|azubi|rentner(?:in)?|beamte[rn]?|selbstständig))\b/gi;
    while ((m = jobRe.exec(text))) add('occupation', cap((m[1] || m[2]).trim()), '', text, m);
    // Nettoeinkommen: nur mit Stichwort und Euro-Angabe
    const incRe = /\b(?:verdiene|verdienen|nettoeinkommen|nettogehalt|netto-gehalt|haushaltseinkommen|einkommen|gehalt)\b[^\d\n]{0,30}?(\d{1,3}(?:\.\d{3})+|\d{3,6})(?:,\d{2})?\s*(?:€|(?:euro|eur)\b)/gi;
    const inc2Re = /(\d{1,3}(?:\.\d{3})+|\d{3,6})(?:,\d{2})?\s*(?:€|euro|eur)\s*netto\b/gi;
    for (const re of [incRe, inc2Re]) {
      while ((m = re.exec(text))) { const v = Number(m[1].replace(/\./g, '')); if (v >= 300 && v <= 100000) add('income', v, '', text, m); }
    }
    // Haustiere
    const noPetRe = /\b(?:kein(?:e|en)?\s+(?:haustier(?:e)?|tiere?|hund(?:e)?|katze(?:n)?)|ohne\s+(?:haustier(?:e)?|tiere?))\b/gi;
    while ((m = noPetRe.exec(text))) add('pets', 'no', '', text, m);
    const petRe = /\b(hund|hunde|katze|katzen|kaninchen|hamster|meerschweinchen|haustier(?:e)?)\b/gi;
    while ((m = petRe.exec(text))) {
      if (negated(text, m.index)) continue;
      const w = m[1].toLowerCase();
      if (/^haustier/.test(w) && negatedAfter(text, m.index + m[0].length)) { add('pets', 'no', '', text, m); continue; }   // "Haustiere habe ich keine"
      add('pets', 'yes', /^haustier/.test(w) ? '' : cap(w), text, m);
    }
    // Rauchen: "Nichtraucher", "Nicht-Raucherin", "kein Raucher", "rauche nicht" → Nein; "Raucher" → Ja
    const smokeRe = /\b(nicht[-\s]?raucher(?:in)?|raucher(?:in)?|(?:ich|wir)?\s*rauch(?:e|en)\s+nicht|nicht\s+rauch(?:e|en)|rauchfrei)\b/gi;
    while ((m = smokeRe.exec(text))) {
      const w = m[1].toLowerCase();
      const no = /nicht|rauchfrei/.test(w) || negated(text, m.index) || /^\W{0,3}(nein)\b/i.test(text.slice(m.index + m[0].length));
      add('smoker', no ? 'no' : 'yes', '', text, m);
    }
  }
  return out;
}

module.exports = { extract, FIELD_LABELS };
