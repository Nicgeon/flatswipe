/**
 * searches.js – gespeicherte Suchen ("Meine Suchen")
 *
 * Statt eine Such-URL zu kopieren, legt man fest: Kategorie (und Rubrik), Ort, Umkreis und
 * Preisgrenzen. Daraus baut diese Datei die Such-URL(s) für die Portale; index.js legt dafür
 * Suchagenten an (oder nutzt einen vorhandenen mit derselben URL mit) und räumt sie wieder auf.
 * Bisher gibt es nur Kleinanzeigen (docs/kleinanzeigen-suche.md), weitere Portale kommen als
 * zusätzliche Einträge in buildUrls dazu.
 */
const Categories = require('../public/js/categories');

const RADII = [0, 5, 10, 20, 30, 50, 100, 150, 200];          // km, 0 = nur dieser Ort
const MAX_PRICE = 10000000;

// "28199 Neustadt" / "Neustadt - Bremen" → "neustadt-bremen" (nur Zierde in der URL)
function placeSlug(label) {
  const s = String(label || '').toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/\d{5}/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s.slice(0, 60) || 'ort';
}

const parseFilters = j => { try { const o = typeof j === 'string' ? JSON.parse(j || '{}') : (j || {}); return o && typeof o === 'object' ? o : {}; } catch (_) { return {}; } };

// Such-URLs einer gespeicherten Suche: [{ platform, url }]
function buildUrls(s) {
  const r = Categories.rubrikOf(s.category, s.rubrik);
  if (!r || !s.place_id) return [];
  const price = (s.price_min || s.price_max) ? `preis:${s.price_min || ''}:${s.price_max || ''}/` : '';
  const radius = s.radius_km ? `r${s.radius_km}` : '';
  // Merkmal-Filter hängen mit "+" am Kategorie-Abschnitt: +autos.km_i:,150000 / +autos.ez_i:2015, / +autos.fuel_s:diesel
  const filters = parseFilters(s.filters_json);
  const facets = ((Categories.CATEGORIES[s.category] || {}).filters || []).filter(f => filters[f.key] != null).map(f =>
    f.type === 'select' ? `+${f.facet}:${filters[f.key]}` : `+${f.facet}:${f.side === 'min' ? `${filters[f.key]},` : `,${filters[f.key]}`}`).join('');
  return [{
    platform: 'kleinanzeigen',
    url: `https://www.kleinanzeigen.de/${r.slug}/${placeSlug(s.place_label)}/${price}c${r.id}l${s.place_id}${radius}${facets}`,
  }];
}

// Kurzer Name, wenn keiner angegeben ist: "Autos · Bremen + 20 km · bis 5.000 €"
function autoName(s) {
  const c = Categories.CATEGORIES[s.category];
  const r = Categories.rubrikOf(s.category, s.rubrik);
  const what = c && c.rubriken && c.rubriken.length > 1 ? r.label : (c ? c.label : 'Suche');
  const where = `${s.place_label || ''}${s.radius_km ? ` + ${s.radius_km} km` : ''}`;
  const fmt = n => Number(n).toLocaleString('de-DE');
  const price = s.price_max ? `bis ${fmt(s.price_max)} €` : s.price_min ? `ab ${fmt(s.price_min)} €` : '';
  return [what, where, price].filter(Boolean).join(' · ').slice(0, 100);
}

/**
 * Prüft und vereinheitlicht die Eingaben aus dem Formular.
 * @returns { value } oder { error }
 */
function normalize(b) {
  if (!b || typeof b !== 'object') return { error: 'Ungültige Anfrage' };
  const category = String(b.category || '');
  if (!Categories.isCategory(category)) return { error: 'Bitte eine Kategorie wählen' };
  const rubrik = Categories.rubrikOf(category, b.rubrik);
  if (!rubrik) return { error: 'Für diese Kategorie gibt es noch keine Suche' };
  const placeId = Number(b.place_id);
  const placeLabel = typeof b.place_label === 'string' ? b.place_label.trim() : '';
  if (!Number.isInteger(placeId) || placeId <= 0 || !placeLabel) return { error: 'Bitte einen Ort aus der Liste wählen' };
  if (placeLabel.length > 100) return { error: 'Ort ist zu lang' };
  const radius = Number(b.radius_km) || 0;
  if (!RADII.includes(radius)) return { error: 'Ungültiger Umkreis' };
  const price = v => {
    if (v === '' || v == null) return { v: null };
    const n = Number(String(v).replace(/[.\s€]/g, '').replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > MAX_PRICE) return { error: true };
    return { v: Math.round(n) };
  };
  const pMin = price(b.price_min), pMax = price(b.price_max);
  if (pMin.error || pMax.error) return { error: 'Ungültige Preisgrenze' };
  if (pMin.v != null && pMax.v != null && pMin.v > pMax.v) return { error: 'Der Mindestpreis liegt über dem Höchstpreis' };
  const visibility = ['private', 'group', 'global'].includes(b.visibility) ? b.visibility : 'private';
  const visibilityId = visibility === 'group' ? (parseInt(b.visibility_id) || null) : null;
  if (visibility === 'group' && !visibilityId) return { error: 'Bitte eine Gruppe wählen' };
  const filters = Categories.cleanFilters(category, b.filters);
  if (filters.error) return { error: filters.error };
  const value = {
    category, rubrik: rubrik.key, place_id: placeId, place_label: placeLabel, radius_km: radius,
    price_min: pMin.v, price_max: pMax.v, visibility, visibility_id: visibilityId,
    filters_json: JSON.stringify(filters.value),
  };
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (name.length > 100) return { error: 'Name ist zu lang (höchstens 100 Zeichen)' };
  value.name = name || autoName(value);
  return { value };
}

module.exports = { RADII, buildUrls, normalize, autoName, placeSlug, parseFilters };
