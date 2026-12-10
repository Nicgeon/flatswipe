/**
 * ll-templates.js – Antwort-Vorlagen im Vermieter-Bereich
 *
 * Platzhalter: {name} (Vorname des Interessenten), {anzeige} (Titel), {nummer} (Anzeigennummer),
 * {unterschrift} (einmal festgelegt), {termine} (freie Besichtigungstermine der Anzeige).
 * Unbekannte Platzhalter bleiben stehen und werden gemeldet; fehlende Werte werden leer.
 */

const PLACEHOLDERS = {
  name: 'Vorname des Interessenten',
  anzeige: 'Titel der Anzeige',
  nummer: 'Anzeigennummer',
  unterschrift: 'deine Unterschrift',
  termine: 'Besichtigungstermine der Anzeige',
};

// Vorlagen, mit denen ein Vermieter startet (Ziel-Stufen über den Namen, falls vorhanden)
const STARTER = [
  { name: 'Erste Antwort', stage: 'Angeschrieben', body:
    'Hallo {name},\n\nvielen Dank für Ihr Interesse an „{anzeige}“. Das Angebot ist noch aktuell.\n\n'
    + 'Erzählen Sie mir gern kurz etwas über sich: Wer würde einziehen, ab wann, und was machen Sie beruflich?\n\n'
    + 'Viele Grüße\n{unterschrift}' },
  { name: 'Einladung zur Besichtigung', stage: 'Besichtigung', body:
    'Hallo {name},\n\ngern lade ich Sie zur Besichtigung von „{anzeige}“ ein. Diese Termine sind noch frei:\n{termine}\n\n'
    + 'Welcher passt Ihnen? Bitte bringen Sie, falls vorhanden, eine SCHUFA-Auskunft und Einkommensnachweise mit.\n\n'
    + 'Viele Grüße\n{unterschrift}' },
  { name: 'Absage', stage: 'Absage', body:
    'Hallo {name},\n\nvielen Dank für Ihr Interesse an „{anzeige}“. Leider habe ich mich für jemand anderen entschieden.\n\n'
    + 'Ich wünsche Ihnen viel Erfolg bei der weiteren Suche.\n\nViele Grüße\n{unterschrift}' },
];

const firstName = full => String(full || '').trim().split(/\s+/)[0] || '';

/**
 * @param body     Text der Vorlage
 * @param ctx      { contact: { name }, ad: { title, ad_ref, viewing_slots }, settings: { signature } }
 * @returns { text, unknown: [..] }
 */
function render(body, ctx = {}) {
  const ad = ctx.ad || {}, c = ctx.contact || {}, st = ctx.settings || {};
  const slots = String(ad.viewing_slots || '').split('\n').map(s => s.trim()).filter(Boolean);
  const values = {
    name: firstName(c.name),
    anzeige: ad.title || '',
    nummer: ad.ad_ref || '',
    unterschrift: (st.signature || '').trim(),
    termine: slots.map(s => `• ${s}`).join('\n'),
  };
  const unknown = new Set();
  const text = String(body || '').replace(/\{([a-zA-ZäöüÄÖÜß_]+)\}/g, (m, key) => {
    const k = key.toLowerCase();
    if (k in values) return values[k];
    unknown.add(m);
    return m;
  });
  // "Hallo ," wenn der Name fehlt → "Hallo,"
  return { text: text.replace(/ +,/g, ',').replace(/\n{3,}/g, '\n\n').trim(), unknown: [...unknown] };
}

module.exports = { PLACEHOLDERS, STARTER, render };
