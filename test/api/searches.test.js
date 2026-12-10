// Gespeicherte Suchen: Flatswipe baut die Such-URL, legt den Agenten an, teilt ihn bei gleicher URL,
// räumt ihn wieder auf; die Sichtbarkeit der Treffer folgt der Suche.
const B = process.env.TEST_BASE;
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
const client = () => { let cookie = ''; return async (method, p, body) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const j = await r.json().catch(() => ({})); j._status = r.status; return j; }; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = async (fn, n = 50) => { for (let i = 0; i < n; i++) { const v = await fn(); if (v) return v; await sleep(100); } return null; };
(async () => {
  const A = client(), Bn = client(), C = client();
  await A('POST', '/api/auth/register', { username: 'Anna', email: 'anna@x.de', password: 'secret123' });
  await Bn('POST', '/api/auth/register', { username: 'Ben', email: 'ben@x.de', password: 'secret123' });
  await C('POST', '/api/auth/register', { username: 'Cem', email: 'cem@x.de', password: 'secret123' });

  const places = (await A('GET', '/api/places?q=28199')).places;
  ok(places.length === 1 && places[0].id === 42, 'place lookup: 28199 → id 42');

  let r = await A('POST', '/api/searches', { category: 'auto', place_id: 42, place_label: '28199 Neustadt', radius_km: 20, price_max: 5000 });
  ok(r.success && r.search.name === 'Autos · 28199 Neustadt + 20 km · bis 5.000 €', 'name is generated: ' + r.search?.name);
  ok(r.search.jobs.length === 1, 'one agent created for the search');
  const s1 = r.search;
  const jobs = (await A('GET', '/api/jobs')).jobs;
  ok(!jobs.some(j => j.id === s1.jobs[0].id), 'the agent is not listed under "Eigene Such-URLs"');

  const managed = (await A('GET', '/api/jobs?managed=1')).jobs.find(j => j.id === s1.jobs[0].id);   // Anna is admin
  ok(managed && managed.search_url === 'https://www.kleinanzeigen.de/s-autos/neustadt/preis::5000/c216l42r20', 'built URL: ' + managed?.search_url);
  ok(managed.category === 'auto' && managed.managed === 1, 'agent has the category and is marked as managed');
  r = await Bn('POST', '/api/searches', { category: 'auto', place_id: 42, place_label: '28199 Neustadt', radius_km: 20, price_max: 5000, name: 'Bens Autosuche' });
  ok(r.success && r.search.jobs[0].id === s1.jobs[0].id, 'same criteria → the agent is shared, not duplicated');
  const sB = r.search;

  // listings found by the agent: visible to Anna and Ben (their searches), not to Cem
  const seen = await waitFor(async () => ((await A('GET', '/api/listings/swipe')).listings || []).length >= 2 && true);
  ok(seen, 'listings from the agent arrive in Anna\'s stack');
  const titlesA = ((await A('GET', '/api/listings/swipe')).listings || []).map(l => l.title);
  const titlesB = ((await Bn('GET', '/api/listings/swipe')).listings || []).map(l => l.title);
  const titlesC = ((await C('GET', '/api/listings/swipe')).listings || []).map(l => l.title);
  ok(titlesA.includes('Golf 7 aus der Suche') && titlesB.includes('Golf 7 aus der Suche'), 'both searchers see the hits');
  ok(!titlesC.includes('Golf 7 aus der Suche'), 'someone without the search does not (searches are private by default)');
  ok(((await A('GET', '/api/listings/swipe')).listings || []).find(l => l.title === 'Golf 7 aus der Suche').category === 'auto', 'hits get the search\'s category');

  // car filters become Kleinanzeigen facets in the URL
  r = await A('POST', '/api/searches', { category: 'auto', place_id: 1, place_label: 'Bremen', radius_km: 50, filters: { km_max: '150.000', ez_min: '2015', fuel: 'diesel' } });
  const fj = (await A('GET', '/api/jobs?managed=1')).jobs.find(j => j.id === r.search.jobs[0].id);
  ok(fj && fj.search_url === 'https://www.kleinanzeigen.de/s-autos/bremen/c216l1r50+autos.km_i:,150000+autos.ez_i:2015,+autos.fuel_s:diesel', 'filters in the URL: ' + fj?.search_url);
  ok(JSON.parse(r.search.filters_json).km_max === 150000, 'filters stored as numbers');
  ok((await A('POST', '/api/searches', { category: 'auto', place_id: 1, place_label: 'Bremen', filters: { fuel: 'kerosin' } })).error, 'unknown filter value → error');
  await A('DELETE', `/api/searches/${r.search.id}`);

  // validation
  r = await A('POST', '/api/searches', { category: 'auto', place_label: 'Bremen' });
  ok(r._status === 400 && /Ort/.test(r.error), 'no place id → error: ' + r.error);
  r = await A('POST', '/api/searches', { category: 'auto', place_id: 1, place_label: 'Bremen', radius_km: 7 });
  ok(r._status === 400 && /Umkreis/.test(r.error), 'radius outside the list → error');
  r = await A('POST', '/api/searches', { category: 'auto', place_id: 1, place_label: 'Bremen', price_min: 9000, price_max: 100 });
  ok(r._status === 400 && /Mindestpreis/.test(r.error), 'min > max → error');
  r = await A('POST', '/api/searches', { category: 'raketen', place_id: 1, place_label: 'Bremen' });
  ok(r._status === 400, 'unknown category → error');
  r = await Bn('PATCH', `/api/searches/${s1.id}`, { category: 'auto', place_id: 1, place_label: 'Bremen' });
  ok(r._status === 403, 'others cannot change someone\'s search');

  // editing: Anna moves her search → own new agent, Ben keeps the shared one
  r = await A('PATCH', `/api/searches/${s1.id}`, { category: 'wohnung', rubrik: 'wg', place_id: 1, place_label: 'Bremen', radius_km: 0, price_max: 600 });
  ok(r.success && r.search.jobs.length === 1 && r.search.jobs[0].id !== sB.jobs[0].id, 'changed criteria → another agent');
  ok(r.search.category === 'wohnung' && r.search.rubrik === 'wg' && /WG & auf Zeit · Bremen · bis 600 €/.test(r.search.name), 'category/rubric/name updated: ' + r.search.name);
  const bSearch = (await Bn('GET', '/api/searches')).searches.find(s => s.id === sB.id);
  ok(bSearch && bSearch.jobs[0].id === sB.jobs[0].id, 'Ben\'s search still has the shared agent');

  // deleting: the last user of a managed agent removes it
  ok((await Bn('DELETE', `/api/searches/${sB.id}`)).success, 'Ben deletes his search');
  const titlesB2 = ((await Bn('GET', '/api/listings/swipe')).listings || []).map(l => l.title);
  ok(!titlesB2.includes('Golf 7 aus der Suche'), 'after deleting, Ben no longer sees the hits');
  const allJobs = (await A('GET', '/api/jobs?managed=1')).jobs.map(j => j.id);   // Anna is admin → sees every agent
  ok(!allJobs.includes(sB.jobs[0].id), 'the agent nobody needs any more is removed');

  // a manual agent with the same URL is shared, and keeps running for the search when its owner deletes it
  const manual = (await C('POST', '/api/jobs', { label: 'Cems Fahrradsuche', search_url: 'https://www.kleinanzeigen.de/s-fahrraeder/bremen/c217l1r10', visibility: 'private' })).job;
  r = await A('POST', '/api/searches', { category: 'sonstiges', rubrik: 'fahrraeder', place_id: 1, place_label: 'Bremen', radius_km: 10 });
  ok(manual && r.success && r.search.jobs[0].id === manual.id, 'a search with the same criteria uses Cem\'s existing manual agent');
  await C('DELETE', `/api/jobs/${manual.id}`);
  const still = (await A('GET', '/api/jobs?managed=1')).jobs.find(j => j.id === manual.id);
  ok(still && still.managed === 1 && !(await C('GET', '/api/jobs')).jobs.some(j => j.id === manual.id), 'Cem deletes it → gone from his list, keeps serving Anna\'s search');
  await A('DELETE', `/api/searches/${r.search.id}`);
  ok(!(await A('GET', '/api/jobs?managed=1')).jobs.some(j => j.id === manual.id), 'and goes once that search is deleted too');
  const mine = (await A('GET', '/api/searches')).searches;
  ok(mine.length === 1 && mine[0].mine && mine[0].category === 'wohnung', 'Anna lists her remaining search');
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
