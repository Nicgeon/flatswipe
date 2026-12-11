/*
 * Flatswipe – Diagnose auf der Kleinanzeigen-Nachrichtenseite (läuft in der Seite selbst).
 * Schaut nur zu, welche Anfragen die Seite ohnehin macht, und gibt davon NUR den Aufbau weiter:
 * Adresse ohne IDs und ohne Werte, Namen der Kopfzeilen, Feldnamen und Typen. Keine Inhalte.
 * Ob überhaupt aufgezeichnet wird, entscheidet capture-relay.js (Schalter im Erweiterungs-Menü).
 * Verändert keine Anfrage und schickt selbst nichts an Kleinanzeigen.
 */
(() => {
  if (window.__flatswipeCapture) return;
  window.__flatswipeCapture = true;

  const SKIP = /\.(js|mjs|css|png|jpe?g|gif|webp|svg|woff2?|ttf|ico|map)(\?|$)/i;
  const keyOk = k => (/@|\d{5,}|^[0-9a-f-]{12,}$/i.test(k) ? ':key' : String(k).slice(0, 60));
  function shape(v, depth = 0) {
    if (depth > 6) return '…';
    if (v === null) return 'null';
    if (Array.isArray(v)) return v.length ? { _list: v.length, _item: shape(v[0], depth + 1) } : { _list: 0 };
    if (typeof v === 'object') { const o = {}; for (const k of Object.keys(v).slice(0, 60)) o[keyOk(k)] = shape(v[k], depth + 1); return o; }
    return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? typeof v : 'unbekannt';
  }
  function scrubUrl(u) {
    try {
      const url = new URL(u, location.href);
      const path = url.pathname.split('/').map(seg => (/@/.test(seg) ? ':email' : /\d{4,}|^[0-9a-z_-]{16,}$/i.test(seg) && /\d/.test(seg) ? ':id' : seg.replace(/\d{5,}/g, ':id'))).join('/');
      const keys = [...url.searchParams.keys()].map(keyOk);
      return `${url.origin}${path}${keys.length ? '?' + keys.join('&') : ''}`;
    } catch (_) { return '?'; }
  }
  function bodyShape(body) {
    try {
      if (body == null) return ['', 'leer'];
      if (typeof body === 'string') {
        try { return ['json', shape(JSON.parse(body))]; } catch (_) {}
        if (/^[^=&\s]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(body)) { const o = {}; for (const k of new URLSearchParams(body).keys()) o[keyOk(k)] = 'string'; return ['form', o]; }
        return ['text', 'Text'];
      }
      if (body instanceof URLSearchParams || body instanceof FormData) { const o = {}; for (const k of body.keys()) o[keyOk(k)] = 'string'; return ['form', o]; }
      return [Object.prototype.toString.call(body).slice(8, -1), 'unbekannt'];
    } catch (_) { return ['', 'unbekannt']; }
  }
  function headerNames(h) {
    try {
      if (!h) return [];
      if (h instanceof Headers) return [...h.keys()];
      if (Array.isArray(h)) return h.map(x => x[0]);
      return Object.keys(h);
    } catch (_) { return []; }
  }
  // als Text weitergeben: Firefox reicht Objekte aus der Seite nicht zuverlässig an die Erweiterung durch
  const post = cap => { try { window.postMessage({ __flatswipe: 'cap', json: JSON.stringify(cap) }, location.origin); } catch (_) {} };
  // Zähler (nur Zahlen) – zeigen in der Diagnose, ob dieses Skript lief und was es gesehen hat
  const stats = { aktiv: 1, fetch: 0, xhr: 0, ws: 0, geladen: 0, uebersprungen: 0, adresse_als_objekt: 0, worker: 0, service_worker: 0 };
  let statsSent = '';
  const postStats = force => { try { const j = JSON.stringify(stats); if (force || j !== statsSent) { statsSent = j; window.postMessage({ __flatswipe: 'stats', json: j }, location.origin); } } catch (_) {} };
  setInterval(postStats, 3000);
  const urlOf = input => {
    try {
      if (typeof input === 'string') return input;
      stats.adresse_als_objekt++;
      if (input instanceof URL) return input.href;
      if (input && typeof input.url === 'string') return input.url;       // Request
      return String(input || '');
    } catch (_) { return ''; }
  };
  async function resShape(contentType, readText) {
    if (!/json/i.test(contentType || '')) return [String(contentType || '').split(';')[0], 'kein JSON'];
    try { return ['json', shape(JSON.parse(await readText()))]; } catch (_) { return ['json', 'unbekannt']; }
  }

  // fetch
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const p = origFetch.apply(this, arguments);
    try {
      stats.fetch++;
      const url = urlOf(input);
      if (!url || SKIP.test(url)) stats.uebersprungen++;
      else {
        const method = (init && init.method) || (input && input.method) || 'GET';
        const [reqType, req] = bodyShape(init && init.body);
        const reqHeaders = headerNames((init && init.headers) || (input && input.headers));
        p.then(async r => {
          const [resType, res] = await resShape(r.headers.get('content-type'), () => r.clone().text());
          post({ kind: 'fetch', method, url: scrubUrl(url), status: r.status, reqHeaders, reqType, req, resType, res });
        }).catch(() => {});
      }
    } catch (_) {}
    return p;
  };

  // XMLHttpRequest
  const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send, XH = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url) { try { this.__fs = { method, url: String(url), headers: [] }; } catch (_) {} return XO.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (name) { try { this.__fs && this.__fs.headers.push(name); } catch (_) {} return XH.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (body) {
    try {
      const fs = this.__fs;
      stats.xhr++;
      if (!fs || SKIP.test(fs.url)) stats.uebersprungen++;
      else {
        const [reqType, req] = bodyShape(body);
        this.addEventListener('loadend', async () => {
          try {
            const text = this.responseType === '' || this.responseType === 'text' ? this.responseText : this.responseType === 'json' ? JSON.stringify(this.response) : '';
            const [resType, res] = await resShape(this.getResponseHeader('content-type'), async () => text);
            post({ kind: 'xhr', method: fs.method, url: scrubUrl(fs.url), status: this.status, reqHeaders: fs.headers, reqType, req, resType, res });
          } catch (_) {}
        });
      }
    } catch (_) {}
    return XS.apply(this, arguments);
  };

  // WebSocket (falls der Chat live darüber läuft): nur Adresse und Aufbau der ersten Nachrichten
  const WS = window.WebSocket;
  if (WS) {
    window.WebSocket = function (url, protocols) {
      const ws = protocols === undefined ? new WS(url) : new WS(url, protocols);
      stats.ws++;
      try {
        let n = 0;
        const rec = (dir, data) => {
          if (n++ > 20) return;
          if (typeof data !== 'string') { post({ kind: 'ws', method: dir, url: scrubUrl(url), status: 0, reqHeaders: [], reqType: '', req: 'leer', resType: 'ws', res: 'binär' }); return; }
          let res = 'Text'; try { res = shape(JSON.parse(data)); } catch (_) {}
          post({ kind: 'ws', method: dir, url: scrubUrl(url), status: 0, reqHeaders: [], reqType: '', req: 'leer', resType: 'ws', res });
        };
        ws.addEventListener('message', e => rec('WS-IN', e.data));
        const send = ws.send;
        ws.send = function (data) { rec('WS-OUT', data); return send.apply(this, arguments); };
      } catch (_) {}
      return ws;
    };
    window.WebSocket.prototype = WS.prototype;
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  }

  // Worker: Anfragen darin sehen wir nicht – aber zählen, dass es sie gibt
  for (const name of ['Worker', 'SharedWorker']) {
    const W = window[name];
    if (!W) continue;
    window[name] = function () { stats.worker++; return new W(...arguments); };
    window[name].prototype = W.prototype;
  }
  try { if (navigator.serviceWorker && navigator.serviceWorker.controller) stats.service_worker = 1; } catch (_) {}

  // Ladeliste des Browsers: erfasst auch Anfragen, die an den Umleitungen oben vorbeigehen
  // (nur Adresse ohne IDs und Art der Anfrage, keine Inhalte)
  const RES_TYPES = /^(fetch|xmlhttprequest|beacon)$/;
  const resEntry = e => {
    if (!RES_TYPES.test(e.initiatorType) || SKIP.test(e.name)) return;
    stats.geladen++;
    post({ kind: 'res', method: e.initiatorType, url: scrubUrl(e.name), status: e.responseStatus || 0, reqHeaders: [], reqType: '', req: 'leer', resType: '', res: 'leer' });
  };
  try { new PerformanceObserver(l => l.getEntries().forEach(resEntry)).observe({ type: 'resource', buffered: true }); } catch (_) {}

  // Aufzeichnen wurde erst später eingeschaltet → bisher Geladenes und Zähler noch einmal schicken
  window.addEventListener('message', e => {
    if (e.source !== window || !e.data || e.data.__flatswipe !== 'replay') return;
    try { stats.geladen = 0; performance.getEntriesByType('resource').forEach(resEntry); } catch (_) {}
    postStats(true);
  });
  postStats(true);
})();
