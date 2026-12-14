// Vermieter-Vorlagen über die API: anlegen/ändern/löschen, Unterschrift, Termine je Anzeige,
// für einen Interessenten ausfüllen, beim Festhalten die Ziel-Stufe setzen, nur eigene Daten.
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
  ok((await V('GET', '/api/ll/templates'))._status === 403, 'without landlord mode → 403');
  await V('PUT', '/api/user/landlord', { enabled: true }); await X('PUT', '/api/user/landlord', { enabled: true });

  let d = await V('GET', '/api/ll/templates');
  ok(d.templates.length === 3 && Object.keys(d.placeholders).join() === 'name,anzeige,nummer,unterschrift,termine', 'starter templates + placeholders');
  const stages = (await V('GET', '/api/ll/overview')).stages, stage = n => stages.find(s => s.name === n).id;

  ok((await V('PATCH', '/api/ll/settings', { signature: '  Maria Beispiel\nTel. 0151 1  ' })).settings.signature === 'Maria Beispiel\nTel. 0151 1', 'signature saved');
  ok((await V('PATCH', '/api/ll/settings', { retention_months: 5 }))._status === 400, 'invalid retention → 400');

  const ad = (await V('POST', '/api/ll/ads', { title: 'Altbau 3 Zimmer', ad_ref: '3579806205' })).ad;
  ok((await V('PATCH', `/api/ll/ads/${ad.id}`, { viewing_slots: 'Di, 18:00 Uhr\nSa, 11:00 Uhr' })).ad.viewing_slots === 'Di, 18:00 Uhr\nSa, 11:00 Uhr', 'viewing slots saved');

  ok((await V('POST', '/api/ll/templates', { name: '', body: 'x' }))._status === 400, 'name required');
  ok((await V('POST', '/api/ll/templates', { name: 'x', body: ' ' }))._status === 400, 'text required');
  ok((await V('POST', '/api/ll/templates', { name: 'x', body: 'y', stage_id: 999999 }))._status === 400, 'unknown stage → 400');
  let r = await V('POST', '/api/ll/templates', { name: 'Termin', body: 'Hallo {name},\nTermine für {anzeige}:\n{termine}\n{unterschrift}',
    stage_id: stage('Besichtigung'), auto_first: true, ad_ids: [ad.id, 424242] });
  const t = r.templates.find(x => x.name === 'Termin');
  ok(t && t.auto_first && JSON.stringify(t.ad_ids) === JSON.stringify([ad.id]) && t.stage_id === stage('Besichtigung'), 'template created, unknown ad ids dropped');

  const p = await V('POST', '/api/ll/templates/preview', { body: 'Hallo {name} – {anzeige} {xyz}', ad_id: ad.id });
  ok(p.text === 'Hallo Alex – Altbau 3 Zimmer {xyz}' && p.unknown[0] === '{xyz}', 'preview with sample contact and real ad');

  const c = (await V('POST', '/api/ll/contacts', { name: 'Kim Meyer', ad_id: ad.id, message: 'Hallo!' })).contact;
  r = await V('POST', `/api/ll/contacts/${c.id}/render`, { template_id: t.id });
  ok(r.text === 'Hallo Kim,\nTermine für Altbau 3 Zimmer:\n• Di, 18:00 Uhr\n• Sa, 11:00 Uhr\nMaria Beispiel\nTel. 0151 1', 'rendered for the contact: ' + JSON.stringify(r.text));
  r = await V('POST', `/api/ll/contacts/${c.id}/messages`, { body: r.text, template_id: t.id });
  ok(r.success && r.stage_id === stage('Besichtigung'), 'recording a template reply moves the contact to the target stage');
  r = await V('POST', `/api/ll/contacts/${c.id}/messages`, { body: 'Erste Antwort', template_id: (await V('GET', '/api/ll/templates')).templates[0].id });
  ok(r.stage_id === stage('Besichtigung'), 'an earlier stage does not move the contact back');

  ok((await V('PATCH', `/api/ll/templates/${t.id}`, { auto_first: false, name: 'Termine' })).templates.find(x => x.id === t.id).name === 'Termine', 'template changed');
  ok(!(await V('GET', '/api/ll/templates')).templates.find(x => x.id === t.id).auto_first && (await V('GET', '/api/ll/templates')).templates.find(x => x.id === t.id).ad_ids[0] === ad.id, 'partial change keeps the other fields');

  // only own data
  ok((await X('GET', '/api/ll/templates')).templates.every(x => x.name !== 'Termine'), 'other landlord: own templates only');
  ok((await X('PATCH', `/api/ll/templates/${t.id}`, { name: 'hack' }))._status === 404 && (await X('DELETE', `/api/ll/templates/${t.id}`))._status === 404, 'other landlord cannot change or delete');
  ok((await X('POST', `/api/ll/contacts/${c.id}/render`, { template_id: t.id }))._status === 404, 'other landlord cannot render with foreign data');
  const xc = (await X('POST', '/api/ll/contacts', { name: 'Y' })).contact;
  ok((await X('POST', `/api/ll/contacts/${xc.id}/render`, { template_id: t.id }))._status === 404, '… not even into an own contact');

  // deleting the target stage clears it from the template
  const extra = (await V('POST', '/api/ll/stages', { name: 'Warteliste' })).stages.find(s => s.name === 'Warteliste');
  await V('PATCH', `/api/ll/templates/${t.id}`, { stage_id: extra.id });
  await V('DELETE', `/api/ll/stages/${extra.id}`);
  ok((await V('GET', '/api/ll/templates')).templates.find(x => x.id === t.id).stage_id === null, 'deleted stage → template no longer moves');

  ok((await V('DELETE', `/api/ll/templates/${t.id}`)).templates.length === 3, 'template deleted');
  if (fails) console.log(`${fails} FAILS`);
})().catch(e => { console.log('ERR', e && (e.stack || e)); process.exit(1); });
