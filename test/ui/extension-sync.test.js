// Abholen und Senden mit der echten Erweiterung gegen ein nachgebautes Kleinanzeigen (gleiche Aufrufe wie die
// Nachrichtenseite laut Diagnose). Prüft: nur Immobilien-Unterhaltungen als Anbieter, automatische Erstantwort nur
// für frische unbeantwortete Anfragen, jede Antwort genau einmal, eigene Nachricht ohne Doppel, Sperre → Pause,
// abgemeldet → Hinweis, nie die Anmeldeseite, das Kleinanzeigen-Token erreicht Flatswipe nie.
const B = process.env.TEST_BASE;
const path = require('path'), os = require('os'), fs = require('fs');
const { chromium, launchOptions } = require('../helpers/browser');
const EXT = path.join(__dirname, '..', '..', 'extension');

const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI3Nzc4ODg5OTkifQ.c2lnbmF0dXJlLWdlaGVpbQ';
const UID = '777888999';
const ago = min => new Date(Date.now() - min * 60000).toISOString().replace('Z', '+0000');

function fakeKa() {
  let n = 100;
  const msg = (dir, text, min) => ({ messageId: 'msg-' + (n++), boundness: dir, textShort: text.slice(0, 20), receivedDate: ago(min), type: 'MESSAGE',
    attachments: [], unichatMessage: { authorId: 'x', payload: { type: 'TEXT', content: { text } } } });
  const convs = {
    'k7m:4npqrs:8tuv9wx1': { role: 'Seller', cat: '195', buyerName: 'Kim Meyer', adId: '3001234567', adTitle: 'Altbau 3 Zimmer', messages: [msg('INBOUND', 'Hallo, ist die Wohnung noch frei?', 10)] },
    'd3e:5fghij:6klm7no2': { role: 'Seller', cat: '195', buyerName: 'Jonas Alt', adId: '3001234567', adTitle: 'Altbau 3 Zimmer',
      messages: [msg('INBOUND', 'Ist die Wohnung noch frei?', 3 * 24 * 60), msg('OUTBOUND', 'Ja, gern Besichtigung am Montag.', 3 * 24 * 60 - 30)] },
    'ab1:2cd3ef:3gh4ij5k': { role: 'Buyer', cat: '195', buyerName: 'Ich selbst', adId: '3009999999', adTitle: 'Fremde Wohnung', messages: [msg('OUTBOUND', 'Ist das noch da?', 5)] },
    'zz9:8yy7xx:6ww5vv4u': { role: 'Seller', cat: '161', buyerName: 'Sofa-Käufer', adId: '3008888888', adTitle: 'Sofa', messages: [msg('INBOUND', 'Sofa noch da?', 5)] },
  };
  const ka = { convs, msg, requests: [], sent: [], mode: 'ok', deny: null, phone: false };   // deny: '403' | 'cors' | '401out' (Senden wird abgelehnt)
  const last = c => c.messages[c.messages.length - 1];
  ka.handle = async route => {
    const req = route.request(), url = new URL(req.url());
    ka.requests.push(req.method() + ' ' + url.host + url.pathname);
    const json = (status, body, headers = {}) => route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });
    if (ka.mode === 'blocked') return route.fulfill({ status: 429, contentType: 'text/html', body: '<html>IP-Bereich vorübergehend gesperrt</html>' });
    if (url.host === 'www.kleinanzeigen.de') {
      if (ka.mode === 'loggedout') return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><form id="login"></form></html>' });
      if (url.pathname === '/messagebox-api/view' && ka.deny === '401out') return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><form id="login"></form></html>' });
      if (url.pathname === '/messagebox-api/view') return json(200, { user: { id: Number(UID), contactName: 'Vera K.', email: 'vera@example.org' }, csrfToken: { token: 't', headerName: 'X-CSRF-TOKEN' } });
      if (url.pathname === '/m-access-token.json') return json(200, { expiration: Math.floor(Date.now() / 1000) + 3600 }, { authorization: 'Bearer ' + TOKEN });
      return route.fulfill({ status: 404, body: '' });
    }
    // Gateway: nur mit Token und Client-Kennung
    if (ka.mode === 'loggedout') return json(401, { error: 'unauthorized' });
    const h = req.headers();
    if (h.authorization !== 'Bearer ' + TOKEN || h['x-ecg-user-agent'] !== 'messagebox-1') return json(401, { error: 'unauthorized' });
    const base = `/messagebox/api/users/${UID}/conversations`;
    if (url.pathname === '/user-trust/users/current/verifications/phone/required') return json(200, { required: ka.phone });
    if (req.method() === 'POST' && ka.deny === 'cors') return route.fulfill({ status: 403, contentType: 'text/plain', headers: { 'x-gateway-request-id': 'r-1', server: 'envoy' }, body: 'Invalid CORS request' });
    if (req.method() === 'POST' && ka.deny) return ka.deny === '403' ? json(403, { message: 'Forbidden by policy' }) : json(401, { error: 'unauthorized' });
    if (req.method() === 'GET' && url.pathname === base) {
      ok_paging = url.searchParams.get('page') === '0';
      return json(200, { conversations: Object.entries(convs).map(([id, c]) => ({ id, role: c.role, adL1CategoryId: c.cat, buyerName: c.buyerName, adId: c.adId, adTitle: c.adTitle,
        receivedDate: last(c).receivedDate, boundness: last(c).boundness, textShortTrimmed: last(c).textShort, unread: true })) });
    }
    const m = url.pathname.startsWith(base + '/') && decodeURIComponent(url.pathname.slice(base.length + 1));
    if (m && convs[m]) {
      const c = convs[m];
      if (req.method() === 'GET') return json(200, { id: m, role: c.role, buyerName: c.buyerName, adId: c.adId, adTitle: c.adTitle, messages: c.messages });
      if (req.method() === 'POST') {
        const body = JSON.parse(req.postData() || '{}');
        if (url.searchParams.get('warnPhoneNumber') !== 'true') return json(400, { error: 'missing flags' });
        ka.sent.push({ conv: m, text: body.message });
        c.messages.push(msg('OUTBOUND', body.message, 0));
        return route.fulfill({ status: 204, body: '' });
      }
    }
    return json(404, {});
  };
  return ka;
}
let ok_paging = false;

