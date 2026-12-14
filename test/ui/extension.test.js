// Die echte Flatswipe-Erweiterung in Chromium: koppeln über das Menü, Diagnose auf einer nachgebauten
// Kleinanzeigen-Nachrichtenseite (fetch, XHR, Anfrage an ein anderes Kleinanzeigen-Gateway) – nur Aufbau
// kommt bei Flatswipe an, die Seite funktioniert unverändert; trennen macht das Token ungültig.
const B = process.env.TEST_BASE;
const path = require('path'), os = require('os'), fs = require('fs');
const { chromium, launchOptions } = require('../helpers/browser');
const EXT = path.join(__dirname, '..', '..', 'extension');
(async () => {
  let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'flatswipe-ext-'));
  // Erweiterungen laufen nur im vollen Chromium (neuer Headless-Modus), nicht in der "headless shell"
  const ctx = await chromium.launchPersistentContext(profile, { ...launchOptions, ...(launchOptions.executablePath ? {} : { channel: 'chromium' }), headless: true,
    args: [...(launchOptions.args || []), `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`,
           '--host-resolver-rules=MAP *.kleinanzeigen.de ~NOTFOUND'] });     // nie das echte Kleinanzeigen
  const errs = [];
  try {
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 });
    const extId = new URL(sw.url()).host;
    ok(/^[a-p]{32}$/.test(extId), 'extension loaded (service worker running)');

    // Flatswipe: Vermieter anlegen, Kopplungsschlüssel holen
    const fsPage = await ctx.newPage();
    await fsPage.goto(B);
    const api = (m, p, body) => fsPage.evaluate(([m, p, body]) => fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json()), [m, p, body]);
    await api('POST', '/api/auth/register', { username: 'Vera', email: 'vera@x.de', password: 'secret123' });
    await api('PUT', '/api/user/landlord', { enabled: true });
    const { key } = await api('POST', '/api/ll/ka/pair-code');

    // Menü der Erweiterung: koppeln
    const popup = await ctx.newPage();
    popup.on('pageerror', e => errs.push('popup: ' + e.message));
    await popup.goto(`chrome-extension://${extId}/popup.html`);
    await popup.waitForSelector('#unpaired:not([hidden])');
    ok(/Chrome/.test(await popup.inputValue('#name')), 'device name suggested');
    await popup.fill('#key', 'quatsch'); await popup.click('#pair'); await popup.waitForTimeout(300);
    ok(/Kopplungsschlüssel/.test(await popup.textContent('#error')), 'invalid key → explained');
    await popup.fill('#key', key); await popup.fill('#name', 'Testbrowser'); await popup.click('#pair');
    await popup.waitForSelector('#paired:not([hidden])', { timeout: 8000 });
    ok((await popup.textContent('#user')) === 'Vera' && (await popup.textContent('#server')) === B.replace(/^https?:\/\//, ''), 'paired: shows server and user');
    let conn = (await api('GET', '/api/ll/ka')).connection;
    ok(conn.status === 'connected' && conn.devices[0].name === 'Testbrowser' && conn.devices[0].version === require('../../extension/manifest.json').version, 'Flatswipe lists the device with version');
    await popup.waitForFunction(() => /Zuletzt gemeldet/.test(document.getElementById('state').textContent), null, { timeout: 8000 });
    ok(true, 'extension checked in with Flatswipe');
    const stored = await sw.evaluate(() => chrome.storage.local.get(null));
    ok(/^fsx_/.test(stored.token) && !('password' in stored), 'token stored locally in the extension, no password');

    // nachgebautes Kleinanzeigen (nur im Test, über Playwright beantwortet)
    const PERSON = 'Kim Meyer', TEXT = 'Hallo, ist die Wohnung noch frei?';
    await ctx.route('https://*.kleinanzeigen.de/**', async route => {
      const req = route.request(), url = new URL(req.url());
      const cors = { 'Access-Control-Allow-Origin': 'https://www.kleinanzeigen.de', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Credentials': 'true' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      if (url.pathname === '/m-nachrichten.html') return route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><html><body>
        <div class="conversation-list" data-testid="conversation-list"><a class="conversation-item" href="?conversationId=abcdef1234567890">${PERSON}</a></div>
        <textarea class="message-composer"></textarea><p id="out"></p>
        <script>
          fetch(new URL('/messagebox/api/users/987654321/unread?u=kim@example.org', 'https://gateway.kleinanzeigen.de'));
          navigator.sendBeacon('/api/track/123456789', 'x');
          fetch('https://gateway.kleinanzeigen.de/messagebox/api/users/987654321/conversations?page=0&size=10', { headers: { Authorization: 'Bearer eyJhbGciOi.eyJzdWIiOiJnZWhlaW0.c2lnbmF0dXJl', 'X-ECG-User-Agent': 'messagebox-web-1', Accept: 'application/json' } })
            .then(r => r.json()).then(d => { document.getElementById('out').textContent = d.conversations[0].buyerName; document.body.dataset.list = '1'; });
          const x = new XMLHttpRequest();
          x.open('POST', '/api/conversations/abcdef1234567890/messages'); x.setRequestHeader('Content-Type', 'application/json');
          x.onload = () => { document.body.dataset.sent = '1'; };
          x.send(JSON.stringify({ message: 'Gern, Termin am Dienstag?', 'kim@example.org': true }));
        </script></body></html>` });
      if (url.host === 'gateway.kleinanzeigen.de') return route.fulfill({ status: 200, contentType: 'application/json', headers: cors,
        body: JSON.stringify({ conversations: [{ id: 'abcdef1234567890', buyerName: PERSON, email: 'kim@example.org', adId: 3579806205, lastMessage: TEXT, unread: true }], totalCount: 1 }) });
      if (url.pathname.startsWith('/api/track/')) return route.fulfill({ status: 204, body: '' });
      if (url.pathname.endsWith('/messages')) return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'm-998877665544', text: 'Gern, Termin am Dienstag?' }) });
      return route.fulfill({ status: 404, body: '' });
    });

    // ohne "Aufzeichnen" wird nichts gesammelt
    const ka = await ctx.newPage();
    await ka.goto('https://www.kleinanzeigen.de/m-nachrichten.html?conversationId=abcdef1234567890');
    await ka.waitForFunction(() => document.body.dataset.list && document.body.dataset.sent, null, { timeout: 8000 });
    ok((await ka.textContent('#out')) === PERSON, 'Kleinanzeigen page works normally with the extension');
    await ka.waitForTimeout(500);
    ok(!((await sw.evaluate(() => chrome.storage.local.get('captures'))).captures || []).length, 'not recording → nothing captured');
    ok(await ka.evaluate(() => ['fetch', 'WebSocket', 'Worker'].every(n => /\[native code\]/.test(Function.prototype.toString.call(window[n])))
                               && /\[native code\]/.test(Function.prototype.toString.call(XMLHttpRequest.prototype.open)) && !('__flatswipeCapture' in window)),
       'not recording → the Kleinanzeigen page is left completely unchanged');

    // aufzeichnen
    ok(await popup.isHidden('#perm'), 'access to kleinanzeigen.de granted → no permission prompt in the menu');
    await popup.click('summary');                                // Diagnose ist eingeklappt
    await popup.check('#recording');
    await sw.evaluate(() => new Promise(res => { const t = setInterval(() => chrome.storage.local.get('captures').then(s => { if ((s.captures || []).some(c => c.kind === 'res')) { clearInterval(t); res(); } }), 100); setTimeout(res, 6000); }));
    ok((await sw.evaluate(() => chrome.storage.local.get('captures'))).captures.some(c => c.kind === 'res'), 'switched on after the page loaded → load list of the open page is reported');
    ok(await ka.evaluate(() => /\[native code\]/.test(Function.prototype.toString.call(window.fetch))), 'switching on does not touch an already open page');
    await popup.click('#clear'); await popup.waitForTimeout(200);
    await ka.reload();
    await ka.waitForFunction(() => document.body.dataset.list && document.body.dataset.sent, null, { timeout: 8000 });
    await popup.waitForFunction(() => /Aufgezeichnet: [1-9]/.test(document.getElementById('captured').textContent), null, { timeout: 8000 });
    await popup.waitForFunction(() => /Seitenskript aktiv auf 1 Seite/.test(document.getElementById('seen').textContent), null, { timeout: 8000 });
    ok(true, 'after reload the page script runs (only while recording)');
    ok(true, 'recording: popup counts the captured requests');
    await ka.waitForTimeout(3000);                               // Seitenelemente (nach 2,5 s)
    await popup.click('#send');
    await popup.waitForFunction(() => /an Flatswipe gesendet \([1-9]\d* Anfragen\)/.test(document.getElementById('captured').textContent), null, { timeout: 8000 });
    ok(!(await popup.isChecked('#recording')), 'sent → recording switched off');
    await ka.waitForTimeout(300); await ka.reload(); await ka.waitForFunction(() => document.body.dataset.list, null, { timeout: 8000 });
    ok(await ka.evaluate(() => /\[native code\]/.test(Function.prototype.toString.call(window.fetch)) && !('__flatswipeCapture' in window)), 'recording off again → page script no longer injected');

    const dg = (await api('GET', '/api/ll/ka')).connection.diagnose;
    const list = dg.captures.find(c => /gateway\.kleinanzeigen\.de\/messagebox\/api\/users\/:id\/conversations\?page&size$/.test(c.url));
    ok(list && list.reqHeaders.includes('authorization') && list.res.conversations._list === 1 && list.res.conversations._item.buyerName === 'string',
       'conversation list: URL without ids, header names, field names and types');
    ok(list.auth && list.auth.scheme === 'Bearer' && list.auth.shape === 'jwt' && list.values['x-ecg-user-agent'] === 'messagebox-web-1' && list.values['?page'] === '0' && list.values['?size'] === '10',
       'conversation list: auth scheme/shape (no value), client id and paging values ' + JSON.stringify([list.auth, list.values]));
    ok(list.resHeaders.includes('content-type'), 'response header names of Kleinanzeigen requests');
    const send = dg.captures.find(c => c.kind === 'xhr' && c.method === 'POST');
    ok(send && send.url === 'https://www.kleinanzeigen.de/api/conversations/:id/messages' && send.reqType === 'json' && send.req.message === 'string' && send.status === 201,
       'sending a message: shape of the request body');
    ok(dg.dom.includes('conversation-list') && dg.dom.includes('message-composer'), 'page element names included');
    ok(dg.pages.includes('/m-nachrichten.html?conversationId'), 'page with an open conversation: parameter names only ' + JSON.stringify(dg.pages));
    ok(dg.captures.some(c => c.kind === 'fetch' && c.url === 'https://gateway.kleinanzeigen.de/messagebox/api/users/:id/unread?u'), 'fetch with a URL object is captured too');
    ok(dg.captures.some(c => c.kind === 'res' && c.method === 'BEACON' && c.url === 'https://www.kleinanzeigen.de/api/track/:id'), 'requests that bypass fetch/XHR come from the browser load list');
    ok(!dg.captures.some(c => c.kind === 'res' && /conversations/.test(c.url)), 'no duplicate load-list entry for already captured requests');
    ok(dg.stats && dg.stats.aktiv >= 1 && dg.stats.fetch >= 2 && dg.stats.xhr >= 1 && dg.stats.adresse_als_objekt >= 1, 'counters show the page script ran: ' + JSON.stringify(dg.stats));
    ok(dg.captures.findIndex(c => !/kleinanzeigen\.de/.test(c.url)) === -1 || dg.captures.findIndex(c => !/kleinanzeigen\.de/.test(c.url)) > dg.captures.findIndex(c => /kleinanzeigen\.de/.test(c.url)), 'Kleinanzeigen requests listed first');
    const dump = JSON.stringify(dg);
    ok(!/Kim|kim@|Hallo|Dienstag|geheim|eyJ|987654321|3579806205|abcdef1234567890|998877665544/.test(dump), 'nothing personal or secret in the diagnose');

    // trennen
    popup.once('dialog', d => d.accept());
    await popup.click('#unpair');
    await popup.waitForSelector('#unpaired:not([hidden])', { timeout: 8000 });
    conn = (await api('GET', '/api/ll/ka')).connection;
    ok(conn.status === 'disconnected' && conn.devices.length === 0, 'unpair in the extension removes the device in Flatswipe');
  } finally {
    await ctx.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  ok(!errs.length, 'no errors in the extension menu ' + JSON.stringify(errs));
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
