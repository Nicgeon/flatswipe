// Kleinanzeigen verbinden über die Oberfläche (gegen helpers/fake-ka.js): Formular → Live-Bild →
// Klick ins Bild löst die Robot-Prüfung → verbunden; Diagnose zeigt nur den Aufbau.
const B = process.env.TEST_BASE;
const SC = process.argv[2]; const { chromium, launchOptions } = require('../helpers/browser');
const { watchCsp, cspViolations } = require('../helpers/csp');
(async () => {
  const b = await chromium.launch(launchOptions);
  const errs = []; let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
  const L = 'd';
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); await watchCsp(ctx);
  const page = await ctx.newPage(); page.on('pageerror', e => errs.push(e.message));
  const api = (m, p, body) => page.evaluate(([m, p, body]) => fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json()), [m, p, body]);
  await page.goto(B);
  await api('POST', '/api/auth/register', { username: 'Vera', email: 'vera@x.de', password: 'secret123' });
  await api('PUT', '/api/user/landlord', { enabled: true });
  await page.goto(B + '/#/vermieten'); await page.reload(); await page.waitForTimeout(900);
  ok(/nicht verbunden/.test(await page.innerText('#ka-banner')), `${L}: banner says "nicht verbunden"`);
  await page.click('#ka-banner [data-ka="connect"]'); await page.waitForTimeout(200);
  await page.fill('#ka-email', 'test@x.de'); await page.fill('#ka-password', 'richtig');
  await page.click('#ka-start');
  await page.waitForFunction(() => { const i = document.getElementById('ka-screen'); return i.src.startsWith('blob:') && i.naturalWidth > 0; }, null, { timeout: 15000 });
  ok(await page.isVisible('#ka-step-live') && !(await page.isVisible('#ka-step-form')), `${L}: live view shows the Kleinanzeigen page`);
  ok((await page.inputValue('#ka-password')) === '', `${L}: password field is cleared right away`);
  await page.waitForTimeout(3000);                                   // Flatswipe fills e-mail + password
  await page.screenshot({ path: `${SC}/ka-live.png` });
  // the robot button sits at 100..400 × 200..280 in page coordinates (viewport 1000×760)
  const box = await page.locator('#ka-screen').boundingBox();
  await page.mouse.click(box.x + 250 / 1000 * box.width, box.y + 240 / 760 * box.height);
  await page.waitForFunction(() => /verbunden/.test(document.getElementById('ka-banner').innerText) && !/nicht verbunden/.test(document.getElementById('ka-banner').innerText), null, { timeout: 15000 }).catch(() => {});
  ok(/Kleinanzeigen verbunden als\s+test@x\.de/.test(await page.innerText('#ka-banner')) && !(await page.isVisible('#ka-sheet')), `${L}: click in the picture → connected, sheet closed`);
  // diagnose
  await page.click('#ka-banner [data-ka="diag"]'); await page.waitForTimeout(200);
  await page.click('#ka-diag-run');
  await page.waitForFunction(() => document.getElementById('ka-diag-out').value.length > 20, null, { timeout: 60000 });
  const out = await page.inputValue('#ka-diag-out');
  ok(/"conversations"/.test(out) && /"_list"/.test(out) && !/Kim|Hallo|3579806205/.test(out), `${L}: diagnose output: structure only`);
  await page.keyboard.press('Escape'); await page.waitForTimeout(200);
  // cancelling a login via back closes the browser on the server
  await page.click('#ka-banner [data-ka="off"]').catch(() => {});
  page.once('dialog', d => d.accept());
  await page.click('#ka-banner [data-ka="off"]').catch(() => {});
  await page.waitForTimeout(500);
  await page.click('#ka-banner [data-ka="connect"]'); await page.waitForTimeout(200);
  await page.fill('#ka-email', 'test@x.de'); await page.fill('#ka-password', 'richtig'); await page.click('#ka-start');
  await page.waitForTimeout(1500);
  await page.goBack(); await page.waitForTimeout(2500);
  const st = await api('GET', '/api/ll/ka');
  ok(!(await page.isVisible('#ka-sheet')) && st.login.status === 'none' && st.connection.status === 'disconnected', `${L}: back closes the sheet and cancels the login (${JSON.stringify([st.login.status, st.connection.status])})`);
  { const v = await cspViolations(page); ok(!v.length, 'no CSP violations ' + JSON.stringify(v)); }
  await b.close();
  ok(!errs.length, 'no page errors ' + JSON.stringify(errs));
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
