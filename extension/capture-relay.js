/*
 * Flatswipe – Brücke zwischen der Kleinanzeigen-Seite (capture-main.js) und der Erweiterung.
 * Gibt Aufzeichnungen nur weiter, wenn im Erweiterungs-Menü "Diagnose aufzeichnen" an ist.
 * Sammelt dazu Namen von Seitenelementen rund um den Chat (nur class/id/data-testid, keine Texte).
 */
(() => {
  const ext = globalThis.browser || globalThis.chrome;
  let recording = false;
  const PAT = /conversation|message|chat|nachricht|inbox|thread|reply|antwort|send|senden|textarea|composer/i;
  const keyOk = k => (/@|\d{5,}|^[0-9a-f-]{12,}$/i.test(k) ? null : String(k).slice(0, 60));

  ext.storage.local.get('recording').then(s => { recording = !!s.recording; if (recording) domSoon(); });
  ext.storage.onChanged.addListener(ch => { if (ch.recording) { recording = !!ch.recording.newValue; if (recording) domSoon(); } });

  window.addEventListener('message', e => {
    if (!recording || e.source !== window || !e.data || e.data.__flatswipe !== 'cap') return;
    ext.runtime.sendMessage({ type: 'capture', cap: e.data.cap, page: location.pathname + (location.search ? '?' + [...new URLSearchParams(location.search).keys()].join('&') : '') }).catch(() => {});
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
    ext.runtime.sendMessage({ type: 'dom', names: [...names].slice(0, 80) }).catch(() => {});
  }
  // Seite lädt Inhalte nach (Unterhaltung geöffnet) → Seitenaufbau erneut erfassen
  new MutationObserver(() => { if (recording) domSoon(); }).observe(document.documentElement, { childList: true, subtree: true });
})();
