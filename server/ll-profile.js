/**
 * ll-profile.js – Bewerberprofil im Vermieter-Bereich: Feldmodell, Aufräumen, Übernahme aus Nachrichten
 *
 * Gespeichert in ll_contacts.profile_json:
 *   Text      phone, email, move_in ("ab sofort", "Januar" – deshalb kein Datumsfeld), occupation
 *   Zahl      persons, children, income (€ netto je Monat) – Zahl oder null (= offen)
 *   Dreistufig  smoker, pets, guarantor, cost_coverage – 'yes' | 'no' | '' (= offen)
 *             pets und cost_coverage haben dazu eine Einzelheit (pets_note: "Katze", cost_coverage_note: "Jobcenter")
 *   docs      { schufa, income_proof, rent_free, id, self_disclosure } – Häkchen
 *   _auto     { feld: "Textstelle" } – wurde aus einer Nachricht übernommen und ist noch nicht bestätigt
 *   _manual   [feld, …] – hier hat der Vermieter selbst etwas eingetragen oder bewusst geleert;
 *             die automatische Übernahme lässt solche Felder in Ruhe
 *
 * Automatisch übernommen wird nur in ein leeres Feld und nur, wenn die Nachrichten genau einen Wert hergeben.
 * Eingetragenes wird nie überschrieben; Widersprüche bleiben Vorschläge.
 */

const TEXT = ['phone', 'email', 'move_in', 'occupation'];
const NUM = { persons: [1, 20], children: [0, 20], income: [0, 1000000] };
const TRI = ['smoker', 'pets', 'guarantor', 'cost_coverage'];
const NOTE = ['pets', 'cost_coverage'];   // Dreistufige Felder mit Einzelheit
const DOCS = ['schufa', 'income_proof', 'rent_free', 'id', 'self_disclosure'];
const FIELDS = [...TEXT, ...Object.keys(NUM), ...TRI];

const LABELS = { phone: 'Telefon', email: 'E-Mail', move_in: 'Einzug ab', persons: 'Personen', children: 'Kinder', occupation: 'Tätigkeit',
  income: 'Nettoeinkommen', cost_coverage: 'Kostenübernahme durch Amt', guarantor: 'Bürgschaft', pets: 'Haustiere', smoker: 'Raucher' };

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function toNum(v, [min, max]) {
  if (v === null || v === undefined || v === '') return null;
  let n = v;
  if (typeof v !== 'number') {
    const s = String(v).trim().replace(/\s|€/g, '');
    // "1.800" = Tausenderpunkt, "12,5"/"12.5" = Dezimalzahl (wird gerundet)
    n = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s.replace(',', '.'));
  }
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : null;
}
function toTri(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (v === true || ['yes', 'ja', 'j', 'true', '1'].includes(s)) return 'yes';
  if (v === false || ['no', 'nein', 'n', 'false', '0'].includes(s)) return 'no';
  return '';
}

// Zahl aus freiem Text von früher ("zu zweit", "2 Kinder", "1.800 €", "ca. 2000 netto")
const WORDS = { ein: 1, eine: 1, einer: 1, zwei: 2, zweit: 2, drei: 3, dritt: 3, vier: 4, viert: 4, fünf: 5, sechs: 6 };
function numberFrom(text, field) {
  const t = String(text || '').toLowerCase();
  if (field === 'children' && /^\s*(kein|keine|nein|ohne)/.test(t)) return 0;
  const d = t.match(/\d[\d.]*/);
  if (d) { const n = toNum(d[0], NUM[field]); if (n !== null) return n; }
  const w = t.match(/\b(ein|eine|einer|zwei|zweit|drei|dritt|vier|viert|fünf|sechs)\b/);
  return w ? WORDS[w[1]] : null;
}

/**
 * Altes oder halbfertiges Profil → gültige Form. Nichts geht still verloren: Werte, die nicht
 * zum neuen Feldtyp passen, landen als Zeile in `leftovers` (landlord.js hängt sie an die Notizen).
 * @returns { profile, leftovers: ['Haustiere: Hund, klein', …] }
 */
