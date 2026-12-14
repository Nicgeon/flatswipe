/* ══════════════════════════════════════════════════════════
   Vermieter-Bereich: Interessenten (Spalten/Liste), Detail mit Verlauf und Bewerberprofil,
   Anzeigen, Stufen. Nutzt die Helfer aus app.js ($id, api, esc, icon, toast, sheets, nav).
══════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  // Dreistufige Felder (offen / Ja / Nein); optional mit Einzelheit zu einem Ja
  const TRI = [['smoker', 'Raucher', ''], ['pets', 'Haustiere', 'Welche? z. B. Katze'],
               ['cost_coverage', 'Amt zahlt die Miete', 'Welches Amt? z. B. Jobcenter'], ['guarantor', 'Bürgschaft', '']];
  const CHANNELS = { kleinanzeigen: 'Kleinanzeigen', email: 'E-Mail', manual: 'Von Hand' };
  const initial = n => (String(n || '').trim().match(/\p{L}/u) || ['?'])[0].toUpperCase();
  const DOCS = [['schufa', 'SCHUFA-Auskunft'], ['income_proof', 'Einkommensnachweise'], ['rent_free', 'Mietschuldenfreiheit'],
                ['id', 'Ausweis'], ['self_disclosure', 'Selbstauskunft']];

  const ll = { stages: [], ads: [], contacts: [], filter: { q: '', ad: '', label: '', thumb: '' }, stageTab: null, filterOpen: false };

  const ago = d => {
    if (!d) return '';
    const min = Math.max(0, Math.round((Date.now() - new Date(String(d).replace(' ', 'T') + 'Z').getTime()) / 60000));
    return min < 1 ? 'gerade eben' : min < 60 ? `vor ${min} Min.` : min < 1440 ? `vor ${Math.round(min / 60)} Std.` : `vor ${Math.round(min / 1440)} T.`;
  };
  const adById = id => ll.ads.find(a => a.id === id);
  const stageById = id => ll.stages.find(s => s.id === id);
  const isDesktop = () => matchMedia('(min-width: 900px)').matches;

  // ── Übersicht ─────────────────────────────────────────────
  async function loadInbox() {
    loadKaBanner(); loadMailBanner();
    const d = await api('/api/ll/overview');
    if (d.error) { $id('ll-inbox-body').innerHTML = `<p class="form-error">${esc(d.error)}</p>`; return; }
    Object.assign(ll, { stages: d.stages, ads: d.ads, contacts: d.contacts });
    if (!ll.stageTab || !stageById(ll.stageTab)) ll.stageTab = ll.stages[0]?.id;
    renderInbox();
  }

  function visibleContacts() {
    const f = ll.filter, q = f.q.toLowerCase();
    return ll.contacts.filter(c =>
      (!f.ad || String(c.ad_id) === f.ad) &&
      (!f.label || c.labels.includes(f.label)) &&
      (!f.thumb || String(c.thumb) === f.thumb) &&
      (!q || `${c.name} ${c.last?.text || ''} ${(adById(c.ad_id) || {}).title || ''}`.toLowerCase().includes(q)));
  }

  function card(c) {
    const ad = adById(c.ad_id);
    const thumb = c.thumb === 1 ? `<span class="ll-thumb up" title="Daumen hoch">${icon('heart', 'sm')}</span>`
                : c.thumb === -1 ? `<span class="ll-thumb down" title="Daumen runter">${icon('x', 'sm')}</span>` : '';
    const facts = (c.facts || []).slice(0, 3).join(' · ');
    return `<button type="button" class="ll-card${c.unread ? ' unread' : ''}" data-contact="${c.id}" draggable="${isDesktop()}">
      <span class="ll-avatar" aria-hidden="true">${esc(initial(c.name))}</span>
      <span class="ll-card-main">
        <span class="ll-card-top"><b>${esc(c.name || 'Ohne Namen')}</b>${c.unread ? `<span class="ll-dot" aria-label="${c.unread} ungelesen"></span>` : ''}<span class="ll-ago">${esc(ago(c.last_message_at || c.created_at))}</span></span>
        ${ad ? `<span class="ll-card-ad">${esc(ad.title || 'Anzeige ' + (ad.ad_ref || ''))}</span>` : ''}
        ${c.last ? `<span class="ll-card-last">${c.last.direction === 'out' ? '<i>Du:</i> ' : ''}${esc(c.last.text)}</span>` : ''}
        ${facts ? `<span class="ll-card-facts">${esc(facts)}</span>` : ''}
        <span class="ll-card-foot"><span class="ll-pill">${esc(CHANNELS[c.channel] || c.channel)}</span>${thumb}${c.labels.map(l => `<span class="ll-label">${esc(l)}</span>`).join('')}</span>
      </span>
    </button>`;
  }

  function renderInbox() {
    const body = $id('ll-inbox-body');
    const scrolled = body.querySelector('.ll-board')?.scrollLeft || 0;   // Spalten bleiben beim Neuzeichnen an derselben Stelle
    const allLabels = [...new Set(ll.contacts.flatMap(c => c.labels))].sort();
    const f = ll.filter;
    const list = visibleContacts();
    const count = sid => list.filter(c => c.stage_id === sid).length;
    const nFilter = [f.label, f.thumb].filter(Boolean).length;
    const toolbar = `<div class="ll-toolbar">
      <label class="ll-search">${icon('agent', 'sm')}<input type="search" id="ll-q" placeholder="Suchen (Name, Nachricht, Anzeige)" value="${esc(f.q)}" aria-label="Interessenten durchsuchen" maxlength="60"></label>
      <select id="ll-f-ad" aria-label="Anzeige"><option value="">Alle Anzeigen</option>${ll.ads.map(a => `<option value="${a.id}"${String(a.id) === f.ad ? ' selected' : ''}>${esc(a.title || a.ad_ref)}</option>`).join('')}</select>
      <span class="ll-filter-wrap">
        <button type="button" class="btn-ghost compact" id="ll-filter-btn" aria-expanded="${ll.filterOpen}" aria-controls="ll-filter-pop">${icon('sliders', 'sm')}Filter${nFilter ? `<span class="ll-count">${nFilter}</span>` : ''}</button>
        <div class="ll-pop" id="ll-filter-pop"${ll.filterOpen ? '' : ' hidden'}>
          <label>Label<select id="ll-f-label" aria-label="Label"><option value="">Alle Labels</option>${allLabels.map(l => `<option${l === f.label ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
          <label>Bewertung<select id="ll-f-thumb" aria-label="Bewertung"><option value="">Alle</option><option value="1"${f.thumb === '1' ? ' selected' : ''}>Daumen hoch</option><option value="-1"${f.thumb === '-1' ? ' selected' : ''}>Daumen runter</option></select></label>
          ${nFilter ? '<button type="button" class="btn-ghost compact" id="ll-filter-reset">Zurücksetzen</button>' : ''}
        </div>
      </span>
      <span class="ll-toolbar-gap"></span>
      <button type="button" class="btn-ghost compact" id="ll-stages-btn">${icon('sliders', 'sm')}Stufen</button>
      <button type="button" class="btn-ghost compact" id="ll-export-btn">${icon('file', 'sm')}Export</button>
      <button type="button" class="btn-primary btn-compact" id="ll-add-btn">${icon('plus', 'sm')}Interessent</button>
    </div>`;
    if (!ll.contacts.length) {
      body.innerHTML = toolbar + `<div class="empty-state"><div class="empty-icon i" data-icon="chat"></div>
        <p>Noch keine Interessenten.</p>
        <p class="empty-sub">Sobald dein Kleinanzeigen-Konto verbunden ist, landen Anfragen automatisch hier. Bis dahin kannst du Interessenten von Hand anlegen.</p></div>`;
    } else if (isDesktop()) {
      body.innerHTML = toolbar + `<div class="ll-board">${ll.stages.map(s => `
        <section class="ll-col ${s.kind}" data-stage="${s.id}" aria-label="${esc(s.name)}">
          <h3 class="ll-col-head ${s.kind}">${esc(s.name)} <span>${count(s.id)}</span></h3>
          <div class="ll-col-body">${list.filter(c => c.stage_id === s.id).map(card).join('') || '<p class="ll-col-empty">–</p>'}</div>
        </section>`).join('')}</div>`;
    } else {
      body.innerHTML = toolbar + `<div class="ll-stage-tabs" role="tablist">${ll.stages.map(s =>
        `<button type="button" role="tab" class="swipe-cat" data-stage-tab="${s.id}" aria-selected="${s.id === ll.stageTab}">${esc(s.name)}<span class="cnt">${count(s.id)}</span></button>`).join('')}</div>
        <div class="ll-list">${list.filter(c => c.stage_id === ll.stageTab).map(card).join('') || '<p class="ll-col-empty">Niemand in dieser Stufe.</p>'}</div>`;
    }
    hydrateIcons(body);
    const board = body.querySelector('.ll-board'); if (board && scrolled) board.scrollLeft = scrolled;
  }

  // Ereignisse der Übersicht (einmal am Container)
  function bindInbox() {
    const body = $id('ll-inbox-body');
    body.addEventListener('input', e => { if (e.target.id === 'll-q') { ll.filter.q = e.target.value; renderInboxKeepFocus(); } });
    body.addEventListener('change', e => {
      const map = { 'll-f-ad': 'ad', 'll-f-label': 'label', 'll-f-thumb': 'thumb' };
      if (map[e.target.id]) { ll.filter[map[e.target.id]] = e.target.value; renderInbox(); }
    });
    body.addEventListener('click', e => {
      if (e.target.closest('#ll-filter-btn')) { ll.filterOpen = !ll.filterOpen; renderInbox(); return; }
      if (e.target.closest('#ll-filter-reset')) { ll.filter.label = ''; ll.filter.thumb = ''; renderInbox(); return; }
      if (ll.filterOpen && !e.target.closest('.ll-filter-wrap')) { ll.filterOpen = false; renderInbox(); }
      const tab = e.target.closest('[data-stage-tab]');
      if (tab) { ll.stageTab = Number(tab.dataset.stageTab); renderInbox(); return; }
      const c = e.target.closest('[data-contact]');
      if (c) return openContact(Number(c.dataset.contact));
      if (e.target.closest('#ll-add-btn')) return openAddSheet();
      if (e.target.closest('#ll-stages-btn')) return openStagesSheet();
      if (e.target.closest('#ll-export-btn')) return openExportSheet();
    });
    // Karten zwischen Spalten ziehen (Desktop)
    body.addEventListener('dragstart', e => { const c = e.target.closest('[data-contact]'); if (c) e.dataTransfer.setData('text/plain', c.dataset.contact); });
    body.addEventListener('dragover', e => { const col = e.target.closest('.ll-col'); if (col) { e.preventDefault(); col.classList.add('drop'); } });
    body.addEventListener('dragleave', e => { const col = e.target.closest('.ll-col'); if (col && !col.contains(e.relatedTarget)) col.classList.remove('drop'); });
    body.addEventListener('drop', async e => {
      const col = e.target.closest('.ll-col');
      if (!col) return;
      e.preventDefault(); col.classList.remove('drop');
      const id = Number(e.dataTransfer.getData('text/plain'));
      const stage = Number(col.dataset.stage);
      const c = ll.contacts.find(x => x.id === id);
      if (!c || c.stage_id === stage) return;
      c.stage_id = stage; renderInbox();
      const r = await api(`/api/ll/contacts/${id}`, { method: 'PATCH', body: { stage_id: stage } });
      if (r.error) { toast('❌ ' + r.error); loadInbox(); }
    });
  }
  function renderInboxKeepFocus() {
    const pos = $id('ll-q')?.selectionStart;
    renderInbox();
    const q = $id('ll-q'); if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (_) {} }
  }

  // ── Interessent: Detail ───────────────────────────────────
  const detail = { id: null, data: null, saveT: null, templateId: null };

  async function openContact(id) {
    const [d] = await Promise.all([api(`/api/ll/contacts/${id}`), tpl.list.length ? null : fetchTemplates(), kaUi.conn ? null : loadKaBanner()]);
    if (d.error) return toast('❌ ' + d.error);
    detail.id = id; detail.data = d;
    const c = ll.contacts.find(x => x.id === id); if (c) c.unread = 0;
    renderContact();
    setTab(isDesktop() ? 'profile' : 'thread');
    $id('ll-contact').style.display = 'flex';
    renderInbox();
  }
  function closeContact() {
    flushSaves();
    closeMenu();
    $id('ll-contact').style.display = 'none'; detail.id = null; detail.data = null; detail.templateId = null; $id('ll-c-reply').value = '';
  }
  function setTab(name) {
    const el = $id('ll-contact');
    el.dataset.tab = name;
    el.querySelectorAll('[data-ll-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.llTab === name)));
  }
  function closeMenu() { const m = $id('ll-c-menu'); if (!m.hidden) { m.hidden = true; $id('ll-c-more').setAttribute('aria-expanded', 'false'); } }
  // Eingaben ins Profil: kurz nach dem Tippen speichern, je Feld; beim Verlassen des Felds und beim Schließen sofort
  const pendingSaves = new Map();
  function queueSave(k, getValue) {
    clearTimeout((pendingSaves.get(k) || {}).t);
    pendingSaves.set(k, { getValue, t: setTimeout(() => runSave(k), 500) });
  }
  function runSave(k) {
    const job = pendingSaves.get(k); if (!job) return;
    clearTimeout(job.t); pendingSaves.delete(k);
    if (detail.id) saveField({ [k]: job.getValue() });
  }
  function flushSaves() { for (const k of [...pendingSaves.keys()]) runSave(k); }

  function renderContact() {
    const { contact: c, ad, messages } = detail.data;
    $id('ll-c-name').textContent = c.name || 'Ohne Namen';
    $id('ll-c-avatar').textContent = initial(c.name);
    $id('ll-c-ad').textContent = ad ? (ad.title || `Anzeige ${ad.ad_ref || ''}`) : 'Keiner Anzeige zugeordnet';
    $id('ll-c-chan').textContent = CHANNELS[c.channel] || c.channel;
    $id('ll-c-since').textContent = c.created_at ? `Anfrage ${ago(c.created_at)}` : '';
    $id('ll-c-stage').innerHTML = ll.stages.map(s => `<option value="${s.id}"${s.id === c.stage_id ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
    const st = stageById(c.stage_id);
    $id('ll-c-dot').dataset.kind = st ? st.kind : 'open';
    document.querySelectorAll('#ll-contact [data-thumb]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.thumb) === c.thumb)));
    const STATUS = { manual: ' · selbst verschickt', queued: ' · <span class="ll-queued">wartet auf Versand</span>',
                     sending: ' · <span class="ll-queued">wird gesendet …</span>', sent: ' · gesendet', failed: ' · <span class="ll-failed">nicht gesendet</span>' };
    const VIA = { mail: ' per E-Mail', ext: ' über die Erweiterung' };
    $id('ll-c-thread').innerHTML = messages.length ? messages.map(m => `
      <div class="ll-msg ${m.direction}">
        <div class="ll-msg-body">${esc(m.body)}</div>
        <div class="ll-msg-meta">${m.direction === 'out' ? 'Du' : esc(c.name || 'Interessent')} · ${esc(ago(m.sent_at))}${STATUS[m.status] || ''}${m.status === 'sent' && VIA[m.via] ? VIA[m.via] : ''}${m.status === 'failed' && m.error ? `: ${esc(m.error)}` : ''}</div>
        ${m.status === 'failed' || m.status === 'queued' ? `<div class="ll-msg-actions">
          ${m.status === 'failed' ? `<button type="button" class="btn-ghost compact" data-msg-retry="${m.id}">Erneut senden</button>` : ''}
          <button type="button" class="btn-ghost compact" data-msg-drop="${m.id}">Verwerfen</button></div>` : ''}
      </div>`).join('') : '<p class="ll-col-empty">Noch keine Nachrichten.</p>';
    // Senden: der Server sagt, welcher Weg geht (Erweiterung für Kleinanzeigen-Chats, sonst E-Mail)
    const so = detail.data.send || {};
    const canSend = !!so.via;
    $id('ll-c-send').hidden = !canSend;
    $id('ll-c-sent').hidden = canSend;
    $id('ll-c-reply-hint').textContent = so.via === 'ext' ? 'Geht über die Flatswipe-Erweiterung raus, sobald dein Browser das nächste Mal abgleicht.'
        + (so.mail ? ' Ist der Browser länger zu, per E-Mail.' : '')
      : so.via === 'mail' ? (c.channel === 'kleinanzeigen' ? 'Geht per E-Mail raus und erscheint bei Kleinanzeigen im Chat.' : 'Geht per E-Mail an die Adresse aus der Anfrage.')
      : c.channel === 'kleinanzeigen' ? (so.has_conv && kaUi.conn && kaUi.conn.status === 'connected' ? 'Deine gekoppelte Erweiterung kann noch nicht senden – bitte auf die neueste Version aktualisieren. Bis dahin kopieren und bei Kleinanzeigen abschicken.'
        : 'Zum Senden aus Flatswipe die Erweiterung koppeln oder dein E-Mail-Postfach verbinden (oben) – oder kopieren und bei Kleinanzeigen abschicken.')
      : c.channel === 'email' ? (so.has_mail_ref ? 'Zum Senden aus Flatswipe dein E-Mail-Postfach verbinden (oben) – oder selbst antworten und festhalten.'
        : 'Dieses Portal gibt keine Antwortadresse weiter – bitte im Portal antworten und hier festhalten.')
      : 'Kopieren und selbst abschicken, dann festhalten.';
    $id('ll-c-thread').scrollTop = 1e9;
    renderSuggest();
    renderProfile();
    $id('ll-c-labels').innerHTML = c.labels.map(l => `<span class="ll-label">${esc(l)}<button type="button" data-unlabel="${esc(l)}" aria-label="Label ${esc(l)} entfernen">×</button></span>`).join('');
    $id('ll-c-notes').value = c.notes || '';
    $id('ll-c-print').href = `/api/ll/print?ids=${c.id}&messages=1`;
    $id('ll-c-tpl').innerHTML = `<option value="">Vorlage einfügen …</option>` + tpl.list.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
    renderAdInfo();
    hydrateIcons($id('ll-contact'));
  }

  // Anzeige zum Interessenten (nur lesen; bearbeitet wird unter "Anzeigen")
  function renderAdInfo() {
    const ad = detail.data.ad;
    const STATUS = { active: 'Aktiv', reserved: 'Reserviert', closed: 'Abgeschlossen' };
    const slots = String(ad?.viewing_slots || '').split('\n').map(l => l.trim()).filter(Boolean);
    $id('ll-c-ad-info').innerHTML = !ad ? '<p class="notify-sub">Dieser Interessent ist keiner Anzeige zugeordnet.</p>' : `
      <div class="ll-group-title">Anzeige</div>
      <h3 class="ll-ad-info-title">${esc(ad.title || 'Anzeige')}</h3>
      <dl class="ll-dl">
        ${ad.ad_ref ? `<dt>Nummer</dt><dd>${esc(ad.ad_ref)}</dd>` : ''}
        <dt>Status</dt><dd>${esc(STATUS[ad.status] || ad.status)}</dd>
        ${ad.folder ? `<dt>Ordner</dt><dd>${esc(ad.folder)}</dd>` : ''}
        <dt>Besichtigung</dt><dd>${slots.length ? slots.map(esc).join('<br>') : 'Keine Termine eingetragen'}</dd>
      </dl>
      ${ad.ad_ref && ad.platform === 'kleinanzeigen' ? `<a class="btn-secondary compact" href="https://www.kleinanzeigen.de/s-anzeige/${encodeURIComponent(ad.ad_ref)}" target="_blank" rel="noopener">${icon('external', 'sm')}Bei Kleinanzeigen öffnen</a>` : ''}`;
  }

  // Abweichendes aus den Nachrichten: nur Vorschläge, nichts davon steht schon im Profil
  function renderSuggest() {
    const sugg = detail.data.suggestions || [];
    $id('ll-c-suggest').innerHTML = sugg.length ? `<div class="ll-group-title">Weitere Angaben in den Nachrichten</div>` + sugg.map((s, i) => `
      <div class="ll-sug"><div><b>${esc(s.label)}:</b> ${esc(s.display)}<small>„${esc(s.snippet)}“</small></div>
      <button type="button" class="btn-ghost compact" data-sug="${i}">Übernehmen</button></div>`).join('') : '';
  }

  // Bewerberprofil: Angaben je nach Art als Feld, Zahl, Zähler oder offen/Ja/Nein
  const profileOf = () => detail.data.contact.profile || {};
  const autoBadge = k => { const p = profileOf(); return p._auto && p._auto[k]
    ? `<button type="button" class="ll-auto" data-undo="${k}" title="„${esc(p._auto[k])}“ – klicken, um die Angabe zurückzunehmen" aria-label="Aus Nachricht übernommen – zurücknehmen">aus Nachricht<span aria-hidden="true"> ×</span></button>` : ''; };
  function textField(k, label, { type = 'text', ph = '', unit = '' } = {}) {
    const v = profileOf()[k];
    return `<div class="ll-field"><div class="ll-f-top"><label for="llp-${k}">${esc(label)}</label>${autoBadge(k)}</div>
      <div class="ll-input${unit ? ' has-unit' : ''}"><input type="${type}" id="llp-${k}" data-pf="${k}" ${type === 'number' ? 'inputmode="numeric" min="0"' : 'maxlength="100"'} placeholder="${esc(ph)}" value="${esc(v == null ? '' : v)}">${unit ? `<span>${unit}</span>` : ''}</div></div>`;
  }
  function stepField(k, label, min) {
    const v = profileOf()[k];
    return `<div class="ll-field"><div class="ll-f-top"><label for="llp-${k}">${esc(label)}</label>${autoBadge(k)}</div>
      <div class="ll-step"><button type="button" data-step="${k}" data-d="-1" aria-label="${esc(label)} weniger">−</button>
        <input type="number" id="llp-${k}" data-pf="${k}" data-min="${min}" inputmode="numeric" min="${min}" max="20" placeholder="–" value="${esc(v == null ? '' : v)}">
        <button type="button" data-step="${k}" data-d="1" aria-label="${esc(label)} mehr">+</button></div></div>`;
  }
  function triField([k, label, notePh]) {
    const p = profileOf(), v = p[k] || '';
    const seg = [['', 'Offen'], ['yes', 'Ja'], ['no', 'Nein']].map(([val, t]) =>
      `<button type="button" role="radio" aria-checked="${v === val}" data-tri="${k}" data-v="${val}">${t}</button>`).join('');
    return `<div class="ll-field"><div class="ll-f-top"><span id="llp-l-${k}">${esc(label)}</span>${autoBadge(k)}</div>
      <div class="ll-seg" role="radiogroup" aria-labelledby="llp-l-${k}" id="llp-${k}">${seg}</div>
      ${notePh && v === 'yes' ? `<div class="ll-input"><input type="text" id="llp-${k}_note" data-pf="${k}_note" maxlength="100" placeholder="${esc(notePh)}" aria-label="${esc(label)}: Einzelheit" value="${esc(p[k + '_note'] || '')}"></div>` : ''}</div>`;
  }
  function renderProfile() {
    const p = profileOf(), docs = p.docs || {};
    const nDocs = DOCS.filter(([k]) => docs[k]).length;
    const group = (title, inner, extra = '') => `<section class="ll-group"><div class="ll-group-head"><h3 class="ll-group-title">${title}</h3>${extra}</div>${inner}</section>`;
    $id('ll-c-profile').innerHTML =
      group('Kontakt', textField('phone', 'Telefon', { type: 'tel', ph: '–' }) + textField('email', 'E-Mail', { type: 'email', ph: '–' })) +
      group('Haushalt', `<div class="ll-two">${stepField('persons', 'Personen', 1)}${stepField('children', 'Kinder', 0)}</div>` + triField(TRI[0]) + triField(TRI[1])) +
      group('Beruf &amp; Einkommen', textField('occupation', 'Tätigkeit', { ph: 'z. B. Pflegerin' }) + textField('income', 'Nettoeinkommen pro Monat', { type: 'number', ph: '0', unit: '€' }) + triField(TRI[2]) + triField(TRI[3])) +
      group('Einzug', textField('move_in', 'Gewünscht ab', { ph: 'z. B. 1. Februar oder ab sofort' })) +
      group('Unterlagen', `<div class="ll-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${DOCS.length}" aria-valuenow="${nDocs}" aria-label="Unterlagen vorhanden"><span style="width:${Math.round(100 * nDocs / DOCS.length)}%"></span></div>
        <div class="ll-docs">${DOCS.map(([k, label]) => `<label class="ll-doc${docs[k] ? ' on' : ''}"><input type="checkbox" data-doc="${k}"${docs[k] ? ' checked' : ''}> ${esc(label)}</label>`).join('')}</div>`,
        `<span class="ll-group-meta" id="ll-docs-count">${nDocs} von ${DOCS.length}</span>`);
    renderProfileHead();
  }
  // Kurzüberblick und Hinweis auf übernommene Angaben (ohne die Felder neu zu zeichnen, damit beim Tippen nichts springt)
  function renderProfileHead() {
    const p = profileOf();
    const chips = [];
    if (p.persons != null) chips.push(`${p.persons} ${p.persons === 1 ? 'Person' : 'Personen'}`);
    if (p.children) chips.push(`${p.children} ${p.children === 1 ? 'Kind' : 'Kinder'}`);
    if (p.occupation) chips.push(p.occupation);
    if (p.income != null) chips.push(`${Number(p.income).toLocaleString('de-DE')} € netto`);
    if (p.move_in) chips.push(/^(ab|zum)\s/i.test(p.move_in) ? p.move_in : `ab ${p.move_in}`);
    if (p.smoker === 'yes') chips.push('Raucher'); if (p.smoker === 'no') chips.push('Nichtraucher');
    if (p.pets === 'yes') chips.push(p.pets_note ? `Haustiere: ${p.pets_note}` : 'Haustiere'); if (p.pets === 'no') chips.push('Keine Haustiere');
    if (p.cost_coverage === 'yes') chips.push(p.cost_coverage_note ? `Amt: ${p.cost_coverage_note}` : 'Amt zahlt');
    if (p.guarantor === 'yes') chips.push('Bürgschaft');
    $id('ll-c-head-chips').innerHTML = chips.map(t => `<span class="ll-fact">${esc(t)}</span>`).join('');
    const n = Object.keys(p._auto || {}).length;
    const el = $id('ll-c-auto');
    el.hidden = !n;
    el.innerHTML = n ? `${icon('sparkle', 'sm')}<span><b>${n} Angabe${n === 1 ? '' : 'n'}</b> aus den Nachrichten übernommen</span>
      <button type="button" class="ll-link" data-confirm-auto>Passt so</button>` : '';
    if (n) hydrateIcons(el);
  }
  // Eine Profilangabe speichern; Quelle "aus Nachricht" entfällt, Vorschläge und Kopfzeile ziehen nach
  async function saveField(patch, { redraw = false } = {}) {
    const r = await patchContact({ profile: patch }, { quiet: true });
    if (!r) return null;
    if (r.suggestions) { detail.data.suggestions = r.suggestions; renderSuggest(); }
    if (redraw) renderProfile(); else renderProfileHead();
    return r;
  }

  async function patchContact(body, { quiet = false } = {}) {
    const r = await api(`/api/ll/contacts/${detail.id}`, { method: 'PATCH', body });
    if (r.error) { toast('❌ ' + r.error); return null; }
    Object.assign(detail.data.contact, r.contact);
    const i = ll.contacts.findIndex(x => x.id === detail.id);
    if (i >= 0) ll.contacts[i] = { ...ll.contacts[i], ...r.contact };
    if (!quiet) renderInbox();
    return r;
  }

  function bindContact() {
    const el = $id('ll-contact');
    $id('ll-c-back').addEventListener('click', () => nav.back());
    $id('ll-c-stage').addEventListener('change', e => patchContact({ stage_id: Number(e.target.value) }));
    el.addEventListener('click', async e => {
      if (e.target.closest('#ll-c-more')) {
        const m = $id('ll-c-menu'); m.hidden = !m.hidden; $id('ll-c-more').setAttribute('aria-expanded', String(!m.hidden)); return;
      }
      if (!e.target.closest('#ll-c-menu') || e.target.closest('#ll-c-print')) closeMenu();
      const t = e.target.closest('[data-thumb]');
      if (t) {
        const v = Number(t.dataset.thumb), cur = detail.data.contact.thumb;
        await patchContact({ thumb: cur === v ? null : v });
        return renderContact();
      }
      const s = e.target.closest('[data-sug]');
      if (s) {
        const sug = detail.data.suggestions[Number(s.dataset.sug)];
        const patch = { [sug.field]: sug.value };
        if (sug.note && ['pets', 'cost_coverage'].includes(sug.field)) patch[sug.field + '_note'] = sug.note;
        await saveField(patch, { redraw: true });
        return;
      }
      const tri = e.target.closest('[data-tri]');
      if (tri) return void await saveField({ [tri.dataset.tri]: tri.dataset.v }, { redraw: true });
      const un = e.target.closest('[data-undo]');
      if (un) return void await saveField({ [un.dataset.undo]: '' }, { redraw: true });
      if (e.target.closest('[data-confirm-auto]')) return void await saveField({ confirm: true }, { redraw: true });
      const stp = e.target.closest('[data-step]');
      if (stp) {
        const k = stp.dataset.step, inp = $id('llp-' + k), min = Number(inp.dataset.min), d = Number(stp.dataset.d);
        const cur = inp.value === '' ? null : Number(inp.value);
        const v = Math.min(20, Math.max(min, cur == null ? (d > 0 ? Math.max(min, 1) : min) : cur + d));
        inp.value = v;
        el.querySelector(`[data-undo="${k}"]`)?.remove();
        return void await saveField({ [k]: v });
      }
      const rt = e.target.closest('[data-msg-retry]'), dr = e.target.closest('[data-msg-drop]');
      if (rt || dr) {
        if (dr && !confirm('Diese Nachricht nicht senden und verwerfen?')) return;
        const r = rt ? await api(`/api/ll/messages/${rt.dataset.msgRetry}/retry`, { method: 'POST' }) : await api(`/api/ll/messages/${dr.dataset.msgDrop}`, { method: 'DELETE' });
        if (r.error) return toast('❌ ' + r.error);
        return openContact(detail.id);
      }
      const u = e.target.closest('[data-unlabel]');
      if (u) { await patchContact({ labels: detail.data.contact.labels.filter(l => l !== u.dataset.unlabel) }); return renderContact(); }
      const tab = e.target.closest('[data-ll-tab]');
      if (tab) setTab(tab.dataset.llTab);
    });
    // Profil: speichert kurz nach dem Tippen; eigene Eingabe heißt nicht mehr "aus Nachricht"
    el.addEventListener('input', e => {
      const k = e.target.dataset.pf;
      if (!k) return;
      el.querySelector(`[data-undo="${k}"]`)?.remove();
      queueSave(k, () => e.target.value);
    });
    el.addEventListener('focusout', e => { const k = e.target.dataset && e.target.dataset.pf; if (k) runSave(k); });
    el.addEventListener('change', e => {
      const k = e.target.dataset.doc;
      if (!k) return;
      patchContact({ profile: { docs: { [k]: e.target.checked } } }, { quiet: true });
      e.target.closest('.ll-doc').classList.toggle('on', e.target.checked);
      const boxes = [...el.querySelectorAll('[data-doc]')], n = boxes.filter(b => b.checked).length;
      el.querySelector('.ll-prog span').style.width = Math.round(100 * n / boxes.length) + '%';
      el.querySelector('.ll-prog').setAttribute('aria-valuenow', String(n));
      $id('ll-docs-count').textContent = `${n} von ${boxes.length}`;
    });
    el.addEventListener('keydown', e => { if (e.key === 'Escape' && !$id('ll-c-menu').hidden) { e.stopPropagation(); closeMenu(); $id('ll-c-more').focus(); } });
    $id('ll-c-notes').addEventListener('change', e => patchContact({ notes: e.target.value }, { quiet: true }));
    $id('ll-c-label-add').addEventListener('keydown', async e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const v = e.target.value.trim();
      if (!v) return;
      e.target.value = '';
      await patchContact({ labels: [...detail.data.contact.labels, v] });
      renderContact();
    });
    // Vorlage einfügen: ausgefüllt vom Server; die Ziel-Stufe greift beim "Als gesendet festhalten"
    $id('ll-c-tpl').addEventListener('change', async e => {
      const id = Number(e.target.value);
      e.target.value = '';
      if (!id) return;
      const ta = $id('ll-c-reply');
      if (ta.value.trim() && !confirm('Den bisherigen Text durch die Vorlage ersetzen?')) return;
      const r = await api(`/api/ll/contacts/${detail.id}/render`, { method: 'POST', body: { template_id: id } });
      if (r.error) return toast('❌ ' + r.error);
      ta.value = r.text; detail.templateId = id; ta.focus();
      if (r.unknown.length) toast(`⚠️ Unbekannte Platzhalter: ${r.unknown.join(', ')}`);
      else if (/\{termine\}/.test(tpl.list.find(t => t.id === id)?.body || '') && !detail.data.ad?.viewing_slots?.trim())
        toast('⚠️ Für diese Anzeige sind keine Besichtigungstermine eingetragen');
    });
    $id('ll-c-reply').addEventListener('input', e => { if (!e.target.value.trim()) detail.templateId = null; });
    $id('ll-c-copy').addEventListener('click', () => {
      const t = $id('ll-c-reply').value.trim();
      if (t) navigator.clipboard?.writeText(t).then(() => toast('📋 Kopiert – jetzt in Kleinanzeigen einfügen'));
    });
    $id('ll-c-sent').addEventListener('click', async () => {
      const body = $id('ll-c-reply').value.trim();
      if (!body) return;
      const r = await api(`/api/ll/contacts/${detail.id}/messages`, { method: 'POST', body: { body, template_id: detail.templateId } });
      if (r.error) return toast('❌ ' + r.error);
      $id('ll-c-reply').value = ''; detail.templateId = null;
      await openContact(detail.id);
      loadInbox();
    });
    $id('ll-c-send').addEventListener('click', async () => {
      const body = $id('ll-c-reply').value.trim();
      if (!body) return;
      const r = await api(`/api/ll/contacts/${detail.id}/send`, { method: 'POST', body: { body, template_id: detail.templateId } });
      if (r.error) return toast('❌ ' + r.error);
      $id('ll-c-reply').value = ''; detail.templateId = null;
      toast(r.via === 'mail' ? '📤 Wird per E-Mail gesendet' : '📤 Wird beim nächsten Abgleich gesendet');
      await openContact(detail.id);
      loadInbox();
    });
    $id('ll-c-delete').addEventListener('click', async () => {
      closeMenu();
      const name = detail.data.contact.name || 'diesen Interessenten';
      if (!confirm(`${name} mit allen Nachrichten, Profil und Notizen endgültig löschen?`)) return;
      const r = await api(`/api/ll/contacts/${detail.id}`, { method: 'DELETE' });
      if (r.error) return toast('❌ ' + r.error);
      toast('🗑️ Gelöscht');
      nav.back();
      loadInbox();
    });
  }

  // ── Interessent von Hand ──────────────────────────────────
  function openAddSheet() {
    $id('ll-add-name').value = ''; $id('ll-add-msg').value = ''; clr('ll-add-error');
    $id('ll-add-ad').innerHTML = `<option value="">Keine</option>` + ll.ads.filter(a => a.status !== 'closed').map(a => `<option value="${a.id}">${esc(a.title || a.ad_ref)}</option>`).join('');
    sheets.open('ll-add-sheet');
  }
  async function saveAdd() {
    const r = await api('/api/ll/contacts', { method: 'POST', body: {
      name: $id('ll-add-name').value, ad_id: $id('ll-add-ad').value ? Number($id('ll-add-ad').value) : null, message: $id('ll-add-msg').value } });
    if (r.error) return setErr('ll-add-error', r.error);
    sheets.close('ll-add-sheet');
    await loadInbox();
    openContact(r.contact.id);
  }

  // ── Export ────────────────────────────────────────────────
  // Auswahl = die gerade sichtbaren Interessenten (Suche/Filter), optional nur eine Stufe
  function openExportSheet() {
    const list = visibleContacts(), all = list.length === ll.contacts.length;
    $id('ll-export-scope').textContent = all ? (list.length === 1 ? '1 Interessent' : `Alle ${list.length} Interessenten`)
      : `${list.length} von ${ll.contacts.length} Interessenten (aktuelle Suche und Filter)`;
    $id('ll-export-stage').innerHTML = `<option value="">Alle Stufen</option>` + ll.stages.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    syncExport();
    sheets.open('ll-export-sheet');
  }
  function syncExport() {
    const list = visibleContacts();
    const p = new URLSearchParams();
    if (list.length !== ll.contacts.length) p.set('ids', list.map(c => c.id).join(',') || '0');
    if ($id('ll-export-stage').value) p.set('stage', $id('ll-export-stage').value);
    $id('ll-export-csv').href = '/api/ll/export.csv?' + p;
    if ($id('ll-export-msgs').checked) p.set('messages', '1');
    $id('ll-export-print').href = '/api/ll/print?' + p;
  }
  function bindExport() {
    $id('ll-export-stage').addEventListener('change', syncExport);
    $id('ll-export-msgs').addEventListener('change', syncExport);
  }

  // ── Stufen anpassen ───────────────────────────────────────
  function openStagesSheet() { renderStages(); sheets.open('ll-stages-sheet'); }
  function renderStages() {
    $id('ll-stages-list').innerHTML = ll.stages.map((s, i) => `<div class="ll-stage-row" data-stage-row="${s.id}">
      <input type="text" value="${esc(s.name)}" maxlength="40" data-stage-name="${s.id}" aria-label="Name der Stufe">
      <span class="ll-kind ${s.kind}">${s.kind === 'won' ? 'Zusage' : s.kind === 'lost' ? 'Absage' : ''}</span>
      <button type="button" class="icon-btn" data-stage-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="Nach oben">${icon('back', 'sm')}</button>
      <button type="button" class="icon-btn" data-stage-move="1" ${i === ll.stages.length - 1 ? 'disabled' : ''} aria-label="Nach unten">${icon('next', 'sm')}</button>
      <button type="button" class="icon-btn" data-stage-del aria-label="Stufe löschen">${icon('trash', 'sm')}</button>
    </div>`).join('');
  }
  function bindStages() {
    const box = $id('ll-stages-list');
    box.addEventListener('change', async e => {
      const id = e.target.dataset.stageName;
      if (!id) return;
      const r = await api(`/api/ll/stages/${id}`, { method: 'PATCH', body: { name: e.target.value } });
      if (r.error) return toast('❌ ' + r.error);
      ll.stages = r.stages; renderInbox();
    });
    box.addEventListener('click', async e => {
      const row = e.target.closest('[data-stage-row]');
      if (!row) return;
      const id = row.dataset.stageRow;
      let r;
      if (e.target.closest('[data-stage-move]')) r = await api(`/api/ll/stages/${id}`, { method: 'PATCH', body: { move: Number(e.target.closest('[data-stage-move]').dataset.stageMove) } });
      else if (e.target.closest('[data-stage-del]')) {
        const st = stageById(Number(id));
        if (!confirm(`Stufe „${st.name}“ löschen? Interessenten darin wandern in die erste Stufe.`)) return;
        r = await api(`/api/ll/stages/${id}`, { method: 'DELETE' });
      } else return;
      if (r.error) return toast('❌ ' + r.error);
      ll.stages = r.stages; renderStages(); loadInbox();
    });
    $id('ll-stage-add').addEventListener('click', async () => {
      const name = $id('ll-stage-new').value.trim();
      if (!name) return;
      const r = await api('/api/ll/stages', { method: 'POST', body: { name } });
      if (r.error) return toast('❌ ' + r.error);
      $id('ll-stage-new').value = '';
      ll.stages = r.stages; renderStages(); renderInbox();
    });
  }

  // ── Anzeigen ──────────────────────────────────────────────
  async function loadAds() {
    const [d, ret] = await Promise.all([api('/api/ll/overview'), api('/api/ll/retention')]);
    if (d.error) { $id('ll-ads-body').innerHTML = `<p class="form-error">${esc(d.error)}</p>`; return; }
    Object.assign(ll, { stages: d.stages, ads: d.ads, contacts: d.contacts });
    const per = (adId, kind) => ll.contacts.filter(c => c.ad_id === adId && (stageById(c.stage_id) || {}).kind === kind).length;
    const STATUS = { active: 'Aktiv', reserved: 'Reserviert', closed: 'Abgeschlossen' };
    const folders = [...new Set(ll.ads.map(a => a.folder || ''))].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
    $id('ll-ads-body').innerHTML = `<div class="ll-toolbar"><span class="ll-toolbar-gap"></span>
      <button type="button" class="btn-primary btn-compact" id="ll-ad-add-btn">${icon('plus', 'sm')}Anzeige</button></div>` +
      (ll.ads.length ? folders.map(f => `<div class="section-label">${esc(f || 'Ohne Ordner')}</div><div class="ll-ads">${ll.ads.filter(a => (a.folder || '') === f).map(a => `
        <div class="ll-ad ${a.status}" data-ad="${a.id}">
          <div class="ll-ad-main"><b>${esc(a.title || 'Anzeige')}</b>
            <span>${a.ad_ref ? `Nr. ${esc(a.ad_ref)} · ` : ''}${a.contacts} Interessent${a.contacts === 1 ? '' : 'en'} · ${per(a.id, 'open')} offen · ${per(a.id, 'won')} Zusage</span></div>
          <button type="button" class="btn-ghost compact" data-ad-slots>Termine${slotCount(a) ? ` (${slotCount(a)})` : ''}</button>
          <select data-ad-status aria-label="Status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}"${a.status === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
          <input type="text" data-ad-folder value="${esc(a.folder || '')}" placeholder="Ordner" maxlength="40" aria-label="Ordner">
          ${a.status === 'closed' && a.contacts ? `<button type="button" class="btn-ghost compact" data-ad-cleanup>Interessenten löschen</button>` : ''}
          ${a.ad_ref ? `<a class="icon-btn" href="https://www.kleinanzeigen.de/s-anzeige/${encodeURIComponent(a.ad_ref)}" target="_blank" rel="noopener" aria-label="Bei Kleinanzeigen öffnen">${icon('external', 'sm')}</a>` : ''}
        </div>`).join('')}</div>`).join('')
      : `<div class="empty-state"><div class="empty-icon i" data-icon="home"></div><p>Noch keine Anzeigen.</p>
         <p class="empty-sub">Anzeigen kommen mit den Nachrichten automatisch dazu. Du kannst sie auch selbst eintragen.</p></div>`)
      + `<div class="section-label">Aufbewahrung</div>
      <div class="ll-retention">
        <label for="ll-retention">Interessenten automatisch löschen</label>
        <select id="ll-retention">${[[0, 'nie'], [1, 'nach 1 Monat'], [3, 'nach 3 Monaten'], [6, 'nach 6 Monaten'], [12, 'nach 12 Monaten'], [24, 'nach 24 Monaten']]
          .map(([m, l]) => `<option value="${m}"${m === ret.months ? ' selected' : ''}>${l} ohne Aktivität</option>`).join('')}</select>
        <p class="notify-sub">Gelöscht werden Nachrichten, Profil und Notizen. Wer in einer Zusage-Stufe ist (z. B. dein neuer Mieter), bleibt erhalten.
          Ist eine Anzeige abgeschlossen, kannst du ihre Interessenten auch sofort löschen.${ret.due_soon ? ` <b>${ret.due_soon} Interessent${ret.due_soon === 1 ? '' : 'en'} ${ret.due_soon === 1 ? 'wird' : 'werden'} in den nächsten 14 Tagen gelöscht.</b>` : ''}</p>
      </div>`;
    hydrateIcons($id('ll-ads-body'));
  }
  // Anzeige abgeschlossen → Interessenten (außer Zusage) löschen?
  async function offerCleanup(ad, { always = false } = {}) {
    const info = await api(`/api/ll/ads/${ad.id}/cleanup`);
    if (info.error) return toast('❌ ' + info.error);
    if (!info.count) { if (always) toast('Nichts zu löschen – nur Zusagen übrig'); return; }
    const kept = info.kept ? `\n${info.kept} mit Zusage ${info.kept === 1 ? 'bleibt' : 'bleiben'} erhalten.` : '';
    if (!confirm(`„${ad.title || 'Anzeige'}“ ist abgeschlossen. ${info.count} Interessent${info.count === 1 ? '' : 'en'} mit Nachrichten, Profil und Notizen jetzt löschen?${kept}`)) return;
    const r = await api(`/api/ll/ads/${ad.id}/cleanup`, { method: 'POST' });
    if (r.error) return toast('❌ ' + r.error);
    toast(`🗑️ ${r.deleted} gelöscht`);
  }
  const slotCount = a => String(a.viewing_slots || '').split('\n').filter(l => l.trim()).length;
  let slotsAd = null;
  function bindAds() {
    const body = $id('ll-ads-body');
    body.addEventListener('change', async e => {
      const row = e.target.closest('[data-ad]');
      if (!row) return;
      const patch = e.target.matches('[data-ad-status]') ? { status: e.target.value } : e.target.matches('[data-ad-folder]') ? { folder: e.target.value } : null;
      if (!patch) return;
      const r = await api(`/api/ll/ads/${row.dataset.ad}`, { method: 'PATCH', body: patch });
      if (r.error) return toast('❌ ' + r.error);
      if (patch.status === 'closed') await offerCleanup(r.ad);
      loadAds();
    });
    body.addEventListener('change', async e => {
      if (e.target.id !== 'll-retention') return;
      const r = await api('/api/ll/settings', { method: 'PATCH', body: { retention_months: Number(e.target.value) } });
      if (r.error) return toast('❌ ' + r.error);
      toast('✓ Gespeichert'); loadAds();
    });
    body.addEventListener('click', async e => {
      const cl = e.target.closest('[data-ad-cleanup]');
      if (cl) { await offerCleanup(adById(Number(cl.closest('[data-ad]').dataset.ad)), { always: true }); return loadAds(); }
      const sl = e.target.closest('[data-ad-slots]');
      if (sl) {
        slotsAd = adById(Number(sl.closest('[data-ad]').dataset.ad));
        $id('ll-slots-ad').textContent = slotsAd.title || 'Anzeige';
        $id('ll-slots-text').value = slotsAd.viewing_slots || '';
        return sheets.open('ll-slots-sheet');
      }
      if (e.target.closest('#ll-ad-add-btn')) { $id('ll-ad-title').value = ''; $id('ll-ad-ref').value = ''; clr('ll-ad-error'); sheets.open('ll-ad-sheet'); } });
    $id('ll-ad-save').addEventListener('click', async () => {
      const r = await api('/api/ll/ads', { method: 'POST', body: { title: $id('ll-ad-title').value, ad_ref: $id('ll-ad-ref').value } });
      if (r.error) return setErr('ll-ad-error', r.error);
      sheets.close('ll-ad-sheet'); loadAds();
    });
    $id('ll-slots-save').addEventListener('click', async () => {
      const r = await api(`/api/ll/ads/${slotsAd.id}`, { method: 'PATCH', body: { viewing_slots: $id('ll-slots-text').value } });
      if (r.error) return toast('❌ ' + r.error);
      sheets.close('ll-slots-sheet'); loadAds();
    });
  }

  // ── Vorlagen ──────────────────────────────────────────────
  const tpl = { list: [], placeholders: {}, signature: '', edit: null, previewT: null };

  async function fetchTemplates() {
    const d = await api('/api/ll/templates');
    if (d.error) return d;
    Object.assign(tpl, { list: d.templates, placeholders: d.placeholders, signature: d.signature || '' });
    return d;
  }
  async function loadTemplates() {
    const [d, o] = await Promise.all([fetchTemplates(), api('/api/ll/overview')]);
    if (d.error || o.error) { $id('ll-templates-body').innerHTML = `<p class="form-error">${esc(d.error || o.error)}</p>`; return; }
    Object.assign(ll, { stages: o.stages, ads: o.ads, contacts: o.contacts });
    renderTemplates();
  }
  function renderTemplates() {
    const scope = t => !t.ad_ids.length ? 'alle Anzeigen' : t.ad_ids.length === 1 ? (adById(t.ad_ids[0])?.title || '1 Anzeige') : `${t.ad_ids.length} Anzeigen`;
    $id('ll-templates-body').innerHTML = `
      <div class="section-label">Unterschrift <small>– für {unterschrift}</small></div>
      <textarea id="ll-signature" class="ll-signature" rows="2" maxlength="500" placeholder="z. B. Maria Beispiel&#10;Tel. 0151 …">${esc(tpl.signature)}</textarea>
      <div class="ll-tpl-head"><div class="section-label">Vorlagen</div>
        <button type="button" class="btn-primary btn-compact" id="ll-tpl-add">${icon('plus', 'sm')}Vorlage</button></div>
      <div class="ll-tpls">${tpl.list.map(t => `
        <button type="button" class="ll-tpl" data-tpl="${t.id}">
          <b>${esc(t.name)}</b>
          <span class="ll-tpl-badges">
            ${t.stage_id && stageById(t.stage_id) ? `<span class="ll-badge">→ ${esc(stageById(t.stage_id).name)}</span>` : ''}
            ${t.auto_first ? `<span class="ll-badge auto">automatisch · ${esc(scope(t))}</span>` : ''}
          </span>
          <span class="ll-tpl-text">${esc(t.body)}</span>
        </button>`).join('') || '<p class="ll-col-empty">Noch keine Vorlagen.</p>'}</div>
      <p class="notify-sub">Automatische Antworten werden vorbereitet, sobald eine neue Anfrage eingeht, und vom Kleinanzeigen-Anschluss verschickt.
        Pro Anfrage geht höchstens eine automatische Antwort raus – die erste passende Vorlage in dieser Liste.</p>`;
    hydrateIcons($id('ll-templates-body'));
  }

  function openTemplate(t) {
    tpl.edit = t || null;
    $id('ll-tpl-title').textContent = t ? 'Vorlage bearbeiten' : 'Neue Vorlage';
    $id('ll-tpl-name').value = t?.name || '';
    $id('ll-tpl-body').value = t?.body || 'Hallo {name},\n\n\n\nViele Grüße\n{unterschrift}';
    $id('ll-tpl-chips').innerHTML = Object.entries(tpl.placeholders).map(([k, label]) =>
      `<button type="button" class="ll-chip" data-ph="${k}" title="${esc(label)}">{${k}}</button>`).join('');
    $id('ll-tpl-stage').innerHTML = `<option value="">nicht verschieben</option>` +
      ll.stages.map(s => `<option value="${s.id}"${t?.stage_id === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
    $id('ll-tpl-auto').checked = !!t?.auto_first;
    const some = !!t?.ad_ids?.length;
    document.querySelector(`input[name="ll-tpl-scope"][value="${some ? 'some' : 'all'}"]`).checked = true;
    $id('ll-tpl-ads').innerHTML = ll.ads.length ? ll.ads.map(a => `<label class="ll-check"><input type="checkbox" value="${a.id}"${t?.ad_ids?.includes(a.id) ? ' checked' : ''}> ${esc(a.title || a.ad_ref || 'Anzeige')}</label>`).join('')
      : '<small class="notify-sub">Noch keine Anzeigen.</small>';
    $id('ll-tpl-delete').style.display = t ? '' : 'none';
    clr('ll-tpl-error'); clr('ll-tpl-warn');
    syncTplScope(); previewTemplate();
    sheets.open('ll-tpl-sheet');
  }
  function syncTplScope() {
    $id('ll-tpl-scope').hidden = !$id('ll-tpl-auto').checked;
    $id('ll-tpl-ads').hidden = !document.querySelector('input[name="ll-tpl-scope"][value="some"]').checked;
  }
  function tplAdIds() {
    if (!document.querySelector('input[name="ll-tpl-scope"][value="some"]').checked) return [];
    return [...$id('ll-tpl-ads').querySelectorAll('input:checked')].map(i => Number(i.value));
  }
  function previewTemplate() {
    clearTimeout(tpl.previewT);
    tpl.previewT = setTimeout(async () => {
      const ids = tplAdIds();
      const r = await api('/api/ll/templates/preview', { method: 'POST', body: { body: $id('ll-tpl-body').value, ad_id: ids[0] || null } });
      if (r.error) return;
      $id('ll-tpl-preview').textContent = r.text;
      if (r.unknown.length) setErr('ll-tpl-warn', `Unbekannte Platzhalter: ${r.unknown.join(', ')}`); else clr('ll-tpl-warn');
    }, 250);
  }
  function bindTemplates() {
    $id('ll-templates-body').addEventListener('click', e => {
      if (e.target.closest('#ll-tpl-add')) return openTemplate(null);
      const b = e.target.closest('[data-tpl]');
      if (b) openTemplate(tpl.list.find(t => t.id === Number(b.dataset.tpl)));
    });
    $id('ll-templates-body').addEventListener('change', async e => {
      if (e.target.id !== 'll-signature') return;
      const r = await api('/api/ll/settings', { method: 'PATCH', body: { signature: e.target.value } });
      if (r.error) return toast('❌ ' + r.error);
      tpl.signature = r.settings.signature; toast('✓ Unterschrift gespeichert');
    });
    $id('ll-tpl-chips').addEventListener('click', e => {
      const c = e.target.closest('[data-ph]');
      if (!c) return;
      const ta = $id('ll-tpl-body'), ins = `{${c.dataset.ph}}`, a = ta.selectionStart ?? ta.value.length, z = ta.selectionEnd ?? a;
      ta.value = ta.value.slice(0, a) + ins + ta.value.slice(z);
      ta.focus(); ta.setSelectionRange(a + ins.length, a + ins.length);
      previewTemplate();
    });
    $id('ll-tpl-body').addEventListener('input', previewTemplate);
    $id('ll-tpl-sheet').addEventListener('change', e => {
      if (e.target.matches('#ll-tpl-auto, input[name="ll-tpl-scope"], #ll-tpl-ads input')) { syncTplScope(); previewTemplate(); }
    });
    $id('ll-tpl-save').addEventListener('click', async () => {
      const ad_ids = tplAdIds();
      if ($id('ll-tpl-auto').checked && document.querySelector('input[name="ll-tpl-scope"][value="some"]').checked && !ad_ids.length)
        return setErr('ll-tpl-error', 'Bitte mindestens eine Anzeige auswählen');
      const body = { name: $id('ll-tpl-name').value, body: $id('ll-tpl-body').value,
        stage_id: $id('ll-tpl-stage').value ? Number($id('ll-tpl-stage').value) : null, auto_first: $id('ll-tpl-auto').checked, ad_ids };
      const r = tpl.edit ? await api(`/api/ll/templates/${tpl.edit.id}`, { method: 'PATCH', body }) : await api('/api/ll/templates', { method: 'POST', body });
      if (r.error) return setErr('ll-tpl-error', r.error);
      tpl.list = r.templates; sheets.close('ll-tpl-sheet'); renderTemplates();
    });
    $id('ll-tpl-delete').addEventListener('click', async () => {
      if (!tpl.edit || !confirm(`Vorlage „${tpl.edit.name}“ löschen?`)) return;
      const r = await api(`/api/ll/templates/${tpl.edit.id}`, { method: 'DELETE' });
      if (r.error) return setErr('ll-tpl-error', r.error);
      tpl.list = r.templates; sheets.close('ll-tpl-sheet'); renderTemplates();
    });
  }

  // ── Kleinanzeigen-Chat über die Browser-Erweiterung ───────
  const kaUi = { conn: null, timer: null, pairExp: 0 };
  const kaWhen = d => d ? new Date(String(d).replace(' ', 'T') + (String(d).includes('Z') ? '' : 'Z')).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '';

  async function loadKaBanner() {
    const d = await api('/api/ll/ka');
    const el = $id('ka-banner');
    if (d.error) { el.hidden = true; return; }
    const c = kaUi.conn = d.connection;
    el.hidden = false;
    el.dataset.status = c.last_error ? 'error' : c.status;
    const n = c.devices.length;
    el.innerHTML = c.status === 'connected'
      ? `<span>${icon(c.last_error ? 'alert' : 'check', 'sm')}Kleinanzeigen-Chat über ${n === 1 ? esc(c.devices[0].name) : `${n} Geräte`}${c.account ? ` · ${esc(c.account)}` : ''}
           ${c.last_sync ? ` · abgeglichen ${esc(ago(c.last_sync))}` : c.can_sync ? ' · gekoppelt, erster Abgleich folgt' : ' · gekoppelt – Erweiterung bitte aktualisieren, diese Version holt noch nichts ab'}${c.last_error ? ` – ${esc(c.last_error)}` : ''}</span>
         <span class="ka-banner-actions"><button type="button" class="btn-ghost compact" data-ka="diag">Diagnose</button>
         <button type="button" class="btn-ghost compact" data-ka="setup">Geräte</button></span>`
      : `<span>${icon('link', 'sm')}<span>Kleinanzeigen-Chat verbinden<span class="ll-wide"> – mit der Flatswipe-Erweiterung in deinem Browser</span></span></span>
         <span class="ka-banner-actions"><button type="button" class="btn-primary btn-compact" data-ka="setup">Einrichten</button></span>`;
    hydrateIcons(el);
    if ($id('ka-sheet').style.display === 'flex') renderKaDevices();
  }

  function renderKaDevices() {
    const c = kaUi.conn;
    $id('ka-devices').innerHTML = c && c.devices.length ? c.devices.map(d => `<div class="ka-device">
        <span><b>${esc(d.name || 'Browser')}</b><small>gekoppelt ${esc(kaWhen(d.created_at))}${d.last_seen ? ` · zuletzt gemeldet ${esc(ago(d.last_seen))}` : ''}${d.version ? ` · v${esc(d.version)}` : ''}</small></span>
        <button type="button" class="btn-ghost compact" data-ka-remove="${d.id}">Entfernen</button></div>`).join('')
      : '<p class="notify-sub">Noch keins.</p>';
  }

  // Solange das Einrichten offen ist: alle 3 s nachsehen, ob sich die Erweiterung gekoppelt hat
  async function pollKaSetup() {
    clearTimeout(kaUi.timer);
    if ($id('ka-sheet').style.display !== 'flex') return;
    const before = kaUi.conn ? kaUi.conn.devices.length : 0;
    await loadKaBanner();
    if (kaUi.conn && kaUi.conn.devices.length > before) { toast('✅ Erweiterung gekoppelt'); $id('ka-pair-box').hidden = true; }
    if (kaUi.pairExp) {
      const left = Math.round((kaUi.pairExp - Date.now()) / 1000);
      $id('ka-pair-exp').textContent = left > 0 ? `Gültig noch ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} Min. · nur einmal verwendbar` : 'Abgelaufen – bitte neu erzeugen';
    }
    kaUi.timer = setTimeout(pollKaSetup, 3000);
  }

  function bindKa() {
    $id('ka-banner').addEventListener('click', e => {
      const b = e.target.closest('[data-ka]');
      if (!b) return;
      if (b.dataset.ka === 'setup') { clr('ka-error'); $id('ka-pair-box').hidden = true; kaUi.pairExp = 0; renderKaDevices(); sheets.open('ka-sheet'); pollKaSetup(); }
      if (b.dataset.ka === 'diag') {
        const dg = kaUi.conn && kaUi.conn.diagnose;
        $id('ka-diag-when').textContent = dg ? `Zuletzt empfangen: ${kaWhen(dg.at)} · ${dg.captures.length} Anfragen` : 'Noch keine Diagnose empfangen.';
        $id('ka-diag-out').value = dg ? JSON.stringify(dg, null, 2) : '';
        sheets.open('ka-diag-sheet');
      }
    });
    $id('ka-pair-new').addEventListener('click', async () => {
      clr('ka-error');
      const r = await api('/api/ll/ka/pair-code', { method: 'POST' });
      if (r.error) return setErr('ka-error', r.error);
      $id('ka-pair-key').value = r.key; $id('ka-pair-box').hidden = false;
      kaUi.pairExp = Date.now() + r.expires_in * 1000;
      pollKaSetup();
    });
    $id('ka-pair-copy').addEventListener('click', () => {
      const t = $id('ka-pair-key').value;
      if (!t) return;
      $id('ka-pair-key').select();
      navigator.clipboard?.writeText(t).then(() => toast('📋 Kopiert – jetzt in der Erweiterung einfügen'));
    });
    $id('ka-devices').addEventListener('click', async e => {
      const b = e.target.closest('[data-ka-remove]');
      if (!b || !confirm('Dieses Gerät trennen? Es holt dann keine Nachrichten mehr ab.')) return;
      const r = await api(`/api/ll/ka/devices/${b.dataset.kaRemove}`, { method: 'DELETE' });
      if (r.error) return setErr('ka-error', r.error);
      kaUi.conn = r.connection; renderKaDevices(); loadKaBanner();
    });
    $id('ka-diag-copy').addEventListener('click', () => {
      const t = $id('ka-diag-out').value; if (t) navigator.clipboard?.writeText(t).then(() => toast('📋 Diagnose kopiert'));
    });
  }

  // ── E-Mail-Postfach (IMAP/SMTP) ───────────────────────────
  const mailUi = { acc: null, presets: [] };

  async function loadMailBanner() {
    const d = await api('/api/ll/mail');
    const el = $id('mail-banner');
    if (d.error) { el.hidden = true; return; }
    const a = mailUi.acc = d.account;
    mailUi.presets = d.presets || [];
    el.hidden = false;
    el.dataset.status = !a ? 'disconnected' : a.status === 'error' ? 'error' : 'connected';
    el.innerHTML = a
      ? `<span>${icon(a.status === 'error' ? 'alert' : 'mail', 'sm')}E-Mail: ${esc(a.email)}${!a.enabled ? ' · pausiert'
           : a.last_sync ? ` · abgerufen ${esc(ago(a.last_sync))}` : ' · erster Abruf läuft'}${a.last_error ? ` – ${esc(a.last_error)}` : ''}</span>
         <span class="ka-banner-actions">${a.enabled ? '<button type="button" class="btn-ghost compact" data-mail="sync">Abrufen</button>' : ''}
         <button type="button" class="btn-ghost compact" data-mail="setup">Einstellungen</button></span>`
      : `<span>${icon('mail', 'sm')}<span>E-Mail-Postfach verbinden<span class="ll-wide"> – Anfragen von Kleinanzeigen, ImmoScout24, Immowelt und WG-Gesucht</span></span></span>
         <span class="ka-banner-actions"><button type="button" class="btn-primary btn-compact" data-mail="setup">Einrichten</button></span>`;
    hydrateIcons(el);
  }

  const presetById = id => mailUi.presets.find(p => p.id === id);
  function applyPreset(id) {
    const p = presetById(id);
    $id('mail-preset').value = p ? p.id : '';
    $id('mail-hint').hidden = !(p && p.hint);
    $id('mail-hint').textContent = p ? p.hint : '';
    if (p) {
      $id('mail-imap-host').value = p.imap[0]; $id('mail-imap-port').value = p.imap[1];
      $id('mail-smtp-host').value = p.smtp[0]; $id('mail-smtp-port').value = p.smtp[1];
      $id('mail-save-sent').checked = !p.saves_sent;
    }
    $id('mail-servers').open = !p;
  }
  function openMailSheet() {
    const a = mailUi.acc;
    clr('mail-error');
    $id('mail-preset').innerHTML = '<option value="">Andere (Server selbst eintragen)</option>' + mailUi.presets.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
    $id('mail-title').textContent = a ? 'E-Mail-Postfach' : 'E-Mail-Postfach verbinden';
    $id('mail-email').value = a ? a.email : '';
    $id('mail-pass').value = '';
    $id('mail-pass-note').hidden = !a;
    $id('mail-name').value = a ? a.name : '';
    $id('mail-user').value = a ? a.username : '';
    if (a) {
      applyPreset(a.preset);
      $id('mail-imap-host').value = a.imap_host; $id('mail-imap-port').value = a.imap_port;
      $id('mail-smtp-host').value = a.smtp_host; $id('mail-smtp-port').value = a.smtp_port;
      $id('mail-save-sent').checked = a.save_sent;
      $id('mail-servers').open = false;
    } else { applyPreset(''); $id('mail-imap-host').value = $id('mail-smtp-host').value = ''; $id('mail-imap-port').value = 993; $id('mail-smtp-port').value = 465; }
    $id('mail-state').textContent = !a ? '' : a.status === 'error' ? `Problem: ${a.last_error}` : !a.enabled ? 'Abruf pausiert.'
      : `Verbunden${a.last_sync ? ` · zuletzt abgerufen ${ago(a.last_sync)}` : ''} · alle ${a.interval_min} Minuten.`;
    $id('mail-save').textContent = a ? 'Speichern' : 'Verbinden';
    $id('mail-sync').hidden = !a || !a.enabled;
    $id('mail-pause').hidden = !a;
    $id('mail-pause').textContent = a && !a.enabled ? 'Fortsetzen' : 'Pausieren';
    $id('mail-remove').hidden = !a;
    sheets.open('mail-sheet');
  }
  async function mailSync() {
    const r = await api('/api/ll/mail/sync', { method: 'POST' });
    if (r.account) mailUi.acc = r.account;
    if (r.error) { toast('❌ ' + r.error); loadMailBanner(); return; }
    toast(r.busy ? '⏳ Abruf läuft gerade' : r.imported ? `📥 ${r.imported} neue Nachricht${r.imported === 1 ? '' : 'en'}` : '📭 Nichts Neues');
    loadInbox();
  }

  function bindMail() {
    $id('mail-banner').addEventListener('click', e => {
      const b = e.target.closest('[data-mail]');
      if (!b) return;
      if (b.dataset.mail === 'setup') openMailSheet();
      if (b.dataset.mail === 'sync') mailSync();
    });
    // Anbieter an der Adresse erkennen (nur solange noch keiner gewählt wurde)
    $id('mail-email').addEventListener('input', e => {
      const dom = e.target.value.trim().toLowerCase().split('@')[1] || '';
      const p = mailUi.presets.find(x => x.match.includes(dom));
      if (p && $id('mail-preset').value !== p.id) applyPreset(p.id);
    });
    $id('mail-preset').addEventListener('change', e => applyPreset(e.target.value));
    $id('mail-form').addEventListener('submit', async e => {
      e.preventDefault();
      clr('mail-error');
      const btn = $id('mail-save'), label = btn.textContent;
      btn.disabled = true; btn.textContent = 'Verbindung wird geprüft …';
      const r = await api('/api/ll/mail', { method: 'PUT', body: {
        email: $id('mail-email').value, password: $id('mail-pass').value, preset: $id('mail-preset').value, name: $id('mail-name').value,
        imap_host: $id('mail-imap-host').value, imap_port: Number($id('mail-imap-port').value), smtp_host: $id('mail-smtp-host').value,
        smtp_port: Number($id('mail-smtp-port').value), username: $id('mail-user').value, save_sent: $id('mail-save-sent').checked } });
      btn.disabled = false; btn.textContent = label;
      if (r.error) return setErr('mail-error', r.error);
      $id('mail-pass').value = '';
      mailUi.acc = r.account;
      sheets.close('mail-sheet');
      toast('✅ Postfach verbunden – der erste Abruf läuft');
      loadMailBanner();
      setTimeout(loadInbox, 4000);
    });
    $id('mail-sync').addEventListener('click', () => { sheets.close('mail-sheet'); mailSync(); });
    $id('mail-pause').addEventListener('click', async () => {
      const r = await api('/api/ll/mail', { method: 'PATCH', body: { enabled: !mailUi.acc.enabled } });
      if (r.error) return setErr('mail-error', r.error);
      mailUi.acc = r.account; openMailSheet(); loadMailBanner();
    });
    $id('mail-remove').addEventListener('click', async () => {
      if (!confirm('Postfach trennen? Das gespeicherte Passwort wird gelöscht. Deine Interessenten und Nachrichten bleiben.')) return;
      const r = await api('/api/ll/mail', { method: 'DELETE' });
      if (r.error) return setErr('mail-error', r.error);
      mailUi.acc = null; sheets.close('mail-sheet'); toast('Postfach getrennt'); loadMailBanner();
    });
  }

  // ── Start ─────────────────────────────────────────────────
  bindInbox(); bindContact(); bindStages(); bindAds(); bindTemplates(); bindExport(); bindKa(); bindMail();
  $id('ll-add-save').addEventListener('click', saveAdd);
  nav.register({ el: $id('ll-contact'), isOpen: () => $id('ll-contact').style.display === 'flex', close: closeContact });
  let lastDesktop = isDesktop();
  addEventListener('resize', () => { if (isDesktop() !== lastDesktop) { lastDesktop = isDesktop(); if (document.getElementById('view-ll-inbox').classList.contains('active')) renderInbox(); } });

  window.llUi = { loadInbox, loadAds, loadTemplates, openContact };
})();
