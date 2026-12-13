/*
 * Flatswipe für Vermieter – Hintergrund.
 * - Koppeln: Kopplungsschlüssel aus Flatswipe (Adresse + Einmal-Code) → Geräte-Token
 * - alle 5 Minuten bei Flatswipe melden (Status, wartende Antworten als Zahl am Symbol);
 *   Abholen und Senden über Kleinanzeigen folgt, sobald die Diagnose ausgewertet ist
 * - Diagnose: Aufbau der Anfragen der Nachrichtenseite sammeln und auf Knopfdruck an Flatswipe senden
 * Gespeichert wird nur lokal in der Erweiterung: Flatswipe-Adresse, Token, Einstellungen, Diagnose.
 */
const ext = globalThis.browser || globalThis.chrome;
const VERSION = ext.runtime.getManifest().version;
const ALARM = 'flatswipe-sync';
const MAX_CAPTURES = 150;
const CAPS = [];          // was diese Version kann: 'sync' (abholen), 'send' (senden) – kommt mit dem Kleinanzeigen-Adapter

const get = keys => ext.storage.local.get(keys);
const set = obj => ext.storage.local.set(obj);

async function api(method, path, body) {
  const { server, token } = await get(['server', 'token']);
  if (!server || !token) throw new Error('Nicht gekoppelt');
  const r = await fetch(server + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Flatswipe-Ext': VERSION, 'X-Flatswipe-Caps': CAPS.join(',') },
                                         body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { await set({ token: null, paired: false, lastError: j.error || 'Nicht mehr gekoppelt' }); setBadge(''); }
  if (!r.ok) throw new Error(j.error || `Flatswipe antwortet mit ${r.status}`);
  return j;
}

function setBadge(text, color = '#c9a227') {
  try { ext.action.setBadgeText({ text: String(text || '') }); ext.action.setBadgeBackgroundColor({ color }); } catch (_) {}
}

// Kopplungsschlüssel: "https://flatswipe.example.de/#koppeln=ABCD-EFGH" (oder Adresse und Code getrennt)
function parseKey(key, codeAlone) {
  const m = /^(https?:\/\/[^\s#/]+(?:\/[^\s#]*)?)#koppeln=([A-Za-z0-9-]{8,9})\s*$/.exec(String(key || '').trim());
  if (m) return { server: m[1].replace(/\/+$/, ''), code: m[2] };
  const u = String(key || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/\S+$/.test(u) && codeAlone) return { server: u, code: String(codeAlone).trim() };
  return null;
}

async function pair({ key, code, name }) {
  const p = parseKey(key, code);
  if (!p) throw new Error('Bitte den Kopplungsschlüssel aus Flatswipe einfügen (Vermieten → Interessenten → Erweiterung koppeln)');
  const r = await fetch(p.server + '/api/ext/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                                       body: JSON.stringify({ code: p.code, name: String(name || '').slice(0, 60) || 'Browser', version: VERSION, caps: CAPS }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.token) throw new Error(j.error || `Flatswipe unter ${p.server} antwortet nicht wie erwartet (${r.status})`);
  await set({ server: p.server, token: j.token, user: j.user, paired: true, lastError: '', interval: j.interval_min || 5 });
  await schedule();
  await tick();
  return { user: j.user, server: p.server };
}

async function unpair() {
  await api('POST', '/api/ext/unpair').catch(() => {});
  await set({ token: null, paired: false, user: '', status: null, recording: false });
  await ext.alarms.clear(ALARM);
  setBadge('');
}

async function schedule() {
  const { interval = 5 } = await get('interval');
  await ext.alarms.create(ALARM, { periodInMinutes: Math.max(1, interval), delayInMinutes: 0.1 });
}

// Regelmäßiger Lauf: bei Flatswipe melden. (Abholen/Senden kommt hier dazu.)
async function tick() {
  const { token } = await get('token');
  if (!token) return;
  try {
    const s = await api('GET', '/api/ext/status');
    await set({ status: { user: s.user, outbox: s.outbox, last_sync: s.last_sync, checked: new Date().toISOString() }, lastError: '' });
    setBadge(s.outbox ? s.outbox : '');
  } catch (e) {
    await set({ lastError: e.message });
    setBadge('!', '#d04848');
  }
}

// ── Diagnose ──
const capKey = c => `${c.kind} ${c.method} ${c.url}`;
const isKa = url => /^https:\/\/([a-z0-9-]+\.)*kleinanzeigen\.de(\/|$)/.test(String(url));

async function addPage(page) {
  if (!page) return;
  const { pages = [] } = await get('pages');
  if (!pages.includes(page) && pages.length < 20) { pages.push(page); await set({ pages }); }
}

async function addCapture(cap, page) {
  if (!cap || typeof cap !== 'object') return;
  const { captures = [] } = await get('captures');
  if (cap.kind === 'res') {
    // aus der Ladeliste: nur, wenn dieselbe Adresse nicht schon genauer (fetch/xhr) aufgezeichnet ist
    if (captures.some(c => c.url === cap.url && c.kind !== 'res')) return addPage(page);
  } else {
    const i = captures.findIndex(c => c.kind === 'res' && c.url === cap.url);
    if (i >= 0) captures.splice(i, 1);
  }
  const old = captures.find(c => capKey(c) === capKey(cap));
  if (old) {
    old.count = (old.count || 1) + 1;
    if (old.res === 'leer' || old.res === 'unbekannt') old.res = cap.res;
    old.values = { ...(old.values || {}), ...(cap.values || {}) };
    old.resHeaders = [...new Set([...(old.resHeaders || []), ...(cap.resHeaders || [])])].slice(0, 40);
    if (!old.auth && cap.auth) old.auth = cap.auth;
  }
  else if (captures.length < MAX_CAPTURES || isKa(cap.url)) {
    if (captures.length >= MAX_CAPTURES) { const j = captures.findIndex(c => !isKa(c.url)); if (j < 0) return addPage(page); captures.splice(j, 1); }
    captures.push({ ...cap, count: 1 });
  }
  await set({ captures });
  await addPage(page);
}

// Zähler je Seite (höchster Stand), zusammengezählt über alle Seiten
async function addStats(stats, page) {
  if (!stats || typeof stats !== 'object') return;
  const { statsByPage = {} } = await get('statsByPage');
  const key = page || '?';
  const cur = statsByPage[key] || {};
  for (const [k, v] of Object.entries(stats)) if (Number.isFinite(v)) cur[k] = Math.max(cur[k] || 0, v);
  statsByPage[key] = cur;
  await set({ statsByPage });
  await addPage(page);
}

function sumStats(byPage) {
  const out = {};
  for (const st of Object.values(byPage || {})) for (const [k, v] of Object.entries(st)) out[k] = (out[k] || 0) + v;
  return out;
}

async function sendDiagnose() {
  const { captures = [], pages = [], dom = [], statsByPage = {} } = await get(['captures', 'pages', 'dom', 'statsByPage']);
  const sorted = [...captures].sort((a, b) => (isKa(b.url) - isKa(a.url)) || ((b.kind !== 'res') - (a.kind !== 'res')));
  const r = await api('POST', '/api/ext/diagnose', { version: VERSION, captures: sorted, pages, dom, stats: sumStats(statsByPage) });
  await set({ diagnoseSent: new Date().toISOString(), diagnoseCount: r.captures, recording: false, captures: [], pages: [], dom: [], statsByPage: {} });
  return r;
}

// Mitlauschen in der Seite (capture-main.js) nur, solange "Aufzeichnen" an ist –
// sonst bleibt die Kleinanzeigen-Seite unverändert. Wirkt ab dem nächsten Laden der Seite.
const MAIN_ID = 'flatswipe-capture';
async function syncCapture() {
  const { recording } = await get('recording');
  try {
    const have = await ext.scripting.getRegisteredContentScripts({ ids: [MAIN_ID] });
    if (recording && !have.length) {
      await ext.scripting.registerContentScripts([{ id: MAIN_ID, matches: ['https://www.kleinanzeigen.de/m-nachrichten*'], js: ['capture-main.js'],
                                                    runAt: 'document_start', world: 'MAIN', persistAcrossSessions: false }]);
    } else if (!recording && have.length) {
      await ext.scripting.unregisterContentScripts({ ids: [MAIN_ID] });
    }
  } catch (e) { await set({ lastError: 'Aufzeichnen: ' + e.message }); }
}

// Aufzeichnungen kommen schnell hintereinander – nacheinander speichern, sonst gehen welche verloren
let queue = Promise.resolve();
const serial = fn => (queue = queue.then(fn, fn));

ext.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const run = async () => {
    switch (msg && msg.type) {
      case 'capture': return serial(() => addCapture(msg.cap, msg.page));
      case 'stats': return serial(() => addStats(msg.stats, msg.page));
      case 'dom': return serial(async () => { const { dom = [] } = await get('dom'); await set({ dom: [...new Set([...dom, ...(msg.names || [])])].slice(0, 80) }); await addPage(msg.page); });
      case 'pair': return pair(msg);
      case 'unpair': return unpair();
      case 'tick': return tick();
      case 'sendDiagnose': return sendDiagnose();
      case 'clearDiagnose': return set({ captures: [], pages: [], dom: [], statsByPage: {} });
      default: return null;
    }
  };
  run().then(result => sendResponse({ ok: true, result }), e => sendResponse({ ok: false, error: e.message }));
  return true;
});

ext.storage.onChanged.addListener(ch => { if (ch.recording) serial(syncCapture); });
serial(syncCapture);

ext.alarms.onAlarm.addListener(a => { if (a.name === ALARM) tick(); });
ext.runtime.onStartup && ext.runtime.onStartup.addListener(() => { schedule(); });
ext.runtime.onInstalled.addListener(() => { get('token').then(({ token }) => token && schedule()); });
