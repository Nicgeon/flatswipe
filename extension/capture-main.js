/*
 * Flatswipe – Diagnose auf der Kleinanzeigen-Nachrichtenseite (läuft in der Seite selbst).
 * Schaut nur zu, welche Anfragen die Seite ohnehin macht, und gibt davon NUR den Aufbau weiter:
 * Adresse ohne IDs und ohne Werte, Namen der Kopfzeilen, Feldnamen und Typen. Keine Inhalte.
 * Wird NUR eingesetzt, solange im Erweiterungs-Menü "Aufzeichnen" an ist (background.js meldet es
 * dann an) – sonst bleibt die Kleinanzeigen-Seite völlig unverändert.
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
      // Kennungen: lange Zahlen oder längere Zeichenfolgen mit Ziffern (auch mit ":" wie "k7m:4npqrs:8tuv9wx1")
      const idSeg = seg => /\d{4,}/.test(seg) || (/\d/.test(seg) && seg.length >= 8 && /^[\w:.~-]+$/.test(seg) && !/\.(json|html?)$/i.test(seg));
      const path = url.pathname.split('/').map(seg => (/@/.test(seg) ? ':email' : idSeg(decodeURIComponent(seg)) ? ':id' : seg)).join('/');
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
  function headerPairs(h) {
    try {
      if (!h) return [];
      if (h instanceof Headers) return [...h.entries()];
      if (Array.isArray(h)) return h.map(x => [x[0], x[1]]);
      return Object.keys(h).map(k => [k, h[k]]);
    } catch (_) { return []; }
  }
  // Werte nur für diese harmlosen Angaben (Kennung des Web-Clients, Formate, Seiten-/Schalter-Parameter) –
  // und nur, wenn sie wie eine Einstellung aussehen (keine langen Zahlen, kein @)
  const VALUE_KEYS = /^(x-ecg-user-agent|accept|content-type|x-requested-with|page|size|include|contentWarnings|warnPhoneNumber|warnEmail|warnBankDetails|v|action|source)$/i;
  const safeValue = v => (typeof v === 'string' && /^[A-Za-z0-9._,:\/ ;=+-]{1,80}$/.test(v) && !/\d{5,}/.test(v) ? v : null);
  // Anmelde-Kopfzeile: nur Art und Form, niemals der Wert
  const authInfo = v => {
    const m = /^(\S+)\s+(\S+)$/.exec(String(v || ''));
    const tok = m ? m[2] : String(v || '');
    return { scheme: m ? m[1].slice(0, 12) : '', shape: /^[\w-]+\.[\w-]+\.[\w-]+$/.test(tok) ? 'jwt' : 'opaque', len: Math.round(tok.length / 50) * 50 };
  };
  function headerInfo(h, extra) {
    const names = [], values = {}; let auth = null;
    for (const [k, v] of headerPairs(h)) {
      names.push(k);
      if (/^authorization$/i.test(k)) auth = authInfo(v);
      else if (VALUE_KEYS.test(k) && safeValue(v)) values[k.toLowerCase()] = safeValue(v);
    }
    return { reqHeaders: names, auth, values: Object.assign(values, extra) };
  }
  function queryValues(u) {
    const out = {};
    try { new URL(u, location.href).searchParams.forEach((v, k) => { if (VALUE_KEYS.test(k) && safeValue(v)) out['?' + k] = safeValue(v); }); } catch (_) {}
    return out;
  }
  const isKa = u => { try { return /(^|\.)kleinanzeigen\.de$/.test(new URL(u, location.href).hostname); } catch (_) { return false; } };
  const resHeaderNames = (h, url) => { try { return isKa(url) ? [...h.keys()] : []; } catch (_) { return []; } };
  const xhrHeaderNames = (x, url) => { try { return isKa(url) ? x.getAllResponseHeaders().trim().split(/\r?\n/).map(l => l.split(':')[0].trim().toLowerCase()).filter(Boolean) : []; } catch (_) { return []; } };
  // als Text weitergeben: Firefox reicht Objekte aus der Seite nicht zuverlässig an die Erweiterung durch
  const post = cap => { try { window.postMessage({ __flatswipe: 'cap', json: JSON.stringify(cap) }, location.origin); } catch (_) {} };
  // Zähler (nur Zahlen) – zeigen in der Diagnose, ob dieses Skript lief und was es gesehen hat
  const stats = { aktiv: 1, fetch: 0, xhr: 0, ws: 0, uebersprungen: 0, adresse_als_objekt: 0 };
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
        const hi = headerInfo((init && init.headers) || (input && input.headers), queryValues(url));
        const cred = (init && init.credentials) || (input && input.credentials) || '';
        p.then(async r => {
          const [resType, res] = await resShape(r.headers.get('content-type'), () => r.clone().text());
          post({ kind: 'fetch', method, url: scrubUrl(url), status: r.status, ...hi, credentials: cred, resHeaders: resHeaderNames(r.headers, url), reqType, req, resType, res });
        }).catch(() => {});
      }
    } catch (_) {}
    return p;
  };

  // XMLHttpRequest
  const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send, XH = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url) { try { this.__fs = { method, url: String(url), headers: [] }; } catch (_) {} return XO.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) { try { this.__fs && this.__fs.headers.push([name, value]); } catch (_) {} return XH.apply(this, arguments); };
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
            post({ kind: 'xhr', method: fs.method, url: scrubUrl(fs.url), status: this.status, ...headerInfo(fs.headers, queryValues(fs.url)),
                   credentials: this.withCredentials ? 'include' : '', resHeaders: xhrHeaderNames(this, fs.url), reqType, req, resType, res });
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

  // Namen der Cookies, die nach Anmeldung/Token aussehen (nur Namen, keine Werte)
  setTimeout(() => {
    try {
      const names = document.cookie.split(';').map(c => c.split('=')[0].trim()).filter(n => /token|auth|access|jwt|sess|csrf|xsrf/i.test(n));
      const o = {}; names.slice(0, 20).forEach(n => { o[n] = 'string'; });
      post({ kind: 'cookie', method: 'NAMES', url: location.origin, status: 0, reqHeaders: [], reqType: '', req: 'leer', resType: '', res: o });
    } catch (_) {}
  }, 1500);
  postStats(true);
})();