(async () => {
  let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'flatswipe-ext-sync-'));
  const ctx = await chromium.launchPersistentContext(profile, { ...launchOptions, ...(launchOptions.executablePath ? {} : { channel: 'chromium' }), headless: true,
    args: [...(launchOptions.args || []), `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
           '--host-resolver-rules=MAP *.kleinanzeigen.de ~NOTFOUND'] });     // nie das echte Kleinanzeigen
  const ka = fakeKa();
  await ctx.route('https://*.kleinanzeigen.de/**', ka.handle);
  const toFlatswipe = [];
  await ctx.route(`${B}/api/ext/**`, r => { toFlatswipe.push((r.request().headers().authorization || '') + ' ' + (r.request().postData() || '')); r.continue(); });
  const errs = [];
  try {
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 });
    const extId = new URL(sw.url()).host;

    const fsPage = await ctx.newPage();
    await fsPage.goto(B);
    const api = (m, p, body) => fsPage.evaluate(([m, p, body]) => fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json()), [m, p, body]);
    await api('POST', '/api/auth/register', { username: 'Vera', email: 'vera@x.de', password: 'secret123' });
    await api('PUT', '/api/user/landlord', { enabled: true });
    const tpl = (await api('GET', '/api/ll/templates')).templates[0];
    await api('PATCH', `/api/ll/templates/${tpl.id}`, { auto_first: true });
    const { key } = await api('POST', '/api/ll/ka/pair-code');

    const popup = await ctx.newPage();
    popup.on('pageerror', e => errs.push('popup: ' + e.message));
    await popup.goto(`chrome-extension://${extId}/popup.html`);
    await popup.fill('#key', key); await popup.fill('#name', 'Testbrowser'); await popup.click('#pair');
    await popup.waitForSelector('#paired:not([hidden])', { timeout: 8000 });

    // erster Lauf direkt nach dem Koppeln: abholen + automatische Erstantwort senden
    await popup.waitForFunction(() => /Abgeglichen .* als Vera K\./.test(document.getElementById('ka-state').textContent), null, { timeout: 20000 });
    ok(true, 'first run right after pairing; menu shows the Kleinanzeigen account');
    const conn = (await api('GET', '/api/ll/ka')).connection;
    ok(conn.can_sync && conn.can_send && conn.account === 'Vera K.' && conn.last_sync, 'Flatswipe: extension can fetch and send, last sync + account shown');
    let o = await api('GET', '/api/ll/overview');
    const names = o.contacts.map(c => c.name).sort();
    ok(JSON.stringify(names) === '["Jonas Alt","Kim Meyer"]', 'only rental ads where I am the seller are imported ' + JSON.stringify(names));
    ok(o.ads.some(a => a.ad_ref === '3001234567' && a.title === 'Altbau 3 Zimmer'), 'ad created from the conversation');
    const kim = o.contacts.find(c => c.name === 'Kim Meyer'), jonas = o.contacts.find(c => c.name === 'Jonas Alt');
    ok(ka.sent.length === 1 && ka.sent[0].conv === 'k7m:4npqrs:8tuv9wx1' && /Kim/.test(ka.sent[0].text), 'auto first reply sent to the fresh, unanswered inquiry only');
    let d = await api('GET', `/api/ll/contacts/${kim.id}`);
    ok(d.messages.length === 2 && d.messages[0].direction === 'in' && d.messages[1].status === 'sent', 'Kim: inquiry + auto reply marked "sent"');
    d = await api('GET', `/api/ll/contacts/${jonas.id}`);
    ok(d.messages.length === 2 && d.messages.map(m => m.direction).join() === 'in,out', 'old, already answered conversation: history imported, no auto reply');
    ok(ok_paging && ka.requests.filter(r => /^POST/.test(r)).length === 1, 'list fetched from page 0; exactly one POST (the reply)');
    ok(!ka.requests.some(r => /einloggen|login|anmelden/i.test(r)), 'never touches a login page');

    // nächster Lauf: eigene gesendete Nachricht kommt zurück → kein Doppel; nichts erneut gesendet
    await sw.evaluate(() => tick());
    d = await api('GET', `/api/ll/contacts/${kim.id}`);
    ok(d.messages.filter(m => m.direction === 'out').length === 1, 'own sent message coming back from Kleinanzeigen is matched, not duplicated');
    ok(ka.sent.length === 1, 'nothing sent twice');

    // Antwort aus Flatswipe
    await api('POST', `/api/ll/contacts/${kim.id}/send`, { body: 'Gern, Termin am Dienstag um 18 Uhr?' });
    await popup.click('#sync-now');
    await popup.waitForFunction(() => /1 gesendet/.test(document.getElementById('ka-state').textContent), null, { timeout: 15000 });
    ok(ka.sent.length === 2 && ka.sent[1].text === 'Gern, Termin am Dienstag um 18 Uhr?', '"Jetzt abgleichen": reply from Flatswipe sent to the right conversation');
    await popup.click('#sync-now'); await popup.waitForTimeout(300);
    ok(/Minute warten/.test(await popup.textContent('#error')), 'manual sync at most once per minute');

    // neue Anfrage kommt dazu
    ka.convs['k2:3lm4no:5pq6rs7t'] = { role: 'Seller', cat: '195', buyerName: 'Lea Neu', adId: '3001234567', adTitle: 'Altbau 3 Zimmer', messages: [ka.msg('INBOUND', 'Guten Tag, noch frei?', 1)] };
    await sw.evaluate(() => tick());
    o = await api('GET', '/api/ll/overview');
    ok(o.contacts.some(c => c.name === 'Lea Neu') && ka.sent.length === 3 && /Lea/.test(ka.sent[2].text), 'new inquiry: imported and answered automatically within one run');

    // Senden abgelehnt: nicht blind "abgemeldet" melden, sondern prüfen und den Grund nennen; der Rest wartet nicht im Dauerlauf
    const posts = () => ka.requests.filter(r => /^POST/.test(r)).length;
    const msgOf = async id => (await api('GET', `/api/ll/contacts/${id}`)).messages.filter(m => m.direction === 'out').pop();
    ka.deny = '403';
    await api('POST', `/api/ll/contacts/${kim.id}/send`, { body: 'Zweite Antwort' });
    await api('POST', `/api/ll/contacts/${jonas.id}/send`, { body: 'Dritte Antwort' });
    const p0 = posts();
    await sw.evaluate(() => tick());
    let km = await msgOf(kim.id), jm = await msgOf(jonas.id);
    ok(km.status === 'failed' && /lehnt das Senden ab/.test(km.error) && /HTTP 403/.test(km.error) && /Forbidden by policy/.test(km.error) && !/nicht angemeldet/.test(km.error),
       'denied while logged in (403): says so, with status and reason, not "not logged in": ' + km.error);
    ok(jm.status === 'failed' && jm.error === km.error && posts() === p0 + 1, 'the rest of the queue is not tried (one POST only), but reported');
    ok(!/Forbidden/.test(JSON.stringify(await sw.evaluate(() => chrome.storage.local.get('kaSeen')))), 'no response text stored in the sync marks');
    // Ablehnung ohne JSON: Klartext, Kopfzeilen-Namen und ob eine CORS-Antwort dabei war helfen bei der Ursachensuche
    ka.deny = 'cors';
    await api('POST', `/api/ll/messages/${km.id}/retry`); await sw.evaluate(() => tick());
    km = await msgOf(kim.id);
    ok(km.status === 'failed' && /HTTP 403/.test(km.error) && /Invalid CORS request/.test(km.error) && /CORS-Antwort/.test(km.error) && /x-gateway-request-id/.test(km.error) && /Server: envoy/.test(km.error) && !/r-1/.test(km.error),
       'plain-text 403: text, CORS flag (Playwright always adds the CORS header, so "mit"), header names and server name – but no header values: ' + km.error);
    ka.deny = '403';
    ka.phone = true;
    await api('POST', `/api/ll/messages/${km.id}/retry`); await sw.evaluate(() => tick());
    km = await msgOf(kim.id);
    ok(km.status === 'failed' && /Telefonnummer/.test(km.error), 'phone confirmation required → tells exactly that: ' + km.error);
    ka.phone = false; ka.deny = '401out';
    await api('POST', `/api/ll/messages/${km.id}/retry`); await sw.evaluate(() => tick());
    km = await msgOf(kim.id);
    ok(km.status === 'failed' && /nicht angemeldet/.test(km.error), 'rejected AND the login check fails → "not logged in": ' + km.error);
    ka.deny = null;
    await api('POST', `/api/ll/messages/${km.id}/retry`); await api('POST', `/api/ll/messages/${jm.id}/retry`); await sw.evaluate(() => tick());
    km = await msgOf(kim.id); jm = await msgOf(jonas.id);
    ok(km.status === 'sent' && jm.status === 'sent' && ka.sent.some(x => x.text === 'Zweite Antwort') && ka.sent.some(x => x.text === 'Dritte Antwort'), 'after the problem is gone, "retry" sends both');

    // Sperre: sofort aufhören, 2 Stunden Pause, keine weiteren Anfragen
    ka.mode = 'blocked';
    await sw.evaluate(() => tick());
    const before = ka.requests.length;
    await sw.evaluate(() => tick());
    const st = await sw.evaluate(() => chrome.storage.local.get(['kaState', 'kaPausedUntil']));
    ok(st.kaState && !st.kaState.ok && /gesperrt/.test(st.kaState.error) && st.kaPausedUntil > Date.now() + 60 * 60000, 'blocked by Kleinanzeigen → paused for 2 hours');
    ok(ka.requests.length === before, 'while paused: no requests to Kleinanzeigen at all');
    ok(/gesperrt/.test((await api('GET', '/api/ll/ka')).connection.last_error), 'Flatswipe shows the reason');

    // abgemeldet: Hinweis statt Anmeldeversuch
    ka.mode = 'loggedout';
    await popup.uncheck('#sync'); await popup.check('#sync');          // Schalter aus/an hebt die Pause auf
    await popup.waitForFunction(() => /nicht angemeldet/.test(document.getElementById('ka-state').textContent), null, { timeout: 15000 });
    ok(true, 'logged out at Kleinanzeigen → "please log in" (switch off/on lifts the pause)');
    ok(!ka.requests.some(r => /einloggen|login|anmelden/i.test(r)), 'still never touches a login page');

    // Pausieren
    ka.mode = 'ok';
    await popup.uncheck('#sync'); await popup.waitForTimeout(200);
    const n0 = ka.requests.length;
    await sw.evaluate(() => tick());
    ok(ka.requests.length === n0 && /Pausiert/.test(await popup.textContent('#ka-state')), 'switched off → no requests to Kleinanzeigen');

    ok(!toFlatswipe.some(b => b.includes(TOKEN) || b.includes('eyJhbGciOiJIUzI1NiJ9')), 'the Kleinanzeigen token never reaches Flatswipe');
  } finally {
    await ctx.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  ok(!errs.length, 'no errors in the extension menu ' + JSON.stringify(errs));
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
