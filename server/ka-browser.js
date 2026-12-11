/**
 * ka-browser.js – Kleinanzeigen-Konto im echten Browser (Vermieter-Bereich, Chat-Anschluss)
 *
 * Kleinanzeigen meldet über login.kleinanzeigen.de (Auth0) an, mit Captcha-Schutz und ggf. einem
 * Bestätigungscode per Mail. Deshalb läuft die Anmeldung in einem echten Chromium auf dem Server:
 *   - Flatswipe trägt E-Mail und Passwort selbst ein, sobald die Felder erscheinen,
 *   - alles andere (Captcha, Code, Cookie-Hinweis) erledigt der Vermieter: Er sieht die Seite als
 *     Bild in Flatswipe und klickt/tippt dort, Flatswipe gibt das an den Browser weiter,
 *   - ist die Anmeldung durch, wird die Sitzung (Cookies) verschlüsselt gespeichert.
 * Diagnose: öffnet mit der Sitzung die Nachrichten-Seite und zeichnet nur den AUFBAU der Antworten
 * auf (Adressen ohne IDs, Feldnamen und Typen, keine Inhalte) – daraus wird der Abruf gebaut.
 *
 * Für Tests lassen sich die Adressen umbiegen: KA_BASE_URL (Standard https://www.kleinanzeigen.de)
 * und KA_LOGIN_PATH (Standard /m-einloggen.html).
 */
const fs = require('fs');

const KA_BASE = () => (process.env.KA_BASE_URL || 'https://www.kleinanzeigen.de').replace(/\/+$/, '');
const LOGIN_PATH = () => process.env.KA_LOGIN_PATH || '/m-einloggen.html';
const MESSAGES_PATH = () => process.env.KA_MESSAGES_PATH || '/m-nachrichten.html';
const VIEWPORT = { width: 1000, height: 760 };
const IDLE_MS = 10 * 60 * 1000;
const MAX_BROWSERS = 2;

