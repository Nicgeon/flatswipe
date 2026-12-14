// Vermieter: Export-Dialog (aktuelle Auswahl, Stufe, CSV/Druckansicht), Drucken aus dem Detail,
// Anzeige abschließen → Interessenten löschen (Zusage bleibt), Aufbewahrung einstellen.
const B = process.env.TEST_BASE;
const SC = process.argv[2]; const { chromium, launchOptions } = require('../helpers/browser');
const { watchCsp, cspViolations } = require('../helpers/csp');
(async () => {
  const b = await chromium.launch(launchOptions);
  const errs = []; let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
  for (const [L, w, h] of [['d', 1440, 900], ['m', 390, 844]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900 }); await watchCsp(ctx);
    const page = await ctx.newPage(); page.on('pageerror', e => errs.push(L + ': ' + e.message));
    const api = (m, p, body) => page.evaluate(([m, p, body]) => fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json()), [m, p, body]);
    const text = p => page.evaluate(p => fetch(p).then(r => r.text()), p);
    await page.goto(B);
    await api('POST', '/api/auth/register', { username: 'Vera' + L, email: `vera${L}@x.de`, password: 'secret123' });
    await api('PUT', '/api/user/landlord', { enabled: true });
    const ad = (await api('POST', '/api/ll/ads', { title: 'Altbau 3 Zimmer', ad_ref: '3579806205' })).ad;
    const stages = (await api('GET', '/api/ll/overview')).stages;
    const kim = (await api('POST', '/api/ll/contacts', { name: 'Kim', ad_id: ad.id, message: 'Hallo, ist die Wohnung noch frei?' })).contact;
    await api('PATCH', `/api/ll/contacts/${kim.id}`, { stage_id: stages.find(s => s.kind === 'won').id });
    await api('POST', '/api/ll/contacts', { name: 'Jonas', ad_id: ad.id });
    await api('POST', '/api/ll/contacts', { name: 'Lea', ad_id: ad.id });

    await page.goto(B + '/#/vermieten'); await page.reload(); await page.waitForSelector('.ll-card', { timeout: 8000 });
    await page.click('#ll-export-btn'); await page.waitForTimeout(300);
    ok(await page.isVisible('#ll-export-sheet') && /Alle 3 Interessenten/.test(await page.textContent('#ll-export-scope')), `${L}: export sheet, all 3`);
    let csv = await text(await page.getAttribute('#ll-export-csv', 'href'));
    ok(['Kim', 'Jonas', 'Lea'].every(n => csv.includes(n)), `${L}: CSV link exports everyone`);
    await page.click('#ll-export-sheet [data-close-sheet]'); await page.waitForTimeout(300);

    await page.fill('#ll-q', 'jonas'); await page.waitForTimeout(300);
    await page.click('#ll-export-btn'); await page.waitForTimeout(300);
    ok(/1 von 3 Interessenten/.test(await page.textContent('#ll-export-scope')), `${L}: export follows search`);
    csv = await text(await page.getAttribute('#ll-export-csv', 'href'));
    ok(csv.includes('Jonas') && !csv.includes('Kim'), `${L}: CSV only Jonas`);
    await page.check('#ll-export-msgs');
    ok(/messages=1/.test(await page.getAttribute('#ll-export-print', 'href')) && (await page.getAttribute('#ll-export-print', 'target')) === '_blank', `${L}: print view link with messages`);
    await page.click('#ll-export-sheet [data-close-sheet]'); await page.waitForTimeout(300);
    await page.fill('#ll-q', ''); await page.waitForTimeout(300);

    // print a single contact (opens a new tab with the print view)
    if (L === 'm') { await page.click('[data-stage-tab]:has-text("Zusage")'); await page.waitForTimeout(200); }
    await page.locator('.ll-card', { hasText: 'Kim' }).click(); await page.waitForTimeout(500);
    const [tab] = await Promise.all([ctx.waitForEvent('page'), (async () => { await page.click('#ll-c-more'); await page.click('#ll-c-print'); })()]);
    await tab.waitForLoadState();
    ok(/<h2>Kim<\/h2>/.test(await tab.content()) && /ist die Wohnung noch frei/.test(await tab.content()) && await tab.isVisible('#print'), `${L}: print view of Kim with messages`);
    await tab.close();
    await page.click('#ll-c-back'); await page.waitForTimeout(500);

    // close the ad → offer to delete everyone except "Zusage"
    await page.click('button.tab-nav[data-view="ll-ads"]'); await page.waitForSelector('.ll-ad', { timeout: 8000 });
    let dialogText = '';
    page.once('dialog', d => { dialogText = d.message(); d.accept(); });
    await page.locator('.ll-ad', { hasText: 'Altbau' }).locator('[data-ad-status]').selectOption('closed'); await page.waitForTimeout(900);
    ok(/2 Interessenten/.test(dialogText) && /1 mit Zusage bleibt/.test(dialogText), `${L}: asks to delete 2, keeps 1`);
    const left = (await api('GET', '/api/ll/overview')).contacts.map(c => c.name);
    ok(left.length === 1 && left[0] === 'Kim', `${L}: only Kim (Zusage) left`);
    ok(await page.locator('[data-ad-cleanup]').count() === 1, `${L}: closed ad keeps a "delete contacts" button`);

    // retention
    ok((await page.inputValue('#ll-retention')) === '6', `${L}: retention default 6 months`);
    await page.selectOption('#ll-retention', '12'); await page.waitForTimeout(500);
    ok((await api('GET', '/api/ll/retention')).months === 12, `${L}: retention saved`);
    await page.screenshot({ path: `${SC}/landlord-export-${L}.png`, fullPage: true });
    { const v = await cspViolations(page); ok(!v.length, 'no CSP violations ' + JSON.stringify(v)); }
    await ctx.close();
  }
  await b.close();
  ok(!errs.length, 'no page errors ' + JSON.stringify(errs));
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
