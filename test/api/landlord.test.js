// Vermieter-Bereich: Zugriff nur mit Vermieter-Modus und nur auf eigene Daten, Stufen (Vorgabe +
// anpassbar), Interessenten von Hand, Profil/Labels/Daumen, Vorschläge aus Nachrichten, Anzeigen.
const B = process.env.TEST_BASE;
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
const client = () => { let cookie = ''; return async (method, p, body) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const j = await r.json().catch(() => ({})); j._status = r.status; return j; }; };
(async () => {
  const V = client(), X = client();
  await V('POST', '/api/auth/register', { username: 'Vera', email: 'vera@x.de', password: 'secret123' });
  await X('POST', '/api/auth/register', { username: 'Xaver', email: 'xaver@x.de', password: 'secret123' });

  ok((await V('GET', '/api/ll/overview'))._status === 403, 'without landlord mode → 403');
  ok((await V('PUT', '/api/user/landlord', { enabled: true })).landlord === 1, 'landlord mode on');
  let o = await V('GET', '/api/ll/overview');
  ok(o.stages.map(s => s.name).join('|') === 'Neu|Angeschrieben|Besichtigung|Unterlagen da|Zusage|Absage', 'default stages');
  ok(o.stages.find(s => s.name === 'Zusage').kind === 'won' && o.stages.find(s => s.name === 'Absage').kind === 'lost', 'Zusage = won, Absage = lost');

  const ad = (await V('POST', '/api/ll/ads', { title: 'WG-Zimmer 18 m² Neustadt', ad_ref: '3579806205' })).ad;
  ok(ad && ad.ad_ref === '3579806205', 'ad created');
  ok((await V('POST', '/api/ll/ads', { title: 'doppelt', ad_ref: '3579806205' }))._status === 409, 'same ad number twice → 409');

  let r = await V('POST', '/api/ll/contacts', { name: 'Kim', ad_id: ad.id,
    message: 'Hallo! Ich möchte gern ab 1.12. einziehen. Das Jobcenter übernimmt die Miete. Erreichbar unter 0151 23456789, ich bin Nichtraucherin und habe eine Katze.' });
  ok(r.success && r.contact.stage_id === o.stages[0].id && r.contact.unread === 0, 'contact by hand, stage "Neu"');
  const cid = r.contact.id;
  let d = await V('GET', `/api/ll/contacts/${cid}`);
  // Eindeutige Angaben aus der Nachricht sind schon im Profil (leere Felder), mit Quelle "aus Nachricht"
  let pf = d.contact.profile;
  ok(pf.move_in === '1.12.' && pf.phone === '0151 23456789' && pf.smoker === 'no' && pf.pets === 'yes' && pf.pets_note === 'Katze'
     && pf.cost_coverage === 'yes' && pf.cost_coverage_note === 'Jobcenter', 'profile filled from the message: ' + JSON.stringify(pf));
  ok(['move_in', 'phone', 'smoker', 'pets', 'cost_coverage'].every(k => pf._auto[k]) && !('_manual' in pf), 'filled fields carry their source; internal marker hidden');
  ok(pf.persons === null && pf.guarantor === '' && d.suggestions.length === 0, 'nothing invented: unknown fields stay open, no leftover suggestions');

  // von Hand ändern: Quelle entfällt; die Übernahme überschreibt es nie wieder
  r = await V('PATCH', `/api/ll/contacts/${cid}`, { profile: { phone: '0170 1111111', smoker: '', docs: { schufa: true, hacker: true } }, thumb: 1, labels: ['WG-tauglich', ' ', 'WG-tauglich'] });
  ok(r.contact.profile.phone === '0170 1111111' && !r.contact.profile._auto.phone && r.contact.profile.docs.schufa === true && !('hacker' in r.contact.profile.docs), 'profile merged, unknown doc keys dropped');
  ok(r.contact.thumb === 1 && JSON.stringify(r.contact.labels) === '["WG-tauglich"]', 'thumb + labels (cleaned)');
  d = await V('GET', `/api/ll/contacts/${cid}`);
  ok(d.contact.profile.phone === '0170 1111111' && d.contact.profile.smoker === '', 'manual value and manual "offen" are not overwritten when the contact is opened again');
  ok(d.suggestions.some(s => s.field === 'phone' && s.value === '0151 23456789') && !d.suggestions.some(s => s.field === 'smoker'),
     'what differs from a manual entry stays a suggestion; a field cleared on purpose is not suggested again: ' + JSON.stringify(d.suggestions.map(s => s.field)));
  ok(d.suggestions.every(s => s.snippet && s.label && s.display), 'each suggestion shows where it comes from');
  r = await V('PATCH', `/api/ll/contacts/${cid}`, { profile: { confirm: ['move_in'] } });
  ok(!r.contact.profile._auto.move_in && r.contact.profile._auto.pets, '"confirm" drops the badge of that field only');
  r = await V('PATCH', `/api/ll/contacts/${cid}`, { profile: { confirm: true } });
  ok(Object.keys(r.contact.profile._auto).length === 0, '"confirm: true" drops all badges');
  ok((await V('PATCH', `/api/ll/contacts/${cid}`, { profile: 'x' }))._status === 400, 'invalid profile → 400');
  ok((await V('PATCH', `/api/ll/contacts/${cid}`, { thumb: 5 }))._status === 400, 'invalid thumb → 400');
  const zusage = o.stages.find(s => s.name === 'Zusage');
  ok((await V('PATCH', `/api/ll/contacts/${cid}`, { stage_id: zusage.id })).contact.stage_id === zusage.id, 'move to "Zusage"');

  // another landlord sees nothing of it
  await X('PUT', '/api/user/landlord', { enabled: true });
  ok((await X('GET', `/api/ll/contacts/${cid}`))._status === 404, 'other landlord: contact not found');
  ok((await X('PATCH', `/api/ll/contacts/${cid}`, { notes: 'x' }))._status === 404 && (await X('DELETE', `/api/ll/contacts/${cid}`))._status === 404, 'other landlord cannot change or delete it');
  ok((await X('GET', '/api/ll/overview')).contacts.length === 0, 'other landlord: empty overview');
  ok((await X('PATCH', `/api/ll/contacts/${cid}`, { stage_id: zusage.id }))._status === 404, 'foreign stage ids are useless too');

  // reply is recorded
  ok((await V('POST', `/api/ll/contacts/${cid}/messages`, { body: 'Hallo Kim, gern – passt Donnerstag 18 Uhr?' })).success, 'reply recorded');
  d = await V('GET', `/api/ll/contacts/${cid}`);
  ok(d.messages.length === 2 && d.messages[1].direction === 'out', 'thread: in + out');

  // stages: add (before won/lost), rename, move, delete (contacts move)
  r = await V('POST', '/api/ll/stages', { name: 'Warteliste' });
  ok(r.stages.map(s => s.name).join('|') === 'Neu|Angeschrieben|Besichtigung|Unterlagen da|Warteliste|Zusage|Absage', 'new open stage goes before Zusage/Absage');
  const wl = r.stages.find(s => s.name === 'Warteliste');
  r = await V('PATCH', `/api/ll/stages/${wl.id}`, { name: 'Nachrücker', move: -1 });
  ok(r.stages.map(s => s.name).join('|') === 'Neu|Angeschrieben|Besichtigung|Nachrücker|Unterlagen da|Zusage|Absage', 'rename + move');
  await V('PATCH', `/api/ll/contacts/${cid}`, { stage_id: wl.id });
  r = await V('DELETE', `/api/ll/stages/${wl.id}`);
  ok(r.success && !r.stages.some(s => s.id === wl.id), 'stage deleted');
  ok((await V('GET', `/api/ll/contacts/${cid}`)).contact.stage_id === o.stages[0].id, 'its contacts moved to the first stage');

  // ads: status
  r = await V('PATCH', `/api/ll/ads/${ad.id}`, { status: 'closed', folder: 'Haus A' });
  ok(r.ad.status === 'closed' && r.ad.closed_at && r.ad.folder === 'Haus A', 'ad closed (date kept) + folder');
  o = await V('GET', '/api/ll/overview');
  ok(o.ads[0].contacts === 1, 'ad shows its number of contacts');

  ok((await V('DELETE', `/api/ll/contacts/${cid}`)).success && (await V('GET', `/api/ll/contacts/${cid}`))._status === 404, 'contact deleted (with messages)');
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
