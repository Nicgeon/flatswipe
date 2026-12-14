// Kaltmiete bei Kleinanzeigen-Wohnungen: Anzeigen ohne eigene Kaltmiete (nur Warmmiete + Nebenkosten,
// Überschrift = Warmmiete) dürfen die Warmmiete nicht als "kalt" zeigen. Ohne Netz (node-fetch ersetzt).
const Module = require('module'); const fs = require('fs'); const path = require('path');
const page = f => fs.readFileSync(path.join(__dirname, '..', 'fixtures', f), 'utf8');
const PAGES = {
  'https://www.kleinanzeigen.de/s-anzeige/2-zimmer-wohnung/3562000001-203-1': page('kleinanzeigen-wohnung-warm.html'),
  'https://www.kleinanzeigen.de/s-anzeige/2-zimmer-wohnung/3562000002-203-1': page('kleinanzeigen-wohnung-kalt.html'),
};
const load = Module._load;
Module._load = function (req) {
  if (req === 'node-fetch') return async url => PAGES[String(url).split('?')[0]]
    ? { ok: true, status: 200, url, text: async () => PAGES[String(url).split('?')[0]], headers: { get: () => null } }
    : { ok: false, status: 404, url, text: async () => '', headers: { get: () => null } };
  return load.apply(this, arguments);
};
const P = require('../../server/poller.js');
let fails = 0; const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { fails++; console.log('✗', m, 'got', JSON.stringify(a), 'want', JSON.stringify(b)); } else console.log('✓', m); };
(async () => {
  let d = await P.scrapeListing(Object.keys(PAGES)[0], { lite: true });
  eq([d.category, d.price_cold, d.price, d.nebenkosten], ['wohnung', '800 €', '927 €', '127 €'], 'only Warmmiete + Nebenkosten: kalt = 927 − 127 = 800, warm stays 927');
  d = await P.scrapeListing(Object.keys(PAGES)[1], { lite: true });
  eq([d.price_cold, d.price, d.nebenkosten, d.heizkosten], ['800 €', '987 €', '127 €', '60 €'], 'explicit Kaltmiete is kept as is');
  eq([P.euroNum('1.234,50 €'), P.euroNum('927 €'), P.euroNum(''), P.euroText(800), P.euroText(1234.5)], [1234.5, 927, 0, '800 €', '1.234,50 €'], 'euro helpers');
  console.log(fails ? `${fails} FAILS` : 'all ok');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