function chromiumPath() {
  for (const p of [process.env.CHROMIUM_PATH, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/opt/pw-browsers/chromium']) {
    if (p && fs.existsSync(p)) return p;
  }
  return undefined;
}

let pw = null;
function chromium() {
  if (!pw) { try { pw = require('playwright-core'); } catch (_) { throw new Error('playwright-core fehlt (npm ci)'); } }
  return pw.chromium;
}

const running = new Set();      // offene Browser (für die Obergrenze)
async function launch() {
  if (running.size >= MAX_BROWSERS) throw new Error('Gerade sind schon zu viele Anmeldungen offen – bitte gleich nochmal versuchen');
  const executablePath = chromiumPath();
  if (!executablePath && !process.env.PLAYWRIGHT_BROWSERS_PATH) throw new Error('Dieses Flatswipe-Image hat keinen Browser – für den Kleinanzeigen-Chat die Vermieter-Variante (Tag mit -vermieter) verwenden');
  const browser = await chromium().launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  running.add(browser);
  browser.on('disconnected', () => running.delete(browser));
  return browser;
}
// Sperrseite von Kleinanzeigen ("IP-Bereich vorübergehend gesperrt"): sofort aufhören und eine Weile nichts mehr
// versuchen – jeder weitere Aufruf verlängert die Sperre nur.
const BLOCK_PAUSE_MS = 2 * 60 * 60 * 1000;
let blockedUntil = 0;
const BLOCK_TEXT = /IP-Bereich\s+(vor\S*bergehend\s+)?gesperrt/i;
function blockedError() {
  const min = Math.max(1, Math.ceil((blockedUntil - Date.now()) / 60000));
  return `Kleinanzeigen hat diesen Server vorübergehend gesperrt („IP-Bereich gesperrt“). Flatswipe versucht es frühestens in ${min >= 60 ? `${Math.ceil(min / 60)} Std.` : `${min} Min.`} wieder – bitte bis dahin nicht erneut anmelden.`;
}
function checkBlocked() { if (Date.now() < blockedUntil) throw new Error(blockedError()); }
async function pageBlocked(page) {
  const t = await page.evaluate(() => (document.body && document.body.innerText || '').slice(0, 2000)).catch(() => '');
  if (!BLOCK_TEXT.test(t)) return false;
  blockedUntil = Date.now() + BLOCK_PAUSE_MS;
  return true;
}
const contextOptions = state => ({ viewport: VIEWPORT, locale: 'de-DE', timezoneId: 'Europe/Berlin', ...(state ? { storageState: state } : {}) });

const hostOf = u => { try { return new URL(u).host; } catch (_) { return ''; } };

// ── Angeleitete Anmeldung ─────────────────────────────────
const logins = new Map();       // userId → { browser, context, page, email, password, filled, status, error, timer, onDone }

function touch(s) {
  clearTimeout(s.timer);
  s.timer = setTimeout(() => endLogin(s.uid, 'Zeit abgelaufen'), IDLE_MS);
}

async function endLogin(uid, reason) {
  const s = logins.get(uid);
  if (!s) return;
  logins.delete(uid);
  clearTimeout(s.timer); clearInterval(s.assist);
  if (reason && s.status !== 'done') { s.status = 'error'; s.error = reason; }
  if (s.status === 'error' && s.onError) { try { await s.onError(s.error); } catch (_) {} }
  try { await s.browser.close(); } catch (_) {}
}

// Trägt E-Mail und Passwort ein, sobald das jeweilige Feld sichtbar und leer ist (je Seite einmal)
async function assist(s) {
  if (s.busy || s.status !== 'running') return;
  s.busy = true;
  try {
    const p = s.page;
    const fill = async (selector, value, tag) => {
      const key = `${tag}@${p.url().split('?')[0]}`;
      if (!value || s.filled.has(key)) return false;
      const el = await p.$(selector);
      if (!el || !(await el.isVisible()) || (await el.inputValue()) !== '') return false;
      s.filled.add(key);
      await el.fill(value);
      await el.press('Enter');
      return true;
    };
    const url = p.url();
    if (url !== s.lastUrl) {
      s.lastUrl = url;
      if (await pageBlocked(p)) { s.status = 'error'; s.error = blockedError(); return endLogin(s.uid); }
    }
    if (!(await fill('input[name="username"], input[type="email"]', s.email, 'email')))
      await fill('input[name="password"], input[type="password"]', s.password, 'password');
    // Angemeldet? Wieder auf Kleinanzeigen und die Nachrichten-Seite lässt sich ohne Umleitung abrufen.
    // Nur einmal je neuer Adresse und höchstens alle 5 s prüfen – vorher lief hier alle 0,7 s eine Anfrage.
    if (hostOf(url) === hostOf(KA_BASE()) && !url.includes(LOGIN_PATH()) && s.checkedUrl !== url && Date.now() - (s.checkedAt || 0) > 5000) {
      s.checkedUrl = url; s.checkedAt = Date.now();
      const ok = await p.evaluate(async path => {
        try { const r = await fetch(path, { redirect: 'manual', credentials: 'include' }); return r.status === 200; } catch (_) { return false; }
      }, MESSAGES_PATH()).catch(() => false);
      if (ok) {
        s.status = 'done';
        const state = await s.context.storageState();
        await s.onDone(JSON.stringify(state));
        endLogin(s.uid);
      }
    }
  } catch (e) {
    if (!/Target closed|has been closed/.test(e.message)) console.warn('[Kleinanzeigen] Anmeldung:', e.message);
  } finally { s.busy = false; }
}

async function startLogin(uid, { email, password, onDone, onError }) {
  await endLogin(uid);
  checkBlocked();
  const browser = await launch();
  const context = await browser.newContext(contextOptions());
  const page = await context.newPage();
  const s = { uid, browser, context, page, email, password, filled: new Set(), status: 'running', error: '', onDone, onError, busy: false };
  logins.set(uid, s);
  touch(s);
  page.goto(KA_BASE() + LOGIN_PATH(), { timeout: 30000 }).catch(e => { s.status = 'error'; s.error = `Seite lädt nicht: ${e.message}`; });
  s.assist = setInterval(() => assist(s), 700);
  return { status: s.status };
}

function loginState(uid) {
  const s = logins.get(uid);
  if (!s) return { status: 'none' };
  let url = '';
  try { url = s.page.url(); } catch (_) {}
  return { status: s.status, error: s.error, host: hostOf(url), viewport: VIEWPORT };
}

async function screenshot(uid) {
  const s = logins.get(uid);
  if (!s || s.status !== 'running') return null;
  touch(s);
  return s.page.screenshot({ type: 'jpeg', quality: 60 });
}

// Eingaben des Vermieters an die Seite weitergeben: Klick (Seiten-Koordinaten), Text, Taste
async function input(uid, ev) {
  const s = logins.get(uid);
  if (!s || s.status !== 'running') throw new Error('Keine laufende Anmeldung');
  touch(s);
  const k = s.page.keyboard;
  if (ev.type === 'click') {
    const x = Math.max(0, Math.min(VIEWPORT.width, Number(ev.x))), y = Math.max(0, Math.min(VIEWPORT.height, Number(ev.y)));
    await s.page.mouse.click(x, y);
  } else if (ev.type === 'type') {
    await k.type(String(ev.text || '').slice(0, 200), { delay: 30 });
  } else if (ev.type === 'key') {
    if (!['Enter', 'Tab', 'Backspace', 'Escape', 'ArrowDown', 'ArrowUp', 'Space'].includes(ev.key)) throw new Error('Unbekannte Taste');
    await k.press(ev.key === 'Space' ? ' ' : ev.key);
  } else if (ev.type === 'scroll') {
    await s.page.mouse.wheel(0, Math.max(-800, Math.min(800, Number(ev.dy) || 0)));
  } else throw new Error('Unbekannte Eingabe');
}

// ── Diagnose: Aufbau der Nachrichten-Schnittstellen ───────
// Wert → Typ, Objekt → { Schlüssel: Aufbau }, Liste → [Aufbau des ersten Elements] + Länge
function shape(v, depth = 0) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return depth > 6 ? 'array' : { _list: v.length, _item: v.length ? shape(v[0], depth + 1) : null };
  if (typeof v === 'object') {
    if (depth > 6) return 'object';
    const o = {};
    for (const k of Object.keys(v).slice(0, 60)) o[k] = shape(v[k], depth + 1);
    return o;
  }
  return typeof v;
}
// Adresse ohne persönliche Teile: Zahlen-IDs → :id, E-Mails → :email, Query-Werte weg
function scrubUrl(u) {
  try {
    const url = new URL(u);
    // je Abschnitt: E-Mail → :email, reine Zahl ab 4 Stellen oder lange Kennung mit Ziffern → :id, sonst Ziffernfolgen ab 5 → :id
    const path = url.pathname.split('/').map(seg =>
      /@/.test(seg) ? ':email'
      : /^\d{4,}$/.test(seg) || (seg.length >= 12 && /\d/.test(seg) && /^[\w-]+$/.test(seg)) ? ':id'
      : seg.replace(/\d{5,}/g, ':id')).join('/');
    const params = [...url.searchParams.keys()].join('&');
    return `${url.host}${path}${params ? '?' + params : ''}`;
  } catch (_) { return '?'; }
}

