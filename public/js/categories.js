/**
 * categories.js – was Flatswipe sucht und wie ein Inserat davon aussieht
 *
 * Eine Datei für Browser und Server (server/index.js lädt sie mit require). Jede Kategorie
 * beschreibt, welche Felder ein Inserat hat und wo sie angezeigt werden:
 *
 *   price    Hauptpreis auf Karten: `main` (+ Zusatz `mainNote`), optional zweiter Preis `alt`
 *   facts    kurze Chips auf Karten und in der Detailansicht (z. B. „58 m²“, „2 Zi.“)
 *   costs    Liste „Kosten“ in der Detailansicht, `total` als hervorgehobene Summe
 *   details  Liste „Details“ in der Detailansicht; detailsAll: danach alle übrigen Zusatzangaben
 *   changes  Feldnamen für den Änderungsverlauf
 *   kleinanzeigen  Kategorie-IDs bei Kleinanzeigen (aus Such- und Anzeigen-URLs, siehe
 *            docs/kleinanzeigen-suche.md); alles ohne Zuordnung ist „Sonstiges“
 *   rubriken Was man in einer gespeicherten Suche wählen kann: Kleinanzeigen-Rubrik (Slug + ID),
 *            die erste ist die Vorgabe. priceLabel: Beschriftung der Preisgrenze.
 *   filters  Zusätzliche Filter einer gespeicherten Suche, als Kleinanzeigen-Merkmal an die URL
 *            gehängt ("+autos.km_i:,150000"): number mit side min/max, oder select mit Werten.
 *   message  Anfrage für "Nachricht vorbereiten" (nur Wohnungen nutzen das Bewerber-Profil)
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
      detailsAll: true,
      changes: { title: 'Titel', price: 'Preis' },
      kleinanzeigen: [216],
      priceLabel: 'Preis',
      rubriken: [{ key: 'autos', label: 'Autos', slug: 's-autos', id: 216 }],
      filters: [
        { key: 'km_max', label: 'Kilometer bis', type: 'number', facet: 'autos.km_i', side: 'max', max: 1000000, unit: 'km' },
        { key: 'ez_min', label: 'Erstzulassung ab', type: 'number', facet: 'autos.ez_i', side: 'min', min: 1950, max: 2100, placeholder: 'Jahr' },
        { key: 'fuel', label: 'Kraftstoff', type: 'select', facet: 'autos.fuel_s',
          options: [['benzin', 'Benzin'], ['diesel', 'Diesel'], ['elektro', 'Elektro'], ['hybrid', 'Hybrid'], ['lpg', 'Autogas (LPG)'], ['cng', 'Erdgas (CNG)']] },
      ],
      message: { thing: 'das Auto', visit: 'Gern würde ich es mir ansehen und eine kurze Probefahrt machen.',
                 visitDu: 'Gern würde ich es mir ansehen und eine kurze Probefahrt machen.' },
    },
    sonstiges: {
      label: 'Sonstiges', one: 'Inserat', icon: 'grid',
      price:   { main: 'price' },
      facts:   [{ key: 'attr:zustand', icon: 'check' }],
      costs:   [],
      details: [['Art', 'attr:art'], ['Typ', 'attr:typ'], ['Versand', 'attr:versand']],
      detailsAll: true,
      changes: { title: 'Titel', price: 'Preis' },
      priceLabel: 'Preis',
      message: { thing: 'den Artikel', visit: 'Gern würde ich ihn mir ansehen bzw. abholen.', visitDu: 'Gern würde ich ihn mir ansehen bzw. abholen.' },
      rubriken: [
        { key: 'fahrraeder',  label: 'Fahrräder & Zubehör',      slug: 's-fahrraeder',             id: 217 },
        { key: 'motorraeder', label: 'Motorräder & Roller',      slug: 's-motorraeder-roller',     id: 305 },
        { key: 'elektronik',  label: 'Elektronik',               slug: 's-multimedia-elektronik',  id: 161 },
        { key: 'haus-garten', label: 'Möbel, Haus & Garten',     slug: 's-haus-garten',            id: 80 },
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

  // Beschriftung für Zusatzangaben ohne eigenen Eintrag in details (Schlüssel sind ohne Umlaute)
  const ATTR_LABELS = {
    anzahl_tueren: 'Türen', umweltplakette: 'Umweltplakette', schadstoffklasse: 'Schadstoffklasse', aussenfarbe: 'Außenfarbe',
    material_innenausstattung: 'Innenausstattung', fahrzeugzustand: 'Zustand', anzahl_sitzplaetze: 'Sitzplätze',
    groesse: 'Größe', farbe: 'Farbe', marke: 'Marke', modell: 'Modell', zustand: 'Zustand', versand: 'Versand',
    rahmenhoehe: 'Rahmenhöhe', erstzulassung: 'Erstzulassung', kilometerstand: 'Kilometerstand', leistung: 'Leistung', hubraum: 'Hubraum',
  };
  const attrLabel = k => ATTR_LABELS[k] || (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, ' ');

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
    const details = rows(c.details);
    if (c.detailsAll) {
      // alle weiteren Zusatzangaben, die weder als Chip noch oben in den Details stehen
      const shown = new Set([...c.facts.map(f => f.key), ...c.details.map(d => d[1])]);
      for (const [k, v] of Object.entries(attrs(listing))) {
        if (!shown.has(`attr:${k}`) && String(v).trim()) details.push([attrLabel(k), String(v).trim()]);
      }
    }
    return { costs, total, details };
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

  // Filter einer gespeicherten Suche prüfen: { value } oder { error } (unbekannte Schlüssel fallen weg)
  function cleanFilters(category, raw) {
    const defs = (CATEGORIES[category] || {}).filters || [];
    const out = {};
    for (const f of defs) {
      const v = raw && raw[f.key];
      if (v === '' || v == null) continue;
      if (f.type === 'select') {
        if (!f.options.some(([k]) => k === v)) return { error: `Ungültige Auswahl bei „${f.label}“` };
        out[f.key] = v;
      } else {
        const n = Number(String(v).replace(/[.\s]/g, ''));
        if (!Number.isInteger(n) || n < (f.min || 0) || n > (f.max || 1e9)) return { error: `Ungültiger Wert bei „${f.label}“` };
        out[f.key] = n;
      }
    }
    return { value: out };
  }
  // Kurztext der Filter: "bis 150.000 km · ab EZ 2015 · Diesel"
  function filterSummary(category, filters) {
    const defs = (CATEGORIES[category] || {}).filters || [];
    const f = filters || {};
    return defs.filter(d => f[d.key] != null && f[d.key] !== '').map(d => {
      if (d.type === 'select') return (d.options.find(([k]) => k === f[d.key]) || [, f[d.key]])[1];
      if (d.key === 'ez_min') return `ab Baujahr ${f[d.key]}`;
      const n = Number(f[d.key]).toLocaleString('de-DE');
      return `${d.side === 'max' ? 'bis' : 'ab'} ${n}${d.unit ? ' ' + d.unit : ''}`;
    }).join(' · ');
  }

  const api = { CATEGORIES, DEFAULT, categoryOf, isCategory, attrs, value, priceParts, priceNumber, facts, lists, changeLabel, fromKleinanzeigen, rubrikOf, cleanFilters, filterSummary };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Categories = api;
})(typeof window !== 'undefined' ? window : this);
