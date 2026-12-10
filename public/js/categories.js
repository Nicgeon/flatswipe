/**
 * categories.js – was Flatswipe sucht und wie ein Inserat davon aussieht
 *
 * Eine Datei für Browser und Server (server/index.js lädt sie mit require). Jede Kategorie
 * beschreibt, welche Felder ein Inserat hat und wo sie angezeigt werden:
 *
 *   price    Hauptpreis auf Karten: `main` (+ Zusatz `mainNote`), optional zweiter Preis `alt`
 *   facts    kurze Chips auf Karten und in der Detailansicht (z. B. „58 m²“, „2 Zi.“)
 *   costs    Liste „Kosten“ in der Detailansicht, `total` als hervorgehobene Summe
 *   details  Liste „Details“ in der Detailansicht
 *   changes  Feldnamen für den Änderungsverlauf
 *   kleinanzeigen  Kategorie-IDs bei Kleinanzeigen (aus Such- und Anzeigen-URLs, siehe
 *            docs/kleinanzeigen-suche.md); alles ohne Zuordnung ist „Sonstiges“
 *   rubriken Was man in einer gespeicherten Suche wählen kann: Kleinanzeigen-Rubrik (Slug + ID),
 *            die erste ist die Vorgabe. priceLabel: Beschriftung der Preisgrenze.
 *
 * Ein Feldschlüssel ist eine Spalte von `listings` (Wohnungen haben eigene Spalten) oder
 * `attr:<name>` für die Zusatzangaben in `listings.attrs_json` (alle anderen Kategorien).
 */
