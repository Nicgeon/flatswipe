// Darstellung nach Kategorie: ein Auto zeigt Preis, km und Erstzulassung statt "kalt", m² und Zimmer;
// eine Wohnung sieht aus wie bisher.
const B = process.env.TEST_BASE;
const SC = process.argv[2]; const { chromium, launchOptions } = require('../helpers/browser');
const { watchCsp, cspViolations } = require('../helpers/csp');
(async () => {
  const b = await chromium.launch(launchOptions);
  const errs = []; let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
  let first = true;
  for (const [L, w, h] of [['m', 390, 844], ['d', 1440, 900]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900 }); await watchCsp(ctx);
    const page = await ctx.newPage(); page.on('pageerror', e => errs.push(L + ': ' + e.message));
    const api = (method, p, body) => page.evaluate(([m, p, body]) => fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json()), [method, p, body]);
    await page.goto(B);
    if (first) {
      await page.click('.auth-tabs [data-tab="register"]');
      await page.fill('#reg-username', 'Dana'); await page.fill('#reg-email', 'dana@x.de'); await page.fill('#reg-password', 'secret123');
      await page.click('#register-form button[type=submit]'); await page.waitForTimeout(1000);
      ok(await page.evaluate(() => document.getElementById('welcome-sheet').style.display === 'flex'), `${L}: after signing up, the welcome step asks what you want`);
      ok((await page.getAttribute('[data-goal="search"]', 'aria-pressed')) === 'true' && (await page.getAttribute('[data-goal="landlord"]', 'aria-pressed')) === 'false', `${L}: "Etwas suchen" is preselected`);
      await page.click('#welcome-next'); await page.waitForTimeout(500);
      ok(await page.evaluate(() => document.getElementById('search-sheet').style.display === 'flex') && !(await page.isVisible('#mode-switch')), `${L}: "Weiter" → search form; no landlord switch`);
      await page.click('#search-welcome [data-close-sheet]'); await page.waitForTimeout(200);
      ok(await page.evaluate(() => document.getElementById('search-sheet').style.display !== 'flex'), `${L}: it can be skipped`);
      for (const [label, url] of [['Autos', 'https://www.kleinanzeigen.de/s-autos/bremen/c216l1r20'], ['Wohnungen', 'https://www.kleinanzeigen.de/s-wohnung-mieten/bremen/c203l1']]) {
        const { job } = await api('POST', '/api/jobs', { label, search_url: url, visibility: 'global' });
        await api('POST', `/api/jobs/${job.id}/run`);
      }
      await page.waitForTimeout(800); first = false;
    } else await api('POST', '/api/auth/login', { email: 'dana@x.de', password: 'secret123' });
    await page.reload(); await page.waitForSelector('.swipe-card', { timeout: 8000 }); await page.waitForTimeout(500);

    // category switcher above the stack (two categories in the stack)
    ok((await page.locator('#swipe-cats button').allInnerTexts()).map(t => t.replace(/\s+/g, ' ')).join('|') === 'Alle 3|Autos 2|Wohnungen 1', `${L}: category chips with counts`);
    await page.click('[data-swipe-cat="wohnung"]'); await page.waitForTimeout(700);
    ok(await page.locator('.swipe-card').count() === 1 && await page.locator('.swipe-card', { hasText: '2-Zimmer Neustadt' }).count() === 1, `${L}: "Wohnungen" shows only the flat`);
    await page.reload(); await page.waitForSelector('.swipe-card'); await page.waitForTimeout(500);
    ok((await page.getAttribute('[data-swipe-cat="wohnung"]', 'aria-selected')) === 'true' && await page.locator('.swipe-card').count() === 1, `${L}: the choice is remembered`);
    await page.click('[data-swipe-cat=""]'); await page.waitForTimeout(700);
    ok(await page.locator('.swipe-card').count() >= 2, `${L}: "Alle" shows everything again`);
    const card = page.locator('.swipe-card', { hasText: 'VW Golf 7 1.4 TSI' });
    const carText = await card.innerText();
    ok(/12\.500 € VB/.test(carText) && !/kalt/.test(carText), `${L}: car card shows its price without "kalt"`);
    ok(/85\.000 km/.test(carText) && /EZ 03\/2018/.test(carText) && !/Zi\./.test(carText), `${L}: car card chips: km + first registration`);
    const flatText = await page.locator('.swipe-card', { hasText: '2-Zimmer Neustadt' }).textContent();
    ok(/700 €/.test(flatText) && /kalt/.test(flatText) && /850 € warm/.test(flatText) && /58 m²/.test(flatText) && /2 Zi\./.test(flatText), `${L}: flat card unchanged (kalt/warm, m², Zi.)`);

    // detail of the car (from "Bewertet", so it opens as overlay on both sizes)
    const carId = await card.getAttribute('data-id');
    await api('POST', '/api/listings/swipe', { listingId: Number(carId), action: 'like' });
    await page.goto(B + '/#/bewertet'); await page.reload(); await page.waitForTimeout(900);
    const rc = page.locator('#view-rated .list-card', { hasText: 'VW Golf 7 1.4 TSI' }).first();
    const rcText = await rc.innerText();
    ok(/12\.500 € VB/.test(rcText) && /85\.000 km/.test(rcText) && !/kalt/.test(rcText), `${L}: "Bewertet" card shows car data`);
    await rc.locator('[data-open-detail]').click(); await page.waitForTimeout(700);
    const price = await page.innerText('#detail-price'), meta = await page.innerText('#detail-meta'), costs = await page.innerText('#detail-costs');
    ok(/12\.500 € VB/.test(price) && !/kalt|warm/.test(price), `${L}: detail price without kalt/warm`);
    ok(/85\.000 km/.test(meta) && /EZ 03\/2018/.test(meta), `${L}: detail chips`);
    ok(/Kraftstoff/.test(costs) && /Benzin/.test(costs) && !/Kosten|Kaltmiete/.test(costs), `${L}: detail lists "Details" (Kraftstoff), no rent costs`);
    await page.screenshot({ path: `${SC}/categories-car-${L}.png` });
    await page.click('#detail-bar-msg'); await page.waitForTimeout(900);
    const txt = await page.inputValue('#message-text');
    ok(/Probefahrt/.test(txt) && !(await page.isVisible('.msg-mode-tab[data-msgmode="template"]')) && !(await page.isVisible('#message-blocks-block')),
       `${L}: message for a car: seller inquiry, no template/blocks`);
    await page.goBack(); await page.waitForTimeout(400);
    await api('DELETE', `/api/listings/swipe/${carId}`);
    { const v = await cspViolations(page); ok(!v.length, 'no CSP violations ' + JSON.stringify(v)); }
    await ctx.close();
  }
  await b.close();
  ok(!errs.length, 'no page errors ' + JSON.stringify(errs));
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
