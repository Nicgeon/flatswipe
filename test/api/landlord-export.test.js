// Vermieter: Export als CSV und Druckansicht (Auswahl, Formel-Schutz, Escaping), Aufräumen nach
// Ende einer Anzeige (Zusage bleibt), Aufbewahrungs-Einstellung, nur eigene Daten.
const B = process.env.TEST_BASE;
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
const client = () => { let cookie = ''; const f = async (method, p, body, raw) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  if (raw) return { status: r.status, type: r.headers.get('content-type') || '', disp: r.headers.get('content-disposition') || '', bom: null, text: '' , ...(await r.arrayBuffer().then(b => { const u = new Uint8Array(b); return { bom: u[0] === 0xef && u[1] === 0xbb && u[2] === 0xbf, text: new TextDecoder().decode(u) }; })) };
  const j = await r.json().catch(() => ({})); j._status = r.status; return j; }; return f; };
(async () => {
  const V = client(), X = client();
  await V('POST', '/api/auth/register', { username: 'Vera', email: 'vera@x.de', password: 'secret123' });
  await X('POST', '/api/auth/register', { username: 'Xaver', email: 'xaver@x.de', password: 'secret123' });
  ok((await V('GET', '/api/ll/export.csv', null, true)).status === 403, 'export without landlord mode → 403');
  await V('PUT', '/api/user/landlord', { enabled: true }); await X('PUT', '/api/user/landlord', { enabled: true });

  const stages = (await V('GET', '/api/ll/overview')).stages, stage = n => stages.find(s => s.name === n).id;
  const ad = (await V('POST', '/api/ll/ads', { title: 'Altbau; 3 "Zimmer"', ad_ref: '3579806205' })).ad;
  const kim = (await V('POST', '/api/ll/contacts', { name: 'Kim Meyer', ad_id: ad.id, message: 'Hallo <b>!</b>' })).contact;
  const eve = (await V('POST', '/api/ll/contacts', { name: '=HYPERLINK("x")', ad_id: ad.id })).contact;
  const tom = (await V('POST', '/api/ll/contacts', { name: 'Tom', ad_id: ad.id })).contact;
  await V('PATCH', `/api/ll/contacts/${kim.id}`, { profile: { phone: '+49 151 2345', occupation: 'Studentin', docs: { schufa: true } }, thumb: 1,
    notes: 'Zeile 1\nZeile 2', labels: ['WG-tauglich'], stage_id: stage('Zusage') });

  let r = await V('GET', '/api/ll/export.csv', null, true);
  const lines = r.text.replace(/^\ufeff/, '').trim().split('\r\n');
  ok(r.type.startsWith('text/csv') && /attachment; filename="interessenten-\d{4}-\d\d-\d\d\.csv"/.test(r.disp) && r.bom, 'CSV download with BOM');
  ok(lines[0].startsWith('Name;Anzeige;Anzeigennummer;Stufe;Bewertung;Labels;Telefon'), 'header row');
  const kimLine = r.text.split('\r\n').find(l => l.startsWith('Kim Meyer'));
  ok(kimLine && kimLine.includes('"Altbau; 3 ""Zimmer"""') && kimLine.includes(';Zusage;Daumen hoch;WG-tauglich;') && kimLine.includes(";'+49 151 2345;") &&
     kimLine.includes('Studentin') && kimLine.includes(';SCHUFA;'), 'Kim: escaped ad title, stage, rating, profile, docs');
  ok(r.text.includes('"Zeile 1\nZeile 2"'), 'multi-line notes quoted');
  ok(r.text.includes(`'=HYPERLINK(""x"")`), 'formula injection neutralised');

  r = await V('GET', `/api/ll/export.csv?ids=${kim.id},${tom.id}&stage=${stage('Zusage')}`, null, true);
  ok(r.text.includes('Kim Meyer') && !r.text.includes('Tom') && !r.text.includes('HYPERLINK'), 'selection by ids + stage');

  r = await V('GET', `/api/ll/print?ids=${kim.id}&messages=1`, null, true);
  ok(r.type.startsWith('text/html') && r.text.includes('<h2>Kim Meyer</h2>') && r.text.includes('Hallo &lt;b&gt;!&lt;/b&gt;') && !r.text.includes('<b>!</b>'),
     'print view with messages, HTML escaped');
  ok(r.text.includes('<script src="/js/ll-print.js"></script>') && !/<script>/.test(r.text) && !/onclick=/.test(r.text), 'print view: no inline scripts');
  ok(!(await V('GET', `/api/ll/print?ids=${kim.id}`, null, true)).text.includes('class="msg'), 'messages only on request');

  // other landlord sees nothing
  ok(!(await X('GET', '/api/ll/export.csv', null, true)).text.includes('Kim'), 'other landlord: own export only');
  ok(!(await X('GET', `/api/ll/print?ids=${kim.id}&messages=1`, null, true)).text.includes('Kim'), 'other landlord: foreign ids ignored');
  ok((await X('GET', `/api/ll/ads/${ad.id}/cleanup`))._status === 404 && (await X('POST', `/api/ll/ads/${ad.id}/cleanup`))._status === 404, 'other landlord cannot clean up');

  // ad finished → clean up everyone except "Zusage"
  await V('PATCH', `/api/ll/ads/${ad.id}`, { status: 'closed' });
  r = await V('GET', `/api/ll/ads/${ad.id}/cleanup`);
  ok(r.count === 2 && r.kept === 1, 'dry run: 2 to delete, 1 kept');
  r = await V('POST', `/api/ll/ads/${ad.id}/cleanup`);
  ok(r.success && r.deleted === 2, 'cleanup deletes 2');
  const left = (await V('GET', '/api/ll/overview')).contacts;
  ok(left.length === 1 && left[0].name === 'Kim Meyer', 'only the accepted tenant remains');

  // retention setting
  ok((await V('GET', '/api/ll/retention')).months === 6, 'default retention: 6 months');
  await V('PATCH', '/api/ll/settings', { retention_months: 12 });
  ok((await V('GET', '/api/ll/retention')).months === 12 && (await V('GET', '/api/ll/retention')).due_soon === 0, 'retention changed, nothing due');
  if (fails) console.log(`${fails} FAILS`);
})().catch(e => { console.log('ERR', e && (e.stack || e)); process.exit(1); });