function normalize(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const p = {}, leftovers = [];
  for (const k of TEXT) p[k] = clip(src[k], k === 'phone' ? 40 : k === 'email' ? 120 : 100);
  for (const k of Object.keys(NUM)) {
    const v = src[k];
    if (v === null || v === undefined || v === '') p[k] = null;
    else if (typeof v === 'number') p[k] = toNum(v, NUM[k]);
    else {
      const n = numberFrom(v, k);
      p[k] = n === null ? null : toNum(n, NUM[k]);
      // Zusatz im Freitext ("2, mit Baby", "ca. 1.800 € + Kindergeld") geht nicht verloren
      if (n === null || String(v).replace(/[\d.\s,€]|euro|eur|netto|ca|circa|etwa|personen?|kinder|kind|zu|zweit|dritt|viert|ein|eine|einer|zwei|drei|vier|fünf|sechs|kein|keine|nein|ohne/gi, '').trim().length > 2)
        leftovers.push(`${LABELS[k]}: ${clip(v, 120)}`);
    }
  }
  for (const k of TRI) {
    const v = src[k];
    if (typeof v === 'string' && !['yes', 'no', ''].includes(v) && !/^(ja|nein|j|n|true|false|1|0)$/i.test(v.trim())) {
      // Freitext von früher: "Katze" → Ja + Einzelheit, "keine"/"nein" → Nein
      const t = v.trim();
      if (/^(kein|keine|keiner|keinen|ohne|nein|nicht)\b/i.test(t)) { p[k] = 'no'; }
      else if (NOTE.includes(k)) { p[k] = 'yes'; p[`${k}_note`] = clip(t, 100); continue; }
      else { p[k] = ''; leftovers.push(`${LABELS[k]}: ${clip(t, 120)}`); }
    } else p[k] = toTri(v);
    if (NOTE.includes(k)) p[`${k}_note`] = p[k] === 'yes' ? clip(src[`${k}_note`] ?? p[`${k}_note`], 100) : '';
  }
  // Raucher: Freitext wie "Nein, Nichtraucherin" → Nein; "gelegentlich" bleibt als Hinweis stehen
  p.docs = {};
  for (const k of DOCS) if (src.docs && src.docs[k]) p.docs[k] = true;
  p._auto = {};
  if (src._auto && typeof src._auto === 'object') for (const k of FIELDS) if (typeof src._auto[k] === 'string' && src._auto[k]) p._auto[k] = clip(src._auto[k], 200);
  p._manual = Array.isArray(src._manual) ? [...new Set(src._manual.filter(k => FIELDS.includes(k)))] : [];
  // Alles, was schon vor der neuen Form von Hand eingetragen war, gilt als von Hand
  if (!Array.isArray(src._manual)) for (const k of FIELDS) if (isSet(p, k) && !p._auto[k]) p._manual.push(k);
  return { profile: p, leftovers };
}

function isSet(p, k) {
  if (TEXT.includes(k)) return !!p[k];
  if (k in NUM) return p[k] !== null && p[k] !== undefined;
  return p[k] === 'yes' || p[k] === 'no';
}

/**
 * Eingabe des Vermieters einarbeiten (Teilangaben). Jedes angefasste Feld zählt als "von Hand":
 * die Markierung "aus Nachricht" entfällt, und die Übernahme überschreibt es nie wieder.
 * Besondere Schlüssel: confirm (true | [Feld, …]) bestätigt übernommene Werte.
 * @returns { profile, error }
 */
function applyInput(current, input) {
  const { profile: p } = normalize(current);
  const inp = input && typeof input === 'object' ? input : {};
  const touch = k => { delete p._auto[k]; if (!p._manual.includes(k)) p._manual.push(k); };
  for (const k of TEXT) if (inp[k] !== undefined) { p[k] = clip(inp[k], k === 'phone' ? 40 : k === 'email' ? 120 : 100); touch(k); }
  for (const k of Object.keys(NUM)) if (inp[k] !== undefined) { p[k] = toNum(inp[k], NUM[k]); touch(k); }
  for (const k of TRI) {
    if (inp[k] !== undefined) {
      p[k] = toTri(inp[k]);
      if (NOTE.includes(k) && p[k] !== 'yes') p[`${k}_note`] = '';
      touch(k);
    }
    if (NOTE.includes(k) && inp[`${k}_note`] !== undefined) {
      p[`${k}_note`] = p[k] === 'yes' ? clip(inp[`${k}_note`], 100) : '';
      touch(k);
    }
  }
  if (inp.docs && typeof inp.docs === 'object') for (const k of DOCS) if (inp.docs[k] !== undefined) { if (inp.docs[k]) p.docs[k] = true; else delete p.docs[k]; }
  if (inp.confirm) {
    const which = inp.confirm === true ? Object.keys(p._auto) : (Array.isArray(inp.confirm) ? inp.confirm : []);
    for (const k of which) { delete p._auto[k]; }
  }
  return { profile: p };
}

