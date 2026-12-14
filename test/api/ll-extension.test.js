// Kleinanzeigen-Chat über die Browser-Erweiterung: Koppeln (Einmal-Code → Geräte-Token), Zugriff nur
// mit Token, CORS, Abgleich (Import, Doppelte, automatische Antwort), Outbox (jede Nachricht genau
// einmal), Diagnose nur als Aufbau, Trennen, nur eigene Daten.
const B = process.env.TEST_BASE;
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
const client = () => { let cookie = ''; return async (method, p, body) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const j = await r.json().catch(() => ({})); j._status = r.status; return j; }; };
const ext = token => async (method, p, body) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), 'X-Flatswipe-Ext': '0.1.0' },
    body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); j._status = r.status; j._cors = r.headers.get('access-control-allow-origin'); return j; };
(async () => {
  const V = client(), X = client();
  await V('POST', '/api/auth/register', { username: 'Vera', email: 'vera@x.de', password: 'secret123' });
  await X('POST', '/api/auth/register', { username: 'Xaver', email: 'xaver@x.de', password: 'secret123' });
  ok((await V('POST', '/api/ll/ka/pair-code'))._status === 403, 'pairing needs landlord mode');
  await V('PUT', '/api/user/landlord', { enabled: true }); await X('PUT', '/api/user/landlord', { enabled: true });

  let st = await V('GET', '/api/ll/ka');
  ok(st.connection.status === 'disconnected' && st.connection.devices.length === 0 && st.connection.interval_min === 5, 'not connected yet, interval 5 min');
  const pc = await V('POST', '/api/ll/ka/pair-code');
  ok(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(pc.code) && pc.key === `${B}/#koppeln=${pc.code}` && pc.expires_in === 600, 'pairing key = address + one-time code (10 min)');

  ok((await ext()('POST', '/api/ext/pair', { code: 'AAAA-BBBB' }))._status === 400, 'wrong code → 400');
  const pre = await fetch(B + '/api/ext/pair', { method: 'OPTIONS' });
  ok(pre.status === 204 && pre.headers.get('access-control-allow-origin') === '*' && /Authorization/.test(pre.headers.get('access-control-allow-headers')) && /X-Flatswipe-Ext/.test(pre.headers.get('access-control-allow-headers')), 'CORS preflight for the extension');
  const p = await ext()('POST', '/api/ext/pair', { code: pc.code.toLowerCase().replace('-', ' '), name: 'Chrome am Laptop', version: '0.1.0' });
  ok(p.success && /^fsx_/.test(p.token) && p.user === 'Vera' && p._cors === '*', 'paired (code case/format tolerant), token issued');
  ok((await ext()('POST', '/api/ext/pair', { code: pc.code }))._status === 400, 'code works only once');
  const E = ext(p.token);

  ok((await ext()('GET', '/api/ext/status'))._status === 401 && (await ext('fsx_' + 'x'.repeat(40))('GET', '/api/ext/status'))._status === 401, 'no/wrong token → 401');
  ok((await fetch(B + '/api/ext/status', { headers: { cookie: '' } })).status === 401, 'session cookie alone is not enough');
  let s = await E('GET', '/api/ext/status');
  ok(s.user === 'Vera' && s.interval_min === 5 && s.outbox === 0, 'status for the extension');
  st = await V('GET', '/api/ll/ka');
  ok(st.connection.status === 'connected' && st.connection.devices[0].name === 'Chrome am Laptop' && !JSON.stringify(st).includes(p.token), 'Flatswipe shows the device, never the token');
  ok(!st.connection.can_send && !st.connection.can_sync, 'no capabilities reported → cannot send/sync');
  await fetch(B + '/api/ext/status', { headers: { Authorization: 'Bearer ' + p.token, 'X-Flatswipe-Caps': 'sync, send, root' } });
  st = await V('GET', '/api/ll/ka');
  ok(st.connection.can_send && st.connection.can_sync && st.connection.devices[0].caps.join() === 'sync,send', 'capabilities from the extension (unknown ones dropped)');

  // turn on the auto reply for the starter template "Erste Antwort"
  const tpl = (await V('GET', '/api/ll/templates')).templates[0];
  await V('PATCH', `/api/ll/templates/${tpl.id}`, { auto_first: true });

  // sync
  const conv = (id, name, msgs) => ({ conv_ref: id, name, ad: { ad_ref: '3579806205', title: 'Altbau 3 Zimmer', url: 'https://www.kleinanzeigen.de/s-anzeige/x/3579806205' }, messages: msgs });
  let r = await E('POST', '/api/ext/sync', { account: 'Vera K.', conversations: [
    conv('c-1', 'Kim Meyer', [{ ext_id: 'm1', direction: 'in', body: 'Hallo, ist die Wohnung noch frei? Tel 0151 23456789', sent_at: new Date(Date.now() - 3600e3).toISOString() }]),
    conv('c-2', 'Jonas', [{ ext_id: 'm2', direction: 'in', body: 'Guten Tag!', sent_at: new Date(Date.now() - 7200e3).toISOString().replace('T', ' ').slice(0, 19) }, { ext_id: 'bad', direction: 'in', body: '   ' }]),
    // alte Anfrage (beim ersten Verbinden) und bereits beantwortete: keine automatische Antwort
    conv('c-old', 'Alt', [{ ext_id: 'o1', direction: 'in', body: 'Noch frei?', sent_at: new Date(Date.now() - 3 * 86400e3).toISOString() }]),
    conv('c-done', 'Beantwortet', [{ ext_id: 'd1', direction: 'in', body: 'Noch frei?', sent_at: new Date(Date.now() - 3600e3).toISOString() },
                                   { ext_id: 'd2', direction: 'out', body: 'Ja, gern.', sent_at: new Date(Date.now() - 1800e3).toISOString() }]),
    conv('c-zone', 'Zeitzone', [{ ext_id: 'z1', direction: 'in', body: 'Hallo', sent_at: '2026-12-01T10:06:58.621+0100' }]),
    { name: 'ohne Referenz', messages: [{ ext_id: 'x', body: 'y' }] },
  ] });
  ok(r.success && r.messages === 6 && r.contacts === 5 && r.auto_replies === 2, 'sync: 5 new contacts, 6 messages, auto replies only for the 2 fresh unanswered ones: ' + JSON.stringify(r));
  r = await E('POST', '/api/ext/sync', { conversations: [conv('c-1', 'Kim Meyer', [{ ext_id: 'm1', direction: 'in', body: 'Hallo, ist die Wohnung noch frei? Tel 0151 23456789' }])] });
  ok(r.messages === 0 && r.contacts === 0, 'same messages again → nothing new');
  let o = await V('GET', '/api/ll/overview');
  const zone = o.contacts.find(c => c.name === 'Zeitzone');
  ok(zone && (await V('GET', `/api/ll/contacts/${zone.id}`)).messages[0].sent_at === '2026-12-01 09:06:58', 'time with zone offset stored as UTC');
  const kim = o.contacts.find(c => c.name === 'Kim Meyer');
  ok(kim && kim.channel === 'kleinanzeigen' && o.ads.some(a => a.ad_ref === '3579806205'), 'contact + ad created');
  st = await V('GET', '/api/ll/ka');
  ok(st.connection.last_sync && st.connection.account === 'Vera K.', 'last sync + account shown');

  // outbox: each message exactly once
  s = await E('GET', '/api/ext/status');
  ok(s.outbox === 2, 'status: 2 waiting');
  let out = await E('GET', '/api/ext/outbox');
  ok(out.items.length === 2 && out.items.every(i => i.conv_ref && /^Hallo /.test(i.body)), 'outbox hands out the auto replies');
  ok((await E('GET', '/api/ext/outbox')).items.length === 0, 'handed out once only (no double sending)');
  const [a1, a2] = out.items;
  ok((await E('POST', `/api/ext/outbox/${a1.id}`, { ok: true, ext_id: 'k-out-1' })).success, 'reported sent');
  ok((await E('POST', `/api/ext/outbox/${a2.id}`, { ok: false, error: 'Unterhaltung nicht gefunden' })).success, 'reported failed');
  ok((await E('POST', `/api/ext/outbox/${a1.id}`, { ok: true }))._status === 404, 'cannot report twice');
  let d = await V('GET', `/api/ll/contacts/${a1.conv_ref === 'c-1' ? kim.id : o.contacts.find(c => c.name === 'Jonas').id}`);
  ok(d.messages.some(m => m.status === 'sent'), 'thread shows "sent"');
  const failedId = a2.id;
  const failedContact = o.contacts.find(c => c.name === (a2.conv_ref === 'c-1' ? 'Kim Meyer' : 'Jonas'));
  d = await V('GET', `/api/ll/contacts/${failedContact.id}`);
  ok(d.messages.find(m => m.id === failedId).error === 'Unterhaltung nicht gefunden', 'failure reason shown');
  ok((await V('POST', `/api/ll/messages/${failedId}/retry`)).success && (await E('GET', '/api/ext/outbox')).items[0].id === failedId, 'retry → queued again');

  // reply from Flatswipe, later seen in the sync → no duplicate
  ok((await V('POST', `/api/ll/contacts/${kim.id}/send`, { body: '  Gern, wann passt es Ihnen?  ' })).success, 'reply queued from Flatswipe');
  out = await E('GET', '/api/ext/outbox');
  const mine = out.items.find(i => i.body === 'Gern, wann passt es Ihnen?');
  await E('POST', `/api/ext/outbox/${mine.id}`, { ok: true });
  await E('POST', '/api/ext/sync', { conversations: [conv('c-1', 'Kim Meyer', [{ ext_id: 'k-77', direction: 'out', body: 'Gern, wann passt es Ihnen?' }])] });
  d = await V('GET', `/api/ll/contacts/${kim.id}`);
  ok(d.messages.filter(m => m.body === 'Gern, wann passt es Ihnen?').length === 1, 'own message from the sync is matched, not duplicated');
  const manual = (await V('POST', '/api/ll/contacts', { name: 'Telefon' })).contact;
  ok((await V('POST', `/api/ll/contacts/${manual.id}/send`, { body: 'x' }))._status === 400, 'contacts without a Kleinanzeigen chat cannot be sent to');
  ok((await V('POST', `/api/ll/contacts/${kim.id}/send`, { body: ' ' }))._status === 400, 'empty reply → 400');

  // diagnose: structure only, cleaned again on the server
  r = await E('POST', '/api/ext/diagnose', { version: '0.1.0', pages: ['/m-nachrichten.html?conversationId=abcdef1234567890'],
    captures: [{ kind: 'fetch', method: 'get', url: 'https://gateway.example.de/messagebox/api/users/123456789/conversations?page=0&email=kim@example.org',
      status: 200, reqHeaders: ['Authorization', 'X-Thing'], res: { conversations: [{ id: 'Kim Meyer', 'kim@example.org': 'string', text: 'Hallo du' }], total: 3 },
      auth: { scheme: 'Bearer', shape: 'jwt', len: 812, token: 'eyJgeheim' }, credentials: 'include', resHeaders: ['Content-Type', 'Authorization'],
      values: { 'x-ecg-user-agent': 'messagebox-web-1.2', '?page': '0', '?size': 'kim@example.org', '?include': '1234567890', authorization: 'Bearer eyJgeheim', cookie: 'sid=geheim' } }],
    dom: ['conversation-list', 'kim@example.org'] });
  ok(r.success && r.captures === 1, 'diagnose received');
  st = await V('GET', '/api/ll/ka');
  const dump = JSON.stringify(st.connection.diagnose);
  ok(st.connection.diagnose.captures[0].url === 'https://gateway.example.de/messagebox/api/users/:id/conversations?page&email', 'URL without ids and query values: ' + st.connection.diagnose.captures[0].url);
  ok(!/Kim|kim@|Hallo|123456789|abcdef1234567890/.test(dump), 'no names, e-mails, texts or ids survive: ' + dump);
  ok(st.connection.diagnose.captures[0].reqHeaders.join() === 'authorization,x-thing', 'header names only');
  const c0 = st.connection.diagnose.captures[0];
  ok(JSON.stringify(c0.auth) === '{"scheme":"Bearer","shape":"jwt","len":800}', 'authorization: only scheme, shape and rough length ' + JSON.stringify(c0.auth));
  ok(JSON.stringify(c0.values) === '{"x-ecg-user-agent":"messagebox-web-1.2","?page":"0"}', 'values only for harmless keys, e-mails/long numbers/tokens dropped ' + JSON.stringify(c0.values));
  ok(c0.credentials === 'include' && c0.resHeaders.join() === 'content-type,authorization', 'credentials mode and response header names');
  ok(!/geheim|eyJ/.test(dump), 'no token or cookie value survives');

  // isolation
  ok((await X('GET', '/api/ll/ka')).connection.devices.length === 0 && !(await X('GET', '/api/ll/ka')).connection.diagnose, 'other landlord sees nothing');
  ok((await X('DELETE', `/api/ll/ka/devices/${st.connection.devices[0].id}`))._status === 404, 'other landlord cannot remove the device');
  ok((await X('POST', `/api/ll/messages/${failedId}/retry`))._status === 404, 'other landlord cannot touch messages');

  // landlord mode off → token stops working; remove device → token invalid
  await V('PUT', '/api/user/landlord', { enabled: false });
  ok((await E('GET', '/api/ext/status'))._status === 403, 'landlord mode off → extension blocked');
  await V('PUT', '/api/user/landlord', { enabled: true });
  ok((await V('DELETE', `/api/ll/ka/devices/${st.connection.devices[0].id}`)).connection.status === 'disconnected', 'device removed');
  ok((await E('GET', '/api/ext/status'))._status === 401, 'removed device → token invalid');
  if (fails) console.log(`${fails} FAILS`);
})().catch(e => { console.log('ERR', e && (e.stack || e)); process.exit(1); });
