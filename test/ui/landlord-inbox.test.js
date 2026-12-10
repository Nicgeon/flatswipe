// Vermieter: Interessenten-Übersicht (Spalten am Desktop, Stufen-Reiter mobil), Detail mit Verlauf,
// Vorschlägen, Profil, Daumen, Labels, Notizen; von Hand anlegen, Stufen anpassen, löschen.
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
    await page.goto(B);
    await api('POST', '/api/auth/register', { username: 'Vera' + L, email: `vera${L}@x.de`, password: 'secret123' });
    await api('PUT', '/api/user/landlord', { enabled: true });
    const ad = (await api('POST', '/api/ll/ads', { title: 'WG-Zimmer Neustadt', ad_ref: '3579806205' })).ad;
    await api('POST', '/api/ll/contacts', { name: 'Kim', ad_id: ad.id, message: 'Hallo! Ab 1.12. würde ich gern einziehen. Das Jobcenter übernimmt die Miete. Tel. 0151 23456789' });
    await page.goto(B + '/#/vermieten'); await page.reload(); await page.waitForSelector('.ll-card', { timeout: 8000 }); await page.waitForTimeout(300);
    if (L === 'd') ok(await page.locator('.ll-col').count() === 6 && await page.locator('.ll-col', { hasText: 'Neu' }).locator('.ll-card', { hasText: 'Kim' }).count() === 1, `${L}: six columns, Kim in "Neu"`);
    else ok(await page.locator('[data-stage-tab]').count() === 6 && await page.locator('.ll-list .ll-card', { hasText: 'Kim' }).count() === 1, `${L}: stage tabs, Kim listed under "Neu"`);
    ok(await page.locator('.ll-card.unread').count() === 0, `${L}: entered by hand → not marked unread`);

    // detail
    await page.locator('.ll-card', { hasText: 'Kim' }).click(); await page.waitForTimeout(500);
    ok(await page.isVisible('#ll-contact') && (await page.textContent('#ll-c-name')) === 'Kim' && /WG-Zimmer Neustadt/.test(await page.textContent('#ll-c-ad')), `${L}: detail opens with name and ad`);
    if (L === 'm') { await page.click('[data-ll-tab="profile"]'); await page.waitForTimeout(150); }
    const sugText = await page.locator('#ll-c-suggest').innerText();
    ok(/Jobcenter/.test(sugText) && /0151 23456789/.test(sugText), `${L}: suggestions from the message`);
    await page.locator('.ll-sug', { hasText: 'Telefon' }).locator('[data-sug]').click(); await page.waitForTimeout(400);
    ok((await page.inputValue('#llp-phone')) === '0151 23456789' && !/Telefon/.test(await page.locator('#ll-c-suggest').innerText()), `${L}: "Übernehmen" fills the profile`);
    await page.fill('#llp-occupation', 'Studentin'); await page.waitForTimeout(800);
    await page.check('[data-doc="schufa"]'); await page.waitForTimeout(300);
    await page.click('[data-thumb="1"]'); await page.waitForTimeout(300);
    ok((await page.getAttribute('[data-thumb="1"]', 'aria-pressed')) === 'true', `${L}: thumb up`);
    if (L === 'm') { await page.click('[data-ll-tab="notes"]'); await page.waitForTimeout(150); }
    await page.fill('#ll-c-label-add', 'WG-tauglich'); await page.press('#ll-c-label-add', 'Enter'); await page.waitForTimeout(300);
    await page.fill('#ll-c-notes', 'Wirkt zuverlässig'); await page.press('#ll-c-notes', 'Tab'); await page.waitForTimeout(300);
    await page.selectOption('#ll-c-stage', { label: 'Besichtigung' }); await page.waitForTimeout(300);
    const saved = await api('GET', '/api/ll/overview');
    const kim = saved.contacts.find(c => c.name === 'Kim');
    const full = await api('GET', `/api/ll/contacts/${kim.id}`);
    ok(full.contact.profile.occupation === 'Studentin' && full.contact.profile.docs.schufa === true && full.contact.profile.phone === '0151 23456789', `${L}: profile saved (typing, checkbox, suggestion)`);
    ok(kim.thumb === 1 && kim.labels[0] === 'WG-tauglich' && full.contact.notes === 'Wirkt zuverlässig' && saved.stages.find(s => s.id === kim.stage_id).name === 'Besichtigung', `${L}: thumb, label, notes, stage saved`);
    if (L === 'm') { await page.click('[data-ll-tab="thread"]'); await page.waitForTimeout(150); }
    await page.fill('#ll-c-reply', 'Hallo Kim, Besichtigung am Donnerstag 18 Uhr?'); await page.click('#ll-c-sent'); await page.waitForTimeout(600);
    ok(await page.locator('#ll-c-thread .ll-msg.out').count() === 1, `${L}: reply shows in the thread`);
    await page.goBack(); await page.waitForTimeout(400);
    ok(!(await page.isVisible('#ll-contact')) && await page.isVisible('#view-ll-inbox'), `${L}: back closes the detail`);

    // add by hand
    await page.click('#ll-add-btn'); await page.waitForTimeout(200);
    await page.fill('#ll-add-name', 'Jonas'); await page.selectOption('#ll-add-ad', String(ad.id)); await page.fill('#ll-add-msg', 'Rief an, möchte besichtigen.');
    await page.click('#ll-add-save'); await page.waitForTimeout(700);
    ok(await page.isVisible('#ll-contact') && (await page.textContent('#ll-c-name')) === 'Jonas', `${L}: added by hand → opens its detail`);
    await page.goBack(); await page.waitForTimeout(400);

    // stages sheet: add one
    await page.click('#ll-stages-btn'); await page.waitForTimeout(200);
    await page.fill('#ll-stage-new', 'Warteliste'); await page.click('#ll-stage-add'); await page.waitForTimeout(400);
    ok(await page.locator('[data-stage-name]').count() === 7, `${L}: stage added`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    if (L === 'd') {
      ok(await page.locator('.ll-col').count() === 7, `${L}: board has the new column`);
      await page.locator('.ll-card', { hasText: 'Jonas' }).dragTo(page.locator('.ll-col', { hasText: 'Warteliste' }));
      await page.waitForTimeout(500);
      const o2 = await api('GET', '/api/ll/overview');
      ok(o2.stages.find(s => s.id === o2.contacts.find(c => c.name === 'Jonas').stage_id).name === 'Warteliste', `${L}: drag & drop moves Jonas to "Warteliste"`);
    }
    // filter
    await page.fill('#ll-q', 'jonas'); await page.waitForTimeout(300);
    ok(await page.locator('.ll-card', { hasText: 'Kim' }).count() === 0, `${L}: search filters the cards`);
    await page.fill('#ll-q', ''); await page.waitForTimeout(200);

    // delete
    if (L === 'm') { await page.click('[data-stage-tab]:has-text("Besichtigung")'); await page.waitForTimeout(200); }
    await page.locator('.ll-card', { hasText: 'Kim' }).click(); await page.waitForTimeout(500);
    page.once('dialog', d => d.accept());
    await page.click('#ll-c-delete'); await page.waitForTimeout(700);
    ok(!(await page.isVisible('#ll-contact')) && (await api('GET', '/api/ll/overview')).contacts.every(c => c.name !== 'Kim'), `${L}: contact deleted`);
    await page.screenshot({ path: `${SC}/landlord-inbox-${L}.png` });
    { const v = await cspViolations(page); ok(!v.length, 'no CSP violations ' + JSON.stringify(v)); }
    await ctx.close();
  }
  await b.close();
  ok(!errs.length, 'no page errors ' + JSON.stringify(errs));
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
