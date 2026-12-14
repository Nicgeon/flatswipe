// Vermieter: E-Mail-Postfach verbinden (Anbieter an der Adresse erkannt, Hinweise, Prüfung mit verständlichem Fehler),
// Anfragen erscheinen, Antwort per E-Mail, Portal ohne Antwortadresse, Pausieren, Trennen. Namen frei erfunden.
const B = process.env.TEST_BASE;
const SC = process.argv[2]; const { chromium, launchOptions } = require('../helpers/browser');
const { watchCsp, cspViolations } = require('../helpers/csp');
const { startMailServers } = require('../helpers/mail');
(async () => {
  const b = await chromium.launch(launchOptions);
  const errs = []; let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
  for (const [L, w, h] of [['d', 1440, 900], ['m', 390, 844]]) {
    const M = await startMailServers();
    await M.deliver({ from: 'ImmoScout24 <noreply@immobilienscout24.de>', replyTo: '"Mia Kern" <mia.kern@example.com>', subject: 'Kontaktanfrage zu Ihrem Objekt: Ruhige Wohnung am Park',
      body: 'Guten Tag, ich interessiere mich für die Wohnung.\nMia Kern\n\nScout-ID: 154321987', date: new Date(Date.now() - 2 * 86400e3) });
    await M.deliver({ from: 'WG-Gesucht <noreply@wg-gesucht.de>', subject: 'Neue Nachricht von Jan', body: 'Name: Jan\nHi, ist das Zimmer noch frei?', date: new Date(Date.now() - 86400e3) });
    const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 900 }); await watchCsp(ctx);
    const page = await ctx.newPage(); page.on('pageerror', e => errs.push(L + ': ' + e.message));
    const api = (m, p, body) => page.evaluate(([m, p, body]) => fetch(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json()), [m, p, body]);
    await page.goto(B);
    await api('POST', '/api/auth/register', { username: 'Vera' + L, email: `vera${L}@x.de`, password: 'secret123' });
    await api('PUT', '/api/user/landlord', { enabled: true });
    await page.goto(B + '/#/vermieten'); await page.reload(); await page.waitForSelector('#mail-banner:not([hidden])', { timeout: 8000 });
    ok(/E-Mail-Postfach verbinden/.test(await page.textContent('#mail-banner')), `${L}: banner offers the mailbox`);

    await page.click('[data-mail="setup"]'); await page.waitForTimeout(300);
    ok(await page.isVisible('#mail-sheet') && await page.isHidden('#mail-remove'), `${L}: setup sheet`);
    await page.fill('#mail-email', 'vera@gmx.de');
    ok((await page.inputValue('#mail-preset')) === 'gmx' && (await page.inputValue('#mail-imap-host')) === 'imap.gmx.net' && /POP3\/IMAP/.test(await page.textContent('#mail-hint')),
       `${L}: provider recognised from the address, with hint`);
    await page.fill('#mail-email', 'vera@example.org');
    await page.selectOption('#mail-preset', '');
    ok(await page.isHidden('#mail-hint') && await page.evaluate(() => document.getElementById('mail-servers').open), `${L}: other provider → server fields open`);
    await page.fill('#mail-imap-host', '127.0.0.1'); await page.fill('#mail-imap-port', String(M.imapPort));
    await page.fill('#mail-smtp-host', '127.0.0.1'); await page.fill('#mail-smtp-port', String(M.smtpPort));
    await page.fill('#mail-name', 'Vera Vermieterin');
    await page.fill('#mail-pass', 'falsch');
    await page.click('#mail-save');
    await page.waitForFunction(() => document.getElementById('mail-error').textContent, null, { timeout: 8000 });
    ok(/Anmeldung abgelehnt/.test(await page.textContent('#mail-error')) && await page.isVisible('#mail-sheet'), `${L}: wrong password → clear error, sheet stays`);
    await page.fill('#mail-pass', M.pass);
    await page.click('#mail-save');
    await page.waitForFunction(() => document.getElementById('mail-sheet').style.display === 'none', null, { timeout: 8000 });
    await page.waitForFunction(() => /vera@example\.org/.test(document.getElementById('mail-banner').textContent), null, { timeout: 8000 });
    ok(true, `${L}: connected, banner shows the address`);

    // Anfragen erscheinen (erster Abruf im Hintergrund, "Abrufen" holt sie sicher)
    await page.waitForTimeout(800);
    await page.click('[data-mail="sync"]');
    await page.waitForSelector('.ll-card:has-text("Mia Kern")', { timeout: 8000 });
    ok(await page.locator('.ll-card', { hasText: 'Jan' }).count() === 1, `${L}: inquiries from the mailbox in the inbox`);

    await page.locator('.ll-card', { hasText: 'Mia Kern' }).click(); await page.waitForTimeout(500);
    ok(await page.isVisible('#ll-c-send') && await page.isHidden('#ll-c-sent') && /per E-Mail an die Adresse/.test(await page.textContent('#ll-c-reply-hint')), `${L}: "Senden" by mail`);
    await page.fill('#ll-c-reply', 'Hallo Mia, Dienstag 18 Uhr?');
    await page.click('#ll-c-send');
    for (let i = 0; i < 50 && !M.sent.length; i++) await page.waitForTimeout(100);
    ok(M.sent.length === 1 && M.sent[0].envelope.rcptTo[0].address === 'mia.kern@example.com' && /Dienstag 18 Uhr/.test(M.sent[0].mail.text), `${L}: mail sent to the inquirer`);
    await page.click('#ll-c-back'); await page.waitForTimeout(400);
    await page.locator('.ll-card', { hasText: 'Mia Kern' }).click(); await page.waitForTimeout(500);
    ok(/gesendet per E-Mail/.test(await page.textContent('#ll-c-thread')), `${L}: shown as sent by mail`);
    await page.click('#ll-c-back'); await page.waitForTimeout(400);

    await page.locator('.ll-card', { hasText: 'Jan' }).click(); await page.waitForTimeout(500);
    ok(await page.isHidden('#ll-c-send') && /keine Antwortadresse/.test(await page.textContent('#ll-c-reply-hint')), `${L}: portal without reply address → answer in the portal`);
    await page.click('#ll-c-back'); await page.waitForTimeout(400);
    await page.screenshot({ path: `${SC}/mail-inbox-${L}.png` });

    // Einstellungen: Passwort bleibt, pausieren, trennen
    await page.click('[data-mail="setup"]'); await page.waitForTimeout(300);
    ok(await page.isVisible('#mail-pass-note') && (await page.inputValue('#mail-pass')) === '' && (await page.inputValue('#mail-imap-port')) === String(M.imapPort), `${L}: settings filled, password not shown`);
    await page.screenshot({ path: `${SC}/mail-settings-${L}.png` });
    await page.click('#mail-pause'); await page.waitForTimeout(400);
    ok(/Fortsetzen/.test(await page.textContent('#mail-pause')) && /pausiert/.test(await page.textContent('#mail-banner')), `${L}: paused`);
    page.once('dialog', d => d.accept());
    await page.click('#mail-remove'); await page.waitForTimeout(500);
    ok(await page.isHidden('#mail-sheet') && /E-Mail-Postfach verbinden/.test(await page.textContent('#mail-banner')) && await page.locator('.ll-card', { hasText: 'Mia Kern' }).count() === 1,
       `${L}: disconnected, conversations stay`);
    { const v = await cspViolations(page); ok(!v.length, 'no CSP violations ' + JSON.stringify(v)); }
    await ctx.close();
    await M.stop();
  }
  await b.close();
  ok(!errs.length, 'no page errors ' + JSON.stringify(errs));
  console.log(fails ? `${fails} FAILS` : 'all ok');
})().catch(e => { console.error('ERR', e); process.exit(1); });
