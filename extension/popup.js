// Flatswipe für Vermieter – Menü der Erweiterung: koppeln, Status, Diagnose
const ext = globalThis.browser || globalThis.chrome;
const $ = id => document.getElementById(id);
const send = msg => ext.runtime.sendMessage(msg).then(r => { if (!r || !r.ok) throw new Error((r && r.error) || 'Unbekannter Fehler'); return r.result; });
const err = t => { $('error').textContent = t || ''; };
const ORIGINS = ['https://www.kleinanzeigen.de/*', 'https://*.kleinanzeigen.de/*'];
// Firefox erteilt den Zugriff auf Seiten nicht immer schon bei der Installation
const hasAccess = () => ext.permissions.contains({ origins: ORIGINS }).catch(() => true);

function defaultName() {
  const ua = navigator.userAgent;
  const b = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Brave/.test(ua) ? 'Brave' : 'Chrome';
  const os = /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${b} (${os})` : b;
}
const when = iso => { if (!iso) return ''; const d = new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T') + 'Z'); return d.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }); };

async function render() {
  const s = await ext.storage.local.get(['paired', 'token', 'server', 'user', 'status', 'recording', 'captures', 'dom', 'statsByPage', 'diagnoseSent', 'diagnoseCount', 'lastError', 'kaSync', 'kaState', 'kaAccount']);
  $('ver').textContent = 'v' + ext.runtime.getManifest().version;
  const paired = !!s.token;
  $('unpaired').hidden = paired; $('paired').hidden = !paired;
  if (!paired) { if (!$('name').value) $('name').value = defaultName(); if (s.lastError) err(s.lastError); return; }
  $('server').textContent = (s.server || '').replace(/^https?:\/\//, '');
  $('user').textContent = s.user || '';
  const st = s.status;
  $('state').textContent = st ? `Zuletzt gemeldet: ${when(st.checked)}${st.outbox ? ` · ${st.outbox} Antwort${st.outbox === 1 ? '' : 'en'} warten auf Versand` : ''}` : '';
  $('sync').checked = s.kaSync !== false;
  const k = s.kaState;
  $('ka-state').textContent = s.kaSync === false ? 'Pausiert.'
    : !k ? 'Noch kein Abgleich.'
    : k.ok ? `✓ Abgeglichen ${when(k.at)}${s.kaAccount ? ` als ${s.kaAccount}` : ''}` +
             `${k.imported ? ` · ${k.imported} neue Nachricht${k.imported === 1 ? '' : 'en'}` : ''}${k.sent ? ` · ${k.sent} gesendet` : ''}` +
             `${k.failed ? ` · ${k.failed} nicht gesendet` : ''}${k.pending ? ` · ${k.pending} Unterhaltungen folgen beim nächsten Lauf` : ''}`
    : `⚠ ${k.error}`;
  $('ka-state').className = k && !k.ok && s.kaSync !== false ? 'error' : 'muted';
  $('recording').checked = !!s.recording;
  const n = (s.captures || []).length, d = (s.dom || []).length;
  $('captured').textContent = n || d ? `Aufgezeichnet: ${n} Anfrage${n === 1 ? '' : 'n'}, ${d} Seitenelemente`
    : s.recording ? 'Noch nichts aufgezeichnet – jetzt die Nachrichten bei Kleinanzeigen öffnen (ist die Seite schon offen: neu laden).'
    : s.diagnoseSent ? `✓ ${when(s.diagnoseSent)} an Flatswipe gesendet (${s.diagnoseCount || 0} Anfragen) – dort unter „Diagnose“ zu sehen.` : '';
  const st2 = Object.values(s.statsByPage || {});
  const seen = st2.reduce((a, x) => a + (x.fetch || 0) + (x.xhr || 0) + (x.ws || 0), 0), loaded = st2.reduce((a, x) => a + (x.geladen || 0), 0);
  const active = st2.filter(x => x.aktiv);
  $('seen').textContent = !s.recording && !n ? '' : active.length ? `Seitenskript aktiv auf ${active.length} Seite${active.length === 1 ? '' : 'n'} · ${seen} Anfragen gesehen, ${loaded} in der Ladeliste`
    : n || d ? 'Seitenskript hat sich noch nicht gemeldet – Nachrichtenseite neu laden.' : '';
  // Seitenskript = capture-main.js (Zähler „aktiv“); die Ladeliste allein zählt nicht dazu
  $('perm').hidden = await hasAccess();
  $('send').disabled = !n && !d && !st2.length;
  if (s.lastError) err(s.lastError);
}

$('pair').addEventListener('click', async () => {
  err(''); $('pair').disabled = true;
  try { await send({ type: 'pair', key: $('key').value, name: $('name').value }); $('key').value = ''; await render(); }
  catch (e) { err(e.message); }
  finally { $('pair').disabled = false; }
});
$('perm-grant').addEventListener('click', () => {
  // direkt im Klick anfragen (sonst lehnt der Browser ab); Firefox schließt dabei evtl. dieses Menü
  ext.permissions.request({ origins: ORIGINS }).then(ok => { if (!ok) err('Ohne Zugriff auf kleinanzeigen.de geht es nicht.'); render(); }, e => err(e.message));
});
$('sync').addEventListener('change', async e => { await send({ type: 'setSync', on: e.target.checked }); render(); });
$('sync-now').addEventListener('click', async () => {
  err(''); $('sync-now').disabled = true; $('sync-now').textContent = 'Gleiche ab …';
  try { await send({ type: 'syncNow' }); } catch (e) { err(e.message); }
  finally { $('sync-now').disabled = false; $('sync-now').textContent = 'Jetzt abgleichen'; render(); }
});
$('recording').addEventListener('change', async e => { await ext.storage.local.set({ recording: e.target.checked }); render(); });
$('send').addEventListener('click', async () => {
  err(''); $('send').disabled = true;
  try { await send({ type: 'sendDiagnose' }); await render(); }
  catch (e) { err(e.message); $('send').disabled = false; }
});
$('clear').addEventListener('click', async () => { await send({ type: 'clearDiagnose' }); render(); });
$('unpair').addEventListener('click', async () => { if (confirm('Erweiterung von Flatswipe trennen?')) { await send({ type: 'unpair' }); render(); } });

ext.storage.onChanged.addListener(() => render());
send({ type: 'tick' }).catch(() => {}).finally(render);
