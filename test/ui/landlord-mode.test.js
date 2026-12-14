// Vermieter-Modus: bei der Registrierung wählbar, im Profil an/aus, Umschalter Suchen | Vermieten mit eigenen Tabs.
const B = process.env.TEST_BASE;
const SC = process.argv[2]; const { chromium, launchOptions } = require('../helpers/browser');
const { watchCsp, cspViolations } = require('../helpers/csp');
(async () => {
  const b = await chromium.launch(launchOptions);
  const errs = []; let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
  for (const [L, w, h] of [['m', 390, 844], ['d', 1440, 900]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900 }); await watchCsp(ctx);
    const page = await ctx.newPage(); page.on('pageerror', e => errs.push(L + ': ' + e.message));
    const tabs = () => page.locator('.tab-nav:visible').allInnerTexts().then(t => t.map(x => x.replace(/^\d+\s*/, '').trim()).join('|'));
    await page.goto(B);
    await page.click('.auth-tabs [data-tab="register"]');
    await page.fill('#reg-username', 'Vera' + L); await page.fill('#reg-email', `vera${L}@x.de`); await page.fill('#reg-password', 'secret123');
    await page.click('#register-form button[type=submit]'); await page.waitForTimeout(900);
    await page.click('[data-goal="landlord"]'); await page.click('[data-goal="search"]');
    await page.click('#welcome-next'); await page.waitForTimeout(700);
    ok(await page.evaluate(() => location.hash) === '#/vermieten' && await page.isVisible('#view-ll-inbox'), `${L}: only "Vermieten" → straight to Interessenten`);
    ok(await tabs() === 'Interessenten|Anzeigen|Vorlagen|Profil', `${L}: landlord tabs (${await tabs()})`);
    ok(await page.isVisible('#mode-switch') && (await page.getAttribute('#mode-switch [data-mode="landlord"]', 'aria-selected')) === 'true', `${L}: switch shows "Vermieten"`);
    await page.click('.tab-nav[data-tab="ll-templates"]'); await page.waitForTimeout(300);
    ok(await page.evaluate(() => location.hash) === '#/vermieten/vorlagen', `${L}: tab Vorlagen`);
    await page.click('.tab-nav[data-tab="me"]'); await page.waitForTimeout(400);
    ok(await tabs() === 'Interessenten|Anzeigen|Vorlagen|Profil' && await page.isChecked('#landlord-toggle'), `${L}: Profil keeps the landlord tabs; toggle is on`);
    await page.click('#mode-switch [data-mode="search"]'); await page.waitForTimeout(500);
    ok(await tabs() === 'Swipen|Bewertet|Suche|Gruppen|Profil' && await page.isVisible('#view-swipe'), `${L}: switch → search mode with its tabs`);
    await page.click('#mode-switch [data-mode="landlord"]'); await page.waitForTimeout(400);
    ok(await page.isVisible('#view-ll-inbox'), `${L}: switch back → Interessenten`);
    // turning it off in Profil hides the switch and returns to search mode
    await page.click('.tab-nav[data-tab="me"]'); await page.waitForTimeout(400);
    await page.click('label[for="landlord-toggle"]'); await page.waitForTimeout(500);
    ok(!(await page.isVisible('#mode-switch')) && await tabs() === 'Swipen|Bewertet|Suche|Gruppen|Profil', `${L}: toggle off → no switch, search tabs`);
    const me = await page.evaluate(() => fetch('/api/auth/me').then(r => r.json()));
    ok(me.landlord === 0, `${L}: saved on the server`);
    await page.click('label[for="landlord-toggle"]'); await page.waitForTimeout(500);
    ok(await page.isVisible('#mode-switch') && await page.isVisible('#view-ll-inbox'), `${L}: toggle on again → landlord mode`);
    await page.reload(); await page.waitForTimeout(900);
    ok(await page.isVisible('#mode-switch') && await tabs() === 'Interessenten|Anzeigen|Vorlagen|Profil', `${L}: after reload on #/vermieten still landlord mode`);
    await page.screenshot({ path: `${SC}/landlord-mode-${L}.png` });
    { const v = await cspViolations(page); ok(!v.length, 'no CSP violations ' + JSON.stringify(v)); }
    await ctx.close();
  }
  await b.close();
  ok(!errs.length, 'no page errors ' + JSON.stringify(errs));
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