async function diagnose(state) {
  checkBlocked();
  const browser = await launch();
  try {
    const context = await browser.newContext(contextOptions(JSON.parse(state)));
    const page = await context.newPage();
    const baseDomain = hostOf(KA_BASE()).split('.').slice(-2).join('.');
    const responses = [];
    page.on('response', async r => {
      try {
        const ct = r.headers()['content-type'] || '';
        if (!/json/.test(ct) || !hostOf(r.url()).endsWith(baseDomain) || responses.length >= 40) return;
        const body = await r.json().catch(() => undefined);
        responses.push({ method: r.request().method(), url: scrubUrl(r.url()), status: r.status(), shape: body === undefined ? 'kein JSON' : shape(body) });
      } catch (_) {}
    });
    await page.goto(KA_BASE() + MESSAGES_PATH(), { timeout: 30000, waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    if (await pageBlocked(page)) throw new Error(blockedError());
    const loggedOut = hostOf(page.url()) !== hostOf(KA_BASE()) || page.url().includes(LOGIN_PATH());
    // Hinweise zum Seitenaufbau: Klassen/IDs/test-ids mit Bezug zu Unterhaltungen (nur Namen)
    const domHints = loggedOut ? [] : await page.evaluate(() => {
      const names = new Set();
      document.querySelectorAll('[class],[id],[data-testid]').forEach(el => {
        const all = [el.id, el.getAttribute('data-testid'), ...(el.className && el.className.baseVal === undefined ? String(el.className).split(/\s+/) : [])];
        all.filter(Boolean).filter(n => /conversation|message|chat|nachricht|inbox|thread/i.test(n)).forEach(n => names.add(n.slice(0, 60)));
      });
      return [...names].slice(0, 80);
    }).catch(() => []);
    // eine Unterhaltung öffnen, damit auch deren Abruf sichtbar wird
    if (!loggedOut) {
      let first = null;
      for (const sel of ['a[href*="conversation"]', 'a[href*="nachrichten"][href*="="]', '[data-testid*="conversation"] a', '[data-testid*="conversation-item"]', '[class*="conversation"] a']) {
        first = await page.$(sel);
        if (first && await first.isVisible()) break;
        first = null;
      }
      if (first) {
        // Seitenwechsel oder Nachladen ohne Seitenwechsel – beides abwarten
        await first.click().catch(() => {});
        await page.waitForTimeout(1500);
        await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      }
    }
    const fresh = loggedOut ? null : JSON.stringify(await context.storageState());
    return { loggedOut, page: scrubUrl(page.url()), responses, domHints, state: fresh };
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = { startLogin, loginState, screenshot, input, endLogin, diagnose, chromiumPath, shape, scrubUrl, VIEWPORT };
