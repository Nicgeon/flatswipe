/*
 * Flatswipe – Kleinanzeigen-Chat im Namen des angemeldeten Browsers.
 * Nutzt dieselben Aufrufe wie die Nachrichtenseite von Kleinanzeigen (aus der Diagnose):
 *   Zugang:        GET  www.kleinanzeigen.de/messagebox-api/view   → eigene Nutzer-Nummer
 *                  GET  www.kleinanzeigen.de/m-access-token.json   → Token in der Kopfzeile "authorization"
 *   Liste:         GET  gateway…/messagebox/api/users/{id}/conversations?page=0&size=…
 *   Unterhaltung:  GET  gateway…/messagebox/api/users/{id}/conversations/{conv}?contentWarnings=true
 *   Senden:        POST gateway…/messagebox/api/users/{id}/conversations/{conv}?warnPhoneNumber=true&…  {message}
 * Sparsam: pro Lauf eine Abfrage der Liste, Unterhaltungen nur, wenn sich darin etwas geändert hat
 * (höchstens MAX_DETAILS), mit Pausen dazwischen. Die Anmeldeseite wird nie angefasst; bei
 * Sperre oder Abmeldung hört der Lauf sofort auf. Das Token bleibt nur im Speicher der Erweiterung.
 */
const KA = (() => {
  const WWW = 'https://www.kleinanzeigen.de';
  const GW = 'https://gateway.kleinanzeigen.de';
  const CLIENT = 'messagebox-1';          // Kennung, die die Nachrichtenseite mitschickt
  const IMMO = '195';                     // Rubrik "Immobilien"
  const PAGE_SIZE = 20;
  const MAX_DETAILS = 5;
  const PAUSE_MS = 1200;

  let token = null, tokenUntil = 0;

  class KaError extends Error {
    constructor(message, kind) { super(message); this.kind = kind; }    // kind: login | blocked | other
  }
  const LOGIN = 'Bei Kleinanzeigen nicht angemeldet – bitte in diesem Browser bei Kleinanzeigen anmelden.';
  const BLOCKED = 'Kleinanzeigen hat den Zugriff vorübergehend gesperrt – der Abgleich pausiert.';
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function req(url, opts = {}) {
    let r;
    try { r = await fetch(url, { credentials: 'include', ...opts }); }
    catch (_) { throw new KaError('Kleinanzeigen ist gerade nicht erreichbar.', 'other'); }
    const ct = r.headers.get('content-type') || '';
    if (r.status === 429) throw new KaError(BLOCKED, 'blocked');
    if (r.status === 401) throw new KaError(LOGIN, 'login');
    if (/html/i.test(ct)) {
      // Statt Daten eine Webseite: Sperrseite oder Weiterleitung zur Anmeldung
      const text = await r.text().catch(() => '');
      if (/gesperrt|blocked|access denied/i.test(text) || r.status === 403) throw new KaError(BLOCKED, 'blocked');
      throw new KaError(LOGIN, 'login');
    }
    if (r.status === 403) throw new KaError(LOGIN, 'login');
    return r;
  }

  async function userId() {
    const { kaUserId } = await ext.storage.local.get('kaUserId');
    if (kaUserId) return kaUserId;
    const r = await req(WWW + '/messagebox-api/view', { headers: { accept: 'application/json' } });
    const v = await r.json().catch(() => null);
    if (!r.ok || !v || !v.user || !v.user.id) throw new KaError(LOGIN, 'login');
    const id = String(v.user.id);
    await ext.storage.local.set({ kaUserId: id, kaAccount: String(v.user.contactName || '').slice(0, 100) });
    return id;
  }

  async function auth(fresh) {
    if (!fresh && token && Date.now() < tokenUntil) return token;
    const r = await req(WWW + '/m-access-token.json', { headers: { accept: 'application/json' } });
    const h = r.headers.get('authorization') || '';
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !h) throw new KaError(r.ok ? 'Der Kleinanzeigen-Zugang ist für die Erweiterung nicht lesbar.' : LOGIN, r.ok ? 'other' : 'login');
    token = /^bearer\s+/i.test(h) ? h.replace(/^bearer\s+/i, '') : h;
    let exp = Number(j.expiration);
    if (exp && exp < 1e12) exp *= 1000;                       // Sekunden → Millisekunden
    tokenUntil = Math.min(exp ? exp - 60000 : Infinity, Date.now() + 20 * 60000);
    return token;
  }

  // Aufruf am Gateway; bei abgelaufenem Token einmal neu holen
  async function gw(method, path, body) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const t = await auth(attempt > 0);
      const headers = { accept: 'application/json', authorization: 'Bearer ' + t, 'x-ecg-user-agent': CLIENT };
      if (body) headers['content-type'] = 'application/json';
      let r;
      try { r = await req(GW + path, { method, headers, body: body ? JSON.stringify(body) : undefined }); }
      catch (e) { if (e.kind === 'login' && attempt === 0) { token = null; continue; } throw e; }
      if (r.status === 401 && attempt === 0) { token = null; continue; }
      return r;
    }
    throw new KaError(LOGIN, 'login');
  }

  const dirOf = b => (/out/i.test(String(b || '')) ? 'out' : 'in');
  const iso = d => { const t = Date.parse(d); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
  const textOf = m => {
    const c = m && m.unichatMessage && m.unichatMessage.payload && m.unichatMessage.payload.content;
    return String((c && c.text) || m.textShort || '');
  };

  /**
   * Abgleich: geänderte Unterhaltungen zu Immobilien-Anzeigen, in denen man Anbieter ist.
   * seen = { convId: receivedDate } aus dem letzten erfolgreichen Lauf
   */
  async function fetchChanges(seen) {
    const uid = await userId();
    const r = await gw('GET', `/messagebox/api/users/${encodeURIComponent(uid)}/conversations?page=0&size=${PAGE_SIZE}`);
    if (!r.ok) throw new KaError(`Kleinanzeigen-Liste: Antwort ${r.status}`, 'other');
    const list = ((await r.json().catch(() => ({}))).conversations || []).filter(c => c && c.id);
    const mine = list.filter(c => /seller/i.test(String(c.role || '')));
    const immo = mine.filter(c => String(c.adL1CategoryId) === IMMO);
    const changed = immo.filter(c => seen[c.id] !== String(c.receivedDate || ''));
    const conversations = [];
    const marks = {};
    for (const c of changed.slice(0, MAX_DETAILS)) {
      await sleep(PAUSE_MS);
      const d = await gw('GET', `/messagebox/api/users/${encodeURIComponent(uid)}/conversations/${encodeURIComponent(c.id)}?contentWarnings=true`);
      if (!d.ok) continue;
      const j = await d.json().catch(() => null);
      if (!j) continue;
      const messages = (j.messages || []).map(m => ({ ext_id: String(m.messageId || ''), direction: dirOf(m.boundness), body: textOf(m), sent_at: iso(m.receivedDate) }))
        .filter(m => m.ext_id && m.body.trim())
        .sort((a, b) => String(a.sent_at).localeCompare(String(b.sent_at)));
      conversations.push({ conv_ref: String(c.id), name: String(c.buyerName || j.buyerName || ''),
        ad: { ad_ref: String(c.adId || j.adId || ''), title: String(c.adTitle || j.adTitle || ''), url: '' }, messages });
      marks[c.id] = String(c.receivedDate || '');
    }
    const { kaAccount = '' } = await ext.storage.local.get('kaAccount');
    return { conversations, marks, account: kaAccount, listed: list.length, other: mine.length - immo.length, pending: Math.max(0, changed.length - MAX_DETAILS) };
  }

  async function send(convId, text) {
    const uid = await userId();
    await sleep(PAUSE_MS);
    const r = await gw('POST', `/messagebox/api/users/${encodeURIComponent(uid)}/conversations/${encodeURIComponent(convId)}?warnPhoneNumber=true&warnEmail=true&warnBankDetails=true`,
      { message: text });
    if (r.ok) return true;
    if (r.status === 404) throw new KaError('Unterhaltung bei Kleinanzeigen nicht gefunden', 'other');
    if (r.status === 400 || r.status === 422) throw new KaError('Kleinanzeigen hat die Nachricht nicht angenommen (evtl. Warnung wegen Telefonnummer, E-Mail oder Bankdaten im Text)', 'other');
    throw new KaError(`Kleinanzeigen antwortet beim Senden mit ${r.status}`, 'other');
  }

  const forget = () => { token = null; tokenUntil = 0; };
  return { fetchChanges, send, forget, KaError };
})();
