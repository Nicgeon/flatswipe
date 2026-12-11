/*
 * Flatswipe – Brücke zwischen der Kleinanzeigen-Seite (capture-main.js) und der Erweiterung.
 * Gibt Aufzeichnungen nur weiter, wenn im Erweiterungs-Menü "Aufzeichnen" an ist.
 * Sammelt dazu Namen von Seitenelementen rund um den Chat (nur class/id/data-testid, keine Texte).
 */
(() => {
  const ext = globalThis.browser || globalThis.chrome;
  let recording = null;            // null = noch nicht gelesen → Meldungen so lange zurückhalten
  let held = [];
  const PAT = /conversation|message|chat|nachricht|inbox|thread|reply|antwort|send|senden|textarea|composer/i;
  const keyOk = k => (/@|\d{5,}|^[0-9a-f-]{12,}$/i.test(k) ? null : String(k).slice(0, 60));
  const page = () => location.pathname + (location.search ? '?' + [...new URLSearchParams(location.search).keys()].join('&') : '');
  const toExt = msg => { try { ext.runtime.sendMessage(msg).catch(() => {}); } catch (_) {} };

  function setRecording(on) {
    const was = recording;
    recording = !!on;
    if (recording) {
      held.forEach(toExt);
      if (was === false) window.postMessage({ __flatswipe: 'replay' }, location.origin);   // erst jetzt eingeschaltet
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
