// Nachgebautes Kleinanzeigen für die Tests des Chat-Anschlusses (ka-browser.js):
// Anmeldung in drei Schritten (E-Mail → Passwort → "Ich bin kein Roboter", den ein Mensch klicken muss),
// danach Nachrichten-Seite, die ihre Unterhaltungen als JSON nachlädt (für die Diagnose).
// Passwort "gesperrt" führt auf die Sperrseite ("IP-Bereich vorübergehend gesperrt"); /__hits zählt Aufrufe je Pfad.
const http = require('http');
const net = require('net');

const PAGE = (title, body) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:sans-serif;margin:0;padding:40px} input{font-size:18px;padding:8px} #robot{position:absolute;left:100px;top:200px;width:300px;height:80px;font-size:20px}</style></head><body>${body}</body></html>`;

function start() {
  return new Promise(resolve => {
    const hits = {};
    const srv = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname !== '/__hits') hits[url.pathname] = (hits[url.pathname] || 0) + 1;
      const loggedIn = /(?:^|;\s*)kasession=ok/.test(req.headers.cookie || '');
      const send = (code, html, headers = {}) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', ...headers }); res.end(html); };
      const json = obj => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      const go = to => { res.writeHead(302, { Location: to }); res.end(); };
      let body = '';
      req.on('data', d => { body += d; });
      req.on('end', () => {
        const form = new URLSearchParams(body);
        switch (url.pathname) {
          case '/m-einloggen.html': return go('/u/login/identifier');
          case '/u/login/identifier':
            if (req.method === 'POST') return go('/u/login/password');
            return send(200, PAGE('Anmelden', '<h1>Anmelden</h1><form method="POST"><input name="username" type="text" placeholder="E-Mail"><button>Weiter</button></form>'));
          case '/u/login/password':
            if (req.method === 'POST') return form.get('password') === 'richtig' ? go('/u/challenge')
              : form.get('password') === 'gesperrt' ? go('/sperre') : send(200, PAGE('Falsch', '<p id="err">Falsches Passwort</p>'));
            return send(200, PAGE('Passwort', '<h1>Passwort</h1><form method="POST"><input name="password" type="password"><button>Anmelden</button></form>'));
          case '/u/challenge':
            if (req.method === 'POST') { res.writeHead(302, { Location: '/?welcome', 'Set-Cookie': 'kasession=ok; Path=/; HttpOnly' }); return res.end(); }
            return send(200, PAGE('Prüfung', '<h1>Bitte bestätigen</h1><form method="POST"><button id="robot">Ich bin kein Roboter</button></form>'));
          case '/sperre':
            return send(403, PAGE('Gesperrt', '<h1>IP-Bereich vorübergehend gesperrt.</h1><p>Bitte versuche es später erneut.</p>'));
          case '/__hits': return json(hits);
          case '/':
            return send(200, PAGE('Kleinanzeigen', `<h1>Start</h1><p>${loggedIn ? 'Angemeldet' : 'Nicht angemeldet'}</p>`));
          case '/m-nachrichten.html':
            if (!loggedIn) return go('/m-einloggen.html');
            return send(200, PAGE('Nachrichten', `<div class="conversation-list" data-testid="conversation-list"><a class="conversation-item" href="/m-nachrichten.html?conversationId=abcdef1234567890">Kim</a></div>
              <script>fetch('/api/conversations?page=0').then(r=>r.json()).then(d=>{document.title=d.conversations.length+' Unterhaltungen'});
              if (location.search.includes('conversationId')) fetch('/api/conversations/abcdef1234567890').then(r=>r.json());</script>`));
          case '/api/conversations':
            if (!loggedIn) { res.writeHead(401); return res.end(); }
            return json({ conversations: [{ id: 'abcdef1234567890', adId: '3579806205', adTitle: 'WG-Zimmer Neustadt', buyer: { name: 'Kim', email: 'kim@example.org' },
              lastMessage: 'Hallo, ist das Zimmer noch frei?', unread: 1, updated: '2026-12-01T10:00:00Z' }], totalCount: 1 });
          case '/api/conversations/abcdef1234567890':
            return json({ id: 'abcdef1234567890', messages: [{ id: 'm1', text: 'Hallo, ist das Zimmer noch frei?', sentBy: 'buyer', at: '2026-12-01T10:00:00Z' }] });
          default: return send(404, PAGE('404', 'nicht gefunden'));
        }
      });
    });
    const probe = net.createServer().listen(0, () => {
      const port = probe.address().port;
      probe.close(() => srv.listen(port, () => resolve({ base: `http://localhost:${port}`, stop: () => new Promise(r => srv.close(r)) })));
    });
  });
}

module.exports = { start };
