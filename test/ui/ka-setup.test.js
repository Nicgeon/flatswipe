// Vermieter: Kleinanzeigen-Chat einrichten (Banner, Download der Erweiterung, Kopplungsschlüssel, Gerät
// erscheint von selbst), Diagnose anzeigen, Antwort über die Erweiterung senden, Versandstatus,
// erneut senden / verwerfen.
const B = process.env.TEST_BASE;
const SC = process.argv[2]; const { chromium, launchOptions } = require('../helpers/browser');
const { watchCsp, cspViolations } = require('../helpers/csp');
const ext = token => (method, p, body) => fetch(B + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
(async () => {
  const b = await chromium.launch(launchOptions);
  const errs = []; let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
  for (const [L, w, h] of [['d', 1440, 900], ['m', 390, 844]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900, acceptDownloads: true }); await watchCsp(ctx);
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B });
    const page = await ctx.newPage(); page.on('pageerror', e => errs.push(L + ': ' + e.message));
    const api = (m, p, body) => page.evaluate(([m, p, body]) => fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json()), [m, p, body]);
    await page.goto(B);
    await api('POST', '/api/auth/register', { username: 'Vera' + L, email: `vera${L}@x.de`, password: 'secret123' });
    await api('PUT', '/api/user/landlord', { enabled: true });
    await api('POST', '/api/ll/contacts', { name: 'Telefon-Anfrage' });
    await page.goto(B + '/#/vermieten'); await page.reload(); await page.waitForSelector('#ka-banner:not([hidden])', { timeout: 8000 });
    ok(/Kleinanzeigen-Chat verbinden/.test(await page.textContent('#ka-banner')), `${L}: banner offers the setup`);

    await page.click('[data-ka="setup"]'); await page.waitForTimeout(300);
    ok(await page.isVisible('#ka-sheet') && /Noch keins/.test(await page.textContent('#ka-devices')), `${L}: setup sheet, no device yet`);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#ka-download')]);
    const zip = require('fs').readFileSync(await dl.path());
    ok(/^flatswipe-erweiterung-\d+\.\d+\.\d+\.zip$/.test(dl.suggestedFilename()) && zip.slice(0, 4).toString('hex') === '504b0304' && zip.includes('manifest.json'), `${L}: extension download (ZIP)`);

    await page.click('#ka-pair-new'); await page.waitForTimeout(300);
    const key = await page.inputValue('#ka-pair-key');
    ok(/#koppeln=[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(key) && /Gültig noch (9|10):/.test(await page.textContent('#ka-pair-exp')), `${L}: pairing key with countdown`);
    await page.click('#ka-pair-copy'); await page.waitForTimeout(200);
    ok((await page.evaluate(() => navigator.clipboard.readText())) === key, `${L}: key copied`);

    // die Erweiterung koppelt sich (hier direkt über die Schnittstelle)
    const p = await ext()('POST', '/api/ext/pair', { code: key.split('=')[1], name: 'Chrome am Laptop', version: '0.1.0', caps: [] });
    await page.waitForFunction(() => /Chrome am Laptop/.test(document.getElementById('ka-devices').textContent), null, { timeout: 8000 });
    ok(await page.isHidden('#ka-pair-box'), `${L}: device appears by itself, key hidden`);
    await page.click('#ka-sheet [data-close-sheet]'); await page.waitForTimeout(300);
    ok(/Kleinanzeigen-Chat über Chrome am Laptop/.test(await page.textContent('#ka-banner')), `${L}: banner shows the device`);

    // Abgleich bringt eine Anfrage; Diagnose kommt an
    const E = ext(p.token);
    await E('POST', '/api/ext/sync', { account: 'Vera K.', conversations: [{ conv_ref: 'c-1', name: 'Kim Meyer', ad: { ad_ref: '3579806205', title: 'Altbau 3 Zimmer' },
      messages: [{ ext_id: 'm1', direction: 'in', body: 'Hallo, ist die Wohnung noch frei?', sent_at: '2026-12-10 09:00:00' }] }] });
    await E('POST', '/api/ext/diagnose', { version: '0.1.0', captures: [{ kind: 'fetch', method: 'GET', url: 'https://gateway.kleinanzeigen.de/x/conversations', status: 200, res: { conversations: { _list: 1 } } }], dom: ['conversation-list'] });
    await page.reload(); await page.waitForSelector('.ll-card', { timeout: 8000 }); await page.waitForTimeout(300);
    ok(/Vera K\./.test(await page.textContent('#ka-banner')) && /abgeglichen/.test(await page.textContent('#ka-banner')), `${L}: banner: account and last sync`);
    await page.click('[data-ka="diag"]'); await page.waitForTimeout(300);
    ok(/gateway\.kleinanzeigen\.de\/x\/conversations/.test(await page.inputValue('#ka-diag-out')) && /1 Anfragen/.test(await page.textContent('#ka-diag-when')), `${L}: diagnose shown`);
    await page.click('#ka-diag-sheet [data-close-sheet]'); await page.waitForTimeout(300);

    // Erweiterung ohne Senden (erste Version) → kein "Senden"-Knopf
    await page.locator('.ll-card', { hasText: 'Kim' }).click(); await page.waitForTimeout(500);
    ok(await page.isHidden('#ll-c-send') && /nächsten Update/.test(await page.textContent('#ll-c-reply-hint')), `${L}: extension cannot send yet → no "Senden", honest hint`);
    await page.click('#ll-c-back'); await page.waitForTimeout(400);
    // Update der Erweiterung meldet "kann senden"
    await fetch(B + '/api/ext/status', { headers: { Authorization: 'Bearer ' + p.token, 'X-Flatswipe-Ext': '0.2.0', 'X-Flatswipe-Caps': 'sync,send,quatsch' } });
    await page.reload(); await page.waitForSelector('.ll-card', { timeout: 8000 }); await page.waitForTimeout(300);
    // Antwort über die Erweiterung
    await page.locator('.ll-card', { hasText: 'Kim' }).click(); await page.waitForTimeout(500);
    ok(await page.isVisible('#ll-c-send') && await page.isHidden('#ll-c-sent'), `${L}: Kleinanzeigen chat → "Senden" instead of "festhalten"`);
    await page.fill('#ll-c-reply', 'Gern, passt Dienstag 18 Uhr?');
    await page.click('#ll-c-send'); await page.waitForTimeout(600);
    ok(/wartet auf Versand/.test(await page.textContent('#ll-c-thread')) && (await page.inputValue('#ll-c-reply')) === '', `${L}: queued, shown as waiting`);
    const out = await E('GET', '/api/ext/outbox');
    await E('POST', `/api/ext/outbox/${out.items[0].id}`, { ok: false, error: 'Unterhaltung nicht gefunden' });
    await page.click('#ll-c-back'); await page.waitForTimeout(400);
    await page.locator('.ll-card', { hasText: 'Kim' }).click(); await page.waitForTimeout(500);
    ok(/nicht gesendet: Unterhaltung nicht gefunden/.test(await page.textContent('#ll-c-thread')), `${L}: failure with reason`);
    await page.click('[data-msg-retry]'); await page.waitForTimeout(500);
    ok(/wartet auf Versand/.test(await page.textContent('#ll-c-thread')), `${L}: "Erneut senden" → waiting again`);
    page.once('dialog', d => d.accept());
    await page.click('[data-msg-drop]'); await page.waitForTimeout(500);
    ok(!/Gern, passt Dienstag/.test(await page.textContent('#ll-c-thread')), `${L}: "Verwerfen" removes it`);
    await page.click('#ll-c-back'); await page.waitForTimeout(400);

    // Interessent ohne Kleinanzeigen-Chat: kein Senden
    if (L === 'm') { await page.click('[data-stage-tab]:has-text("Neu")'); await page.waitForTimeout(200); }
    await page.locator('.ll-card', { hasText: 'Telefon-Anfrage' }).click(); await page.waitForTimeout(500);
    ok(await page.isHidden('#ll-c-send') && await page.isVisible('#ll-c-sent'), `${L}: contact without chat → only "festhalten"`);
    await page.click('#ll-c-back'); await page.waitForTimeout(400);

    // Gerät entfernen
    await page.click('[data-ka="setup"]'); await page.waitForTimeout(300);
    page.once('dialog', d => d.accept());
    await page.click('[data-ka-remove]'); await page.waitForTimeout(500);
    ok(/Noch keins/.test(await page.textContent('#ka-devices')) && (await E('GET', '/api/ext/status')).error, `${L}: device removed, token invalid`);
    await page.screenshot({ path: `${SC}/ka-setup-${L}.png` });
    { const v = await cspViolations(page); ok(!v.length, 'no CSP violations ' + JSON.stringify(v)); }
    await ctx.close();
  }
  await b.close();
  ok(!errs.length, 'no page errors ' + JSON.stringify(errs));
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