/** Vorschläge aus ll-extract nach Feld ordnen: genau ein Wert = eindeutig, sonst Widerspruch */
function group(suggestions) {
  const by = {};
  for (const s of suggestions) (by[s.field] = by[s.field] || []).push(s);
  return by;
}

/**
 * Eindeutige Angaben in leere, nicht von Hand angefasste Felder schreiben.
 * @param profile    normalisiertes Profil (wird verändert)
 * @param suggestions Ausgabe von extract()
 * @returns Feldnamen, die gefüllt wurden
 */
function autoFill(profile, suggestions) {
  const filled = [];
  for (const [k, list] of Object.entries(group(suggestions))) {
    if (!FIELDS.includes(k) || profile._manual.includes(k) || isSet(profile, k)) continue;
    const distinct = new Set(list.map(s => String(s.value).toLowerCase()));
    if (distinct.size !== 1) continue;                    // Widerspruch → bleibt Vorschlag
    const s = list[0];
    if (TRI.includes(k) && !['yes', 'no'].includes(s.value)) continue;
    if (k in NUM) { const n = toNum(s.value, NUM[k]); if (n === null) continue; profile[k] = n; }
    else if (TRI.includes(k)) { profile[k] = s.value; if (NOTE.includes(k) && s.value === 'yes') profile[`${k}_note`] = clip(s.note, 100); }
    else profile[k] = clip(s.value, 100);
    profile._auto[k] = clip(s.snippet, 200) || 'Nachricht';
    filled.push(k);
  }
  return filled;
}

/**
 * Vorschläge, die noch etwas Neues bringen: nicht schon im Profil, nicht schon übernommen – und nicht für Felder,
 * die der Vermieter bewusst leer gemacht hat (Zurücknehmen heißt: stimmt nicht, bitte nicht nochmal vorschlagen).
 */
function pending(profile, suggestions) {
  return suggestions.filter(s => {
    if (!FIELDS.includes(s.field)) return false;
    if (profile._manual.includes(s.field) && !isSet(profile, s.field)) return false;
    if (TRI.includes(s.field)) return profile[s.field] !== s.value;
    if (s.field in NUM) return profile[s.field] !== Number(s.value);
    return String(profile[s.field] || '').toLowerCase() !== String(s.value).toLowerCase();
  });
}

/** Wert eines Feldes für Tabelle und Druck ("Ja (Katze)", "1.800 €", "Offen" → leer) */
function show(profile, k) {
  const v = profile[k];
  if (TRI.includes(k)) {
    if (v === 'no') return 'Nein';
    if (v !== 'yes') return '';
    const note = profile[`${k}_note`];
    return note ? `Ja (${note})` : 'Ja';
  }
  if (k === 'income') return v === null || v === undefined ? '' : `${Number(v).toLocaleString('de-DE')} €`;
  if (k in NUM) return v === null || v === undefined ? '' : String(v);
  return v ? String(v) : '';
}

/** Kurzangaben für die Karten in der Übersicht (ohne Einkommen): ["2 Personen", "Pflegerin", "ab 1.12."] (nur, was bekannt ist) */
function facts(p) {
  const out = [];
  if (p.persons != null) out.push(`${p.persons} ${p.persons === 1 ? 'Person' : 'Personen'}`);
  if (p.children) out.push(`${p.children} ${p.children === 1 ? 'Kind' : 'Kinder'}`);
  if (p.occupation) out.push(p.occupation);
  if (p.move_in) out.push(/^(ab|zum|ab dem)\s/i.test(p.move_in) ? p.move_in : `ab ${p.move_in}`);
  return out;
}

module.exports = { normalize, applyInput, autoFill, pending, show, facts, isSet, FIELDS, TEXT, NUM, TRI, NOTE, DOCS, LABELS };