(function (root) {
  'use strict';

  const CATEGORIES = {
    wohnung: {
      label: 'Wohnungen', one: 'Wohnung', icon: 'home',
      price:   { main: 'price_cold', mainNote: 'kalt', alt: 'price', altNote: 'warm' },
      facts:   [{ key: 'size', icon: 'area' }, { key: 'rooms', icon: 'door', suffix: ' Zi.' }],
      costs:   [['Kaltmiete', 'price_cold'], ['Nebenkosten', 'nebenkosten'], ['Heizkosten', 'heizkosten'], ['Kaution', 'kaution']],
      total:   ['Warmmiete', 'price'],
      details: [['Wohnungstyp', 'property_type'], ['Verfügbar ab', 'available_from']],
      changes: { title: 'Titel', price: 'Warmmiete', price_cold: 'Kaltmiete', size: 'Größe', rooms: 'Zimmer' },
      // Immobilien, Eigentumswohnungen, Auf Zeit & WG, Mietwohnungen, Häuser zur Miete/zum Kauf,
      // Ferien- & Auslandsimmobilien, Neubauprojekte
      kleinanzeigen: [195, 196, 199, 203, 205, 208, 275, 403],
      priceLabel: 'Miete',
      rubriken: [
        { key: 'mieten',      label: 'Wohnung mieten', slug: 's-wohnung-mieten', id: 203 },
        { key: 'wg',          label: 'WG & auf Zeit',  slug: 's-auf-zeit-wg',    id: 199 },
        { key: 'haus-mieten', label: 'Haus mieten',    slug: 's-haus-mieten',    id: 205 },
        { key: 'kaufen',      label: 'Wohnung kaufen', slug: 's-wohnung-kaufen', id: 196 },
        { key: 'haus-kaufen', label: 'Haus kaufen',    slug: 's-haus-kaufen',    id: 208 },
      ],
    },
    auto: {
      label: 'Autos', one: 'Auto', icon: 'car',
      price:   { main: 'price' },
      facts:   [{ key: 'attr:kilometerstand', icon: 'gauge' }, { key: 'attr:erstzulassung', icon: 'calendar', prefix: 'EZ ' }],
      costs:   [],
      details: [['Marke', 'attr:marke'], ['Modell', 'attr:modell'], ['Leistung', 'attr:leistung'], ['Kraftstoff', 'attr:kraftstoff'],
                ['Getriebe', 'attr:getriebe'], ['Fahrzeugtyp', 'attr:fahrzeugtyp'], ['HU bis', 'attr:hu']],
      changes: { title: 'Titel', price: 'Preis' },
      kleinanzeigen: [216],
      priceLabel: 'Preis',
      rubriken: [{ key: 'autos', label: 'Autos', slug: 's-autos', id: 216 }],
    },
    sonstiges: {
      label: 'Sonstiges', one: 'Inserat', icon: 'grid',
      price:   { main: 'price' },
      facts:   [],
      costs:   [],
      details: [['Zustand', 'attr:zustand'], ['Versand', 'attr:versand']],
      changes: { title: 'Titel', price: 'Preis' },
      priceLabel: 'Preis',
      rubriken: [
        { key: 'fahrraeder',  label: 'Fahrräder & Zubehör',      slug: 's-fahrraeder',             id: 217 },
        { key: 'motorraeder', label: 'Motorräder & Roller',      slug: 's-motorraeder-roller',     id: 305 },
        { key: 'elektronik',  label: 'Elektronik',               slug: 's-multimedia-elektronik',  id: 161 },
        { key: 'haus-garten', label: 'Haus & Garten',            slug: 's-haus-garten',            id: 80 },
        { key: 'mode',        label: 'Mode & Beauty',            slug: 's-mode-beauty',            id: 153 },
        { key: 'familie',     label: 'Familie, Kind & Baby',     slug: 's-familie-kind-baby',      id: 17 },
        { key: 'freizeit',    label: 'Freizeit & Hobby',         slug: 's-freizeit-nachbarschaft', id: 185 },
      ],
    },
  };
  const DEFAULT = 'wohnung';

  const categoryOf = listing => CATEGORIES[listing && listing.category] || CATEGORIES[DEFAULT];
  const isCategory = key => Object.prototype.hasOwnProperty.call(CATEGORIES, key);

  // Zusatzangaben eines Inserats (attrs_json), einmal gelesen und am Objekt gemerkt
  function attrs(listing) {
    if (!listing) return {};
    if (listing._attrs) return listing._attrs;
    let a = {};
    try { a = JSON.parse(listing.attrs_json || '{}') || {}; } catch (_) { a = {}; }
    if (typeof a !== 'object' || Array.isArray(a)) a = {};
    try { Object.defineProperty(listing, '_attrs', { value: a, enumerable: false }); } catch (_) {}
    return a;
  }

  // Wert eines Feldes als getrimmter Text ('' wenn leer)
  function value(listing, key) {
    if (!key || !listing) return '';
    const v = key.startsWith('attr:') ? attrs(listing)[key.slice(5)] : listing[key];
    return v == null ? '' : String(v).trim();
  }

  // { main, note, alt, altNote } – note/alt nur, wenn es den Hauptpreis auch gibt
  function priceParts(listing) {
    const p = categoryOf(listing).price;
    const main = value(listing, p.main), alt = p.alt ? value(listing, p.alt) : '';
    if (main) return { main, note: p.mainNote || '', alt: alt && alt !== main ? alt : '', altNote: p.altNote || '' };
    return { main: alt, note: '', alt: '', altNote: '' };   // nur der zweite Preis bekannt (z. B. nur Warmmiete)
  }

  // Preis als Zahl zum Sortieren (Infinity ohne Preis): "1.150,50 €" → 1150.5
  function priceNumber(listing) {
    const raw = priceParts(listing).main.replace(/[^\d.,]/g, '');
    if (!raw) return Infinity;
    const n = parseFloat(raw.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : Infinity;
  }

  // Chips: [{ icon, text }]
  const facts = listing => categoryOf(listing).facts
    .map(f => ({ f, v: value(listing, f.key) }))
    .filter(x => x.v)
    .map(({ f, v }) => ({ icon: f.icon, text: `${f.prefix || ''}${v}${f.suffix || ''}` }));

  // { costs: [[label, value]], total: [label, value] | null, details: [[label, value]] }
  function lists(listing) {
    const c = categoryOf(listing);
    const rows = defs => defs.map(([label, key]) => [label, value(listing, key)]).filter(([, v]) => v);
    const costs = rows(c.costs);
    let total = null;
    if (c.total) {
      const t = value(listing, c.total[1]);
      // Summe nur neben dem Grundbetrag (erste Kostenzeile, z. B. Kaltmiete) und nur, wenn sie davon abweicht
      const base = value(listing, c.costs[0] && c.costs[0][1]);
      if (t && base && t !== base) total = [c.total[0], t];
    }
    return { costs, total, details: rows(c.details) };
  }

  const changeLabel = (listing, field) => categoryOf(listing).changes[field] || field;

  // Kategorie zu einer Kleinanzeigen-Kategorie-ID ('sonstiges' ohne Zuordnung)
  function fromKleinanzeigen(id) {
    const n = Number(id);
    for (const [key, c] of Object.entries(CATEGORIES)) if ((c.kleinanzeigen || []).includes(n)) return key;
    return 'sonstiges';
  }

  const rubrikOf = (category, key) => {
    const r = (CATEGORIES[category] || {}).rubriken || [];
    return r.find(x => x.key === key) || r[0] || null;
  };

  const api = { CATEGORIES, DEFAULT, categoryOf, isCategory, attrs, value, priceParts, priceNumber, facts, lists, changeLabel, fromKleinanzeigen, rubrikOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Categories = api;
})(typeof window !== 'undefined' ? window : this);
