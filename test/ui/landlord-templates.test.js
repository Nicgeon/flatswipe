// Vermieter: Vorlagen-Seite (Unterschrift, bearbeiten mit Platzhaltern und Vorschau, automatisch
// für bestimmte Anzeigen), Besichtigungstermine je Anzeige, Vorlage im Antwortfeld einfügen + Ziel-Stufe.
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
    const ad = (await api('POST', '/api/ll/ads', { title: 'Altbau 3 Zimmer', ad_ref: '3579806205' })).ad;
    await api('POST', '/api/ll/ads', { title: 'WG-Zimmer Neustadt', ad_ref: '3579806206' });
    await api('POST', '/api/ll/contacts', { name: 'Kim Meyer', ad_id: ad.id, message: 'Hallo, ist die Wohnung noch frei?' });

    // templates page
    await page.goto(B + '/#/vermieten/vorlagen'); await page.reload(); await page.waitForSelector('.ll-tpl', { timeout: 8000 });
    ok(await page.locator('.ll-tpl').count() === 3 && await page.locator('.ll-tpl', { hasText: 'Absage' }).locator('.ll-badge', { hasText: '→ Absage' }).count() === 1,
       `${L}: three starter templates with target stage`);
    await page.fill('#ll-signature', 'Maria Beispiel'); await page.press('#ll-signature', 'Tab'); await page.waitForTimeout(400);
    ok((await api('GET', '/api/ll/templates')).signature === 'Maria Beispiel', `${L}: signature saved`);

    await page.locator('.ll-tpl', { hasText: 'Erste Antwort' }).click(); await page.waitForTimeout(600);
    ok(await page.isVisible('#ll-tpl-sheet') && /Hallo Alex,/.test(await page.textContent('#ll-tpl-preview')) && /Maria Beispiel/.test(await page.textContent('#ll-tpl-preview')),
       `${L}: editor with preview (sample name, signature)`);
    ok(!(await page.isVisible('#ll-tpl-scope')), `${L}: scope hidden while not automatic`);
    await page.check('#ll-tpl-auto'); await page.check('input[name="ll-tpl-scope"][value="some"]'); await page.waitForTimeout(150);
    await page.click('#ll-tpl-save'); await page.waitForTimeout(300);
    ok(/mindestens eine Anzeige/.test(await page.textContent('#ll-tpl-error')), `${L}: "only certain ads" needs a selection`);
    await page.locator('#ll-tpl-ads .ll-check', { hasText: 'Altbau 3 Zimmer' }).locator('input').check();
    await page.click('#ll-tpl-save'); await page.waitForTimeout(500);
    ok(!(await page.isVisible('#ll-tpl-sheet')) && await page.locator('.ll-tpl', { hasText: 'Erste Antwort' }).locator('.ll-badge.auto', { hasText: 'Altbau 3 Zimmer' }).count() === 1,
       `${L}: saved, badge "automatisch · Altbau 3 Zimmer"`);

    // new template with placeholder chip
    await page.click('#ll-tpl-add'); await page.waitForTimeout(300);
    await page.fill('#ll-tpl-name', 'Nachfrage');
    await page.fill('#ll-tpl-body', 'Hallo , haben Sie noch Interesse an ?');
    await page.locator('#ll-tpl-body').evaluate(el => el.setSelectionRange(6, 6));
    await page.click('[data-ph="name"]');
    await page.fill('#ll-tpl-body', (await page.inputValue('#ll-tpl-body')).replace('an ?', 'an {anzeige}?'));
    await page.locator('#ll-tpl-body').dispatchEvent('input'); await page.waitForTimeout(500);
    ok((await page.inputValue('#ll-tpl-body')) === 'Hallo {name}, haben Sie noch Interesse an {anzeige}?' && /Hallo Alex, haben Sie noch Interesse an Helle 2-Zimmer-Wohnung\?/.test(await page.textContent('#ll-tpl-preview')),
       `${L}: placeholder chip inserted at the cursor, preview follows`);
    await page.fill('#ll-tpl-body', 'Hallo {nme}'); await page.locator('#ll-tpl-body').dispatchEvent('input'); await page.waitForTimeout(500);
    ok(/Unbekannte Platzhalter: \{nme\}/.test(await page.textContent('#ll-tpl-warn')), `${L}: typo in a placeholder is flagged`);
    await page.fill('#ll-tpl-body', 'Hallo {name}, haben Sie noch Interesse an {anzeige}?');
    await page.click('#ll-tpl-save'); await page.waitForTimeout(500);
    ok(await page.locator('.ll-tpl').count() === 4, `${L}: new template listed`);

    // viewing slots on the ads page
    await page.goto(B + '/#/vermieten/anzeigen'); await page.waitForSelector('.ll-ad', { timeout: 8000 });
    await page.locator('.ll-ad', { hasText: 'Altbau 3 Zimmer' }).locator('[data-ad-slots]').click(); await page.waitForTimeout(300);
    await page.fill('#ll-slots-text', 'Di, 18:00 Uhr\nSa, 11:00 Uhr'); await page.click('#ll-slots-save'); await page.waitForTimeout(500);
    ok((await page.locator('.ll-ad', { hasText: 'Altbau 3 Zimmer' }).locator('[data-ad-slots]').textContent()).trim() === 'Termine (2)', `${L}: viewing slots saved, count shown`);

    // insert a template in the reply and record it
    await page.goto(B + '/#/vermieten'); await page.waitForSelector('.ll-card', { timeout: 8000 });
    await page.locator('.ll-card', { hasText: 'Kim' }).click(); await page.waitForTimeout(500);
    await page.selectOption('#ll-c-tpl', { label: 'Einladung zur Besichtigung' }); await page.waitForTimeout(500);
    const txt = await page.inputValue('#ll-c-reply');
    ok(/^Hallo Kim,/.test(txt) && /• Di, 18:00 Uhr\n• Sa, 11:00 Uhr/.test(txt) && /Maria Beispiel$/.test(txt), `${L}: template filled in for Kim`);
    await page.click('#ll-c-sent'); await page.waitForTimeout(700);
    const sel = await page.locator('#ll-c-stage option:checked').textContent();
    ok(sel === 'Besichtigung' && /selbst verschickt/.test(await page.textContent('#ll-c-thread')), `${L}: recorded, Kim moved to "Besichtigung"`);
    ok((await page.inputValue('#ll-c-reply')) === '', `${L}: reply box cleared`);
    await page.screenshot({ path: `${SC}/landlord-templates-${L}.png` });
    { const v = await cspViolations(page); ok(!v.length, 'no CSP violations ' + JSON.stringify(v)); }
    await ctx.close();
  }
  await b.close();
  ok(!errs.length, 'no page errors ' + JSON.stringify(errs));
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
