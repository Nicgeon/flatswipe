/*
 * Flatswipe – auf der Kleinanzeigen-Nachrichtenseite, getrennt von den Skripten der Seite.
 * Liest nur mit und verändert an der Seite nichts:
 * - Ladeliste des Browsers (welche Adressen die Seite abgerufen hat, ohne IDs und Inhalte)
 * - Namen von Seitenelementen rund um den Chat (nur class/id/data-testid, keine Texte)
 * - leitet weiter, was capture-main.js meldet (das läuft nur, solange "Aufzeichnen" an ist)
 * Weitergegeben wird nur, solange im Erweiterungs-Menü "Aufzeichnen" an ist.
 */
(() => {
  const ext = globalThis.browser || globalThis.chrome;
  let recording = null;            // null = noch nicht gelesen → Meldungen so lange zurückhalten
  let held = [];
  const PAT = /conversation|message|chat|nachricht|inbox|thread|reply|antwort|send|senden|textarea|composer/i;
  const keyOk = k => (/@|\d{5,}|^[0-9a-f-]{12,}$/i.test(k) ? null : String(k).slice(0, 60));
  // Firefox: Iteratoren von URLSearchParams lassen sich hier nicht mit [...] durchlaufen → forEach
  const paramNames = sp => { const out = []; sp.forEach((_, k) => out.push(k)); return out; };
  const page = () => { try { return location.pathname + (location.search ? '?' + paramNames(new URLSearchParams(location.search)).join('&') : ''); } catch (_) { return location.pathname; } };
  const toExt = msg => { try { ext.runtime.sendMessage(msg).catch(() => {}); } catch (_) {} };

  // Ladeliste – gleiche Bereinigung wie in capture-main.js
  const SKIP = /\.(js|mjs|css|png|jpe?g|gif|webp|svg|woff2?|ttf|ico|map)(\?|$)/i;
  const qKey = k => (/@|\d{5,}|^[0-9a-f-]{12,}$/i.test(k) ? ':key' : String(k).slice(0, 60));
  function scrubUrl(u) {
    try {
      const url = new URL(u, location.href);
      // Kennungen: lange Zahlen oder längere Zeichenfolgen mit Ziffern (auch mit ":" wie "k7m:4npqrs:8tuv9wx1")
      const idSeg = seg => /\d{4,}/.test(seg) || (/\d/.test(seg) && seg.length >= 8 && /^[\w:.~-]+$/.test(seg) && !/\.(json|html?)$/i.test(seg));
      const path = url.pathname.split('/').map(seg => (/@/.test(seg) ? ':email' : idSeg(decodeURIComponent(seg)) ? ':id' : seg)).join('/');
      const keys = paramNames(url.searchParams).map(qKey);
      return `${url.origin}${path}${keys.length ? '?' + keys.join('&') : ''}`;
    } catch (_) { return '?'; }
  }
  const RES_TYPES = /^(fetch|xmlhttprequest|beacon)$/;
  const loaded = new Map();                   // Adresse → Art (pro Seite nur einmal)
  const resEntry = e => {
    if (!RES_TYPES.test(e.initiatorType) || SKIP.test(e.name)) return;
    const url = scrubUrl(e.name), key = e.initiatorType + ' ' + url;
    if (loaded.has(key)) return;
    loaded.set(key, { kind: 'res', method: e.initiatorType, url, status: e.responseStatus || 0, reqHeaders: [], reqType: '', req: 'leer', resType: '', res: 'leer' });
    if (recording) { toExt({ type: 'capture', cap: loaded.get(key), page: page() }); sendLoadStats(); }
  };
  const sendLoadStats = () => {
    let sw = 0; try { sw = navigator.serviceWorker && navigator.serviceWorker.controller ? 1 : 0; } catch (_) {}
    toExt({ type: 'stats', stats: { geladen: loaded.size, service_worker: sw }, page: page() });
  };
  try { new PerformanceObserver(l => l.getEntries().forEach(resEntry)).observe({ type: 'resource', buffered: true }); } catch (_) {}

  function setRecording(on) {
    recording = !!on;
    if (recording) {
      held.forEach(toExt);
      for (const cap of loaded.values()) toExt({ type: 'capture', cap, page: page() });   // bisher Geladenes nachreichen
      sendLoadStats();
      domSoon();
    }
    held = [];
  }
  ext.storage.local.get('recording').then(s => setRecording(s.recording), () => setRecording(false));
  ext.storage.onChanged.addListener(ch => { if (ch.recording) setRecording(ch.recording.newValue); });

  window.addEventListener('message', e => {
    if (e.source !== window || !e.data) return;
    const kind = e.data.__flatswipe;
    if (kind !== 'cap' && kind !== 'stats') return;
    let data;
    try { data = JSON.parse(String(e.data.json)); } catch (_) { return; }
    const msg = kind === 'cap' ? { type: 'capture', cap: data, page: page() } : { type: 'stats', stats: data, page: page() };
    if (recording) toExt(msg);
    else if (recording === null && held.length < 300) held.push(msg);
  });

  let domTimer = null;
  function domSoon() { clearTimeout(domTimer); domTimer = setTimeout(sendDom, 2500); }
  function sendDom() {
    if (!recording || !document.body) return;
    const names = new Set();
    document.querySelectorAll('[class],[id],[data-testid]').forEach(el => {
      const all = [el.id, el.getAttribute('data-testid'), ...(typeof el.className === 'string' ? el.className.split(/\s+/) : [])];
      for (const n of all) if (n && PAT.test(n)) { const k = keyOk(n); if (k) names.add(k); }
    });
    toExt({ type: 'dom', names: [...names].slice(0, 80), page: page() });
  }
  // Seite lädt Inhalte nach (Unterhaltung geöffnet) → Seitenaufbau erneut erfassen
  const watch = () => new MutationObserver(() => { if (recording) domSoon(); }).observe(document.documentElement, { childList: true, subtree: true });
  if (document.documentElement) watch(); else document.addEventListener('DOMContentLoaded', watch, { once: true });
})();
