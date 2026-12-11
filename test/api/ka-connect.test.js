// Kleinanzeigen verbinden (gegen das nachgebaute Kleinanzeigen aus helpers/fake-ka.js): Flatswipe trägt
// E-Mail und Passwort selbst ein, die Robot-Prüfung klickt "der Mensch" per Bildschirm-Weitergabe,
// danach ist die Sitzung verschlüsselt gespeichert; die Diagnose liefert nur den Aufbau, keine Inhalte.
const B = process.env.TEST_BASE;
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
const client = () => { let cookie = ''; return async (method, p, body, raw) => {
  const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  if (raw) return r;
  const j = await r.json().catch(() => ({})); j._status = r.status; return j; }; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(300); } return null; };
(async () => {
  const V = client(), X = client();
  await V('POST', '/api/auth/register', { username: 'Vera', email: 'vera@x.de', password: 'secret123' });
  await X('POST', '/api/auth/register', { username: 'Xaver', email: 'xaver@x.de', password: 'secret123' });
  ok((await V('POST', '/api/ll/ka/login', { email: 'test@x.de', password: 'p' }))._status === 403, 'needs landlord mode');
  await V('PUT', '/api/user/landlord', { enabled: true });
  await X('PUT', '/api/user/landlord', { enabled: true });
  let st = await V('GET', '/api/ll/ka');
  ok(st.connection.status === 'disconnected' && st.browser === true, 'not connected yet, a browser is available');
  ok((await V('POST', '/api/ll/ka/login', { email: 'keine-mail', password: 'x' }))._status === 400, 'invalid e-mail → 400');

  let r = await V('POST', '/api/ll/ka/login', { email: 'test@x.de', password: 'richtig', remember: true });
  ok(r.success && r.login.status === 'running', 'login started');
  // Flatswipe fills e-mail and password itself and stops at the robot check
  const atChallenge = await until(async () => {
    const img = await V('GET', '/api/ll/ka/screen', null, true);
    return img.status === 200 && (img.headers.get('content-type') || '').includes('image/jpeg') && (await V('GET', '/api/ll/ka')).login.status === 'running' ? img : null;
  });
  ok(!!atChallenge, 'screen is streamed as JPEG while the login runs');
  await sleep(2500);   // e-mail + password steps
  ok((await X('GET', '/api/ll/ka/screen', null, true)).status === 204, 'someone else gets no picture of this login');
  ok((await X('POST', '/api/ll/ka/input', { type: 'click', x: 250, y: 240 }))._status === 400, 'someone else cannot click into it');
  ok((await V('GET', '/api/ll/ka')).connection.status === 'login', 'still waiting for the human step');
  ok((await V('POST', '/api/ll/ka/input', { type: 'key', key: 'F12' }))._status === 400, 'only harmless keys are forwarded');
  r = await V('POST', '/api/ll/ka/input', { type: 'click', x: 250, y: 240 });           // "Ich bin kein Roboter"
  ok(r.success, 'click forwarded');
  const done = await until(async () => (await V('GET', '/api/ll/ka')).connection.status === 'connected');
  ok(done, 'after the human click → connected');
  st = await V('GET', '/api/ll/ka');
  ok(st.connection.has_session && st.connection.remembers_password && st.connection.account === 'test@x.de' && st.login.status === 'none',
     'session + password stored, browser closed');
  ok(!JSON.stringify(st).includes('richtig') && !JSON.stringify(st).includes('kasession'), 'no password or cookie in the API answer');
  const hits = await (await fetch(process.env.TEST_KA + '/__hits')).json();
  ok((hits['/m-nachrichten.html'] || 0) <= 3, 'login check does not flood Kleinanzeigen: ' + (hits['/m-nachrichten.html'] || 0) + ' requests to the messages page'); 

  // diagnose: structure only
  r = await V('POST', '/api/ll/ka/diagnose');
  ok(r.success && r.diagnose.loggedOut === false, 'diagnose ran with the stored session');
  const list = r.diagnose.responses.find(x => /\/api\/conversations\?page$/.test(x.url));
  ok(list && list.shape.conversations._list === 1 && list.shape.conversations._item.buyer.name === 'string', 'conversation list: shape with field names and types');
  ok(r.diagnose.responses.some(x => x.url.endsWith('/api/conversations/:id')), 'opened one conversation, its URL without the id: ' + JSON.stringify(r.diagnose.responses.map(x => x.url)));
  const dump = JSON.stringify(r.diagnose);
  ok(!/Kim|Hallo|kim@example|3579806205|WG-Zimmer/.test(dump), 'no names, texts, e-mails or ad numbers in the diagnose');
  ok(r.diagnose.domHints.includes('conversation-list'), 'page hints (class names) included');
  ok((await X('POST', '/api/ll/ka/diagnose'))._status === 400, 'someone else has no session');

  // disconnect
  ok((await V('DELETE', '/api/ll/ka')).connection.status === 'disconnected', 'disconnect');
  ok((await V('POST', '/api/ll/ka/diagnose'))._status === 400, 'after disconnecting there is no session any more');
  // Sperrseite: Anmeldung bricht sofort ab, Meldung kommt an, danach keine neuen Versuche
  await V('POST', '/api/ll/ka/login', { email: 'test@x.de', password: 'gesperrt', remember: false });
  await until(async () => (await V('GET', '/api/ll/ka')).login.status !== 'running');
  st = await V('GET', '/api/ll/ka');
  ok(st.login.status === 'none' && st.connection.status === 'error' && /vorübergehend gesperrt/.test(st.connection.last_error), 'block page → login stopped, message stored');
  r = await V('POST', '/api/ll/ka/login', { email: 'test@x.de', password: 'richtig' });
  ok(r._status === 500 && /frühestens in 2 Std\./.test(r.error), 'new attempts refused for a while: ' + r.error);
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
