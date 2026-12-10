/* ══════════════════════════════════════════════════════════
   Vermieter-Bereich: Interessenten (Spalten/Liste), Detail mit Verlauf und Bewerberprofil,
   Anzeigen, Stufen. Nutzt die Helfer aus app.js ($id, api, esc, icon, toast, sheets, nav).
══════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const PROFILE_SECTIONS = [
    ['Basis', [['phone', 'Telefon'], ['email', 'E-Mail'], ['move_in', 'Einzug ab'], ['persons', 'Personen']]],
    ['Beruf & Einkommen', [['occupation', 'Tätigkeit / Beruf'], ['income', 'Nettoeinkommen'], ['cost_coverage', 'Kostenübernahme (z. B. Jobcenter)'], ['guarantor', 'Bürgschaft']]],
    ['Haushalt', [['pets', 'Haustiere'], ['smoker', 'Raucher'], ['children', 'Kinder']]],
  ];
  const DOCS = [['schufa', 'SCHUFA-Auskunft'], ['income_proof', 'Einkommensnachweise'], ['rent_free', 'Mietschuldenfreiheit'],
                ['id', 'Ausweis'], ['self_disclosure', 'Selbstauskunft']];

  const ll = { stages: [], ads: [], contacts: [], filter: { q: '', ad: '', label: '', thumb: '' }, stageTab: null };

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
    loadKaBanner();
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
    return `<button type="button" class="ll-card${c.unread ? ' unread' : ''}" data-contact="${c.id}" draggable="${isDesktop()}">
      <span class="ll-card-top"><b>${esc(c.name || 'Ohne Namen')}</b>${thumb}${c.unread ? `<span class="ll-dot" aria-label="${c.unread} ungelesen"></span>` : ''}<span class="ll-ago">${esc(ago(c.last_message_at || c.created_at))}</span></span>
      ${ad ? `<span class="ll-card-ad">${esc(ad.title || 'Anzeige ' + (ad.ad_ref || ''))}</span>` : ''}
      ${c.last ? `<span class="ll-card-last">${c.last.direction === 'out' ? '<i>Du:</i> ' : ''}${esc(c.last.text)}</span>` : ''}
      ${c.labels.length ? `<span class="ll-labels">${c.labels.map(l => `<span class="ll-label">${esc(l)}</span>`).join('')}</span>` : ''}
    </button>`;
  }

  function renderInbox() {
    const body = $id('ll-inbox-body');
    const allLabels = [...new Set(ll.contacts.flatMap(c => c.labels))].sort();
    const f = ll.filter;
    const list = visibleContacts();
    const count = sid => list.filter(c => c.stage_id === sid).length;
    const toolbar = `<div class="ll-toolbar">
      <input type="search" id="ll-q" placeholder="Suchen (Name, Nachricht, Anzeige)" value="${esc(f.q)}" aria-label="Interessenten durchsuchen" maxlength="60">
      <select id="ll-f-ad" aria-label="Anzeige"><option value="">Alle Anzeigen</option>${ll.ads.map(a => `<option value="${a.id}"${String(a.id) === f.ad ? ' selected' : ''}>${esc(a.title || a.ad_ref)}</option>`).join('')}</select>
      <select id="ll-f-label" aria-label="Label"><option value="">Alle Labels</option>${allLabels.map(l => `<option${l === f.label ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <select id="ll-f-thumb" aria-label="Bewertung"><option value="">Alle</option><option value="1"${f.thumb === '1' ? ' selected' : ''}>Daumen hoch</option><option value="-1"${f.thumb === '-1' ? ' selected' : ''}>Daumen runter</option></select>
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
        <section class="ll-col" data-stage="${s.id}" aria-label="${esc(s.name)}">
          <h3 class="ll-col-head ${s.kind}">${esc(s.name)} <span>${count(s.id)}</span></h3>
          <div class="ll-col-body">${list.filter(c => c.stage_id === s.id).map(card).join('') || '<p class="ll-col-empty">–</p>'}</div>
        </section>`).join('')}</div>`;
    } else {
      body.innerHTML = toolbar + `<div class="ll-stage-tabs" role="tablist">${ll.stages.map(s =>
        `<button type="button" role="tab" class="swipe-cat" data-stage-tab="${s.id}" aria-selected="${s.id === ll.stageTab}">${esc(s.name)}<span class="cnt">${count(s.id)}</span></button>`).join('')}</div>
        <div class="ll-list">${list.filter(c => c.stage_id === ll.stageTab).map(card).join('') || '<p class="ll-col-empty">Niemand in dieser Stufe.</p>'}</div>`;
    }
    hydrateIcons(body);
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
    const [d] = await Promise.all([api(`/api/ll/contacts/${id}`), tpl.list.length ? null : fetchTemplates()]);
    if (d.error) return toast('❌ ' + d.error);
    detail.id = id; detail.data = d;
    const c = ll.contacts.find(x => x.id === id); if (c) c.unread = 0;
    renderContact();
    $id('ll-contact').style.display = 'flex';
    renderInbox();
  }
  function closeContact() { $id('ll-contact').style.display = 'none'; detail.id = null; detail.data = null; detail.templateId = null; $id('ll-c-reply').value = ''; }

  function renderContact() {
    const { contact: c, ad, messages, suggestions } = detail.data;
    const p = c.profile || {}, docs = p.docs || {};
    $id('ll-c-name').textContent = c.name || 'Ohne Namen';
    $id('ll-c-ad').textContent = ad ? (ad.title || `Anzeige ${ad.ad_ref || ''}`) : 'Keiner Anzeige zugeordnet';
    $id('ll-c-stage').innerHTML = ll.stages.map(s => `<option value="${s.id}"${s.id === c.stage_id ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
    document.querySelectorAll('#ll-contact [data-thumb]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.thumb) === c.thumb)));
    $id('ll-c-thread').innerHTML = messages.length ? messages.map(m => `
      <div class="ll-msg ${m.direction}">
        <div class="ll-msg-body">${esc(m.body)}</div>
        <div class="ll-msg-meta">${m.direction === 'out' ? 'Du' : esc(c.name || 'Interessent')} · ${esc(ago(m.sent_at))}${m.status === 'manual' ? ' · selbst verschickt' : m.status === 'queued' ? ' · <span class="ll-queued">wartet auf Versand</span>' : ''}</div>
      </div>`).join('') : '<p class="ll-col-empty">Noch keine Nachrichten.</p>';
    $id('ll-c-thread').scrollTop = 1e9;
    $id('ll-c-suggest').innerHTML = suggestions.length ? `<div class="section-label">Erkannt in den Nachrichten</div>` + suggestions.map((s, i) => `
      <div class="ll-sug"><div><b>${esc(s.label)}:</b> ${esc(s.value)}<small>„${esc(s.snippet)}“</small></div>
      <button type="button" class="btn-ghost compact" data-sug="${i}">Übernehmen</button></div>`).join('') : '';
    $id('ll-c-profile').innerHTML = PROFILE_SECTIONS.map(([title, fields]) => `
      <div class="section-label">${esc(title)}</div>
      ${fields.map(([k, label]) => `<div class="field-group"><label for="llp-${k}">${esc(label)}</label><input type="text" id="llp-${k}" data-pf="${k}" maxlength="200" value="${esc(p[k] || '')}"></div>`).join('')}
    `).join('') + `<div class="section-label">Unterlagen</div><div class="ll-docs">${DOCS.map(([k, label]) =>
      `<label class="ll-doc"><input type="checkbox" data-doc="${k}"${docs[k] ? ' checked' : ''}> ${esc(label)}</label>`).join('')}</div>`;
    $id('ll-c-labels').innerHTML = c.labels.map(l => `<span class="ll-label">${esc(l)}<button type="button" data-unlabel="${esc(l)}" aria-label="Label ${esc(l)} entfernen">×</button></span>`).join('');
    $id('ll-c-notes').value = c.notes || '';
    $id('ll-c-print').href = `/api/ll/print?ids=${c.id}&messages=1`;
    $id('ll-c-tpl').innerHTML = `<option value="">Vorlage einfügen …</option>` + tpl.list.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
    hydrateIcons($id('ll-contact'));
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
      const t = e.target.closest('[data-thumb]');
      if (t) {
        const v = Number(t.dataset.thumb), cur = detail.data.contact.thumb;
        await patchContact({ thumb: cur === v ? null : v });
        return renderContact();
      }
      const s = e.target.closest('[data-sug]');
      if (s) {
        const sug = detail.data.suggestions[Number(s.dataset.sug)];
        await patchContact({ profile: { [sug.field]: sug.value } }, { quiet: true });
        detail.data.suggestions.splice(Number(s.dataset.sug), 1);
        return renderContact();
      }
      const u = e.target.closest('[data-unlabel]');
      if (u) { await patchContact({ labels: detail.data.contact.labels.filter(l => l !== u.dataset.unlabel) }); return renderContact(); }
      const tab = e.target.closest('[data-ll-tab]');
      if (tab) {
        el.dataset.tab = tab.dataset.llTab;
        el.querySelectorAll('[data-ll-tab]').forEach(b => b.setAttribute('aria-selected', String(b === tab)));
      }
    });
    // Profil: speichert kurz nach dem Tippen
    el.addEventListener('input', e => {
      const k = e.target.dataset.pf;
      if (!k) return;
      clearTimeout(detail.saveT);
      detail.saveT = setTimeout(() => patchContact({ profile: { [k]: e.target.value } }, { quiet: true }), 500);
    });
    el.addEventListener('change', e => {
      const k = e.target.dataset.doc;
      if (k) patchContact({ profile: { docs: { [k]: e.target.checked } } }, { quiet: true });
    });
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
    $id('ll-c-delete').addEventListener('click', async () => {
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

  // ── Kleinanzeigen verbinden ───────────────────────────────
  const KA_STATUS = { connected: 'verbunden', login: 'Anmeldung läuft', needs_login: 'bitte neu anmelden', error: 'Fehler', disconnected: 'nicht verbunden' };
  const kaUi = { timer: null, url: null, vw: 1000, vh: 760 };

  async function loadKaBanner() {
    const d = await api('/api/ll/ka');
    const el = $id('ka-banner');
    if (d.error) { el.hidden = true; return; }
    const c = d.connection;
    el.hidden = false;
    el.dataset.status = c.status;
    if (!d.browser && c.status !== 'connected') {
      el.innerHTML = `<span>${icon('alert', 'sm')}Für den Kleinanzeigen-Chat braucht Flatswipe einen Browser – dieses Image hat keinen.
        Nimm die Vermieter-Variante (<code>ghcr.io/nicgeon/flatswipe:latest-vermieter</code>) oder baue mit <code>WITH_BROWSER=true</code>.</span>`;
      hydrateIcons(el); return;
    }
    el.innerHTML = c.status === 'connected'
      ? `<span>${icon('check', 'sm')}Kleinanzeigen verbunden${c.account ? ` als <b>${esc(c.account)}</b>` : ''}</span>
         <span class="ka-banner-actions"><button type="button" class="btn-ghost compact" data-ka="diag">Diagnose</button>
         <button type="button" class="btn-ghost compact" data-ka="off">Trennen</button></span>`
      : `<span>${icon('link', 'sm')}Kleinanzeigen: ${esc(KA_STATUS[c.status] || c.status)}${c.last_error ? ` – ${esc(c.last_error)}` : ''}</span>
         <span class="ka-banner-actions"><button type="button" class="btn-primary btn-compact" data-ka="connect">${c.status === 'needs_login' ? 'Neu anmelden' : 'Verbinden'}</button></span>`;
    hydrateIcons(el);
    $id('ka-email').value = c.account || '';
  }

  function stopKaPolling() { clearTimeout(kaUi.timer); kaUi.timer = null; if (kaUi.url) { URL.revokeObjectURL(kaUi.url); kaUi.url = null; } }
  async function pollKa() {
    if ($id('ka-sheet').style.display !== 'flex') {            // Sheet geschlossen (z. B. Zurück) → Anmeldung abbrechen
      stopKaPolling(); api('/api/ll/ka/cancel', { method: 'POST' }); loadKaBanner(); return;
    }
    const st = await api('/api/ll/ka');
    if (st.connection?.status === 'connected') {
      stopKaPolling(); sheets.close('ka-sheet'); toast('✅ Kleinanzeigen verbunden'); loadKaBanner(); return;
    }
    if (st.login?.status === 'error' || st.login?.status === 'none') {
      stopKaPolling(); showKaForm(); setErr('ka-error', st.login.error || st.connection?.last_error || 'Anmeldung abgebrochen'); return;
    }
    if (st.login?.viewport) { kaUi.vw = st.login.viewport.width; kaUi.vh = st.login.viewport.height; }
    try {
      const r = await fetch('/api/ll/ka/screen', { cache: 'no-store' });
      if (r.status === 200) {
        const url = URL.createObjectURL(await r.blob());
        $id('ka-screen').src = url;
        if (kaUi.url) URL.revokeObjectURL(kaUi.url);
        kaUi.url = url;
      }
    } catch (_) {}
    kaUi.timer = setTimeout(pollKa, 900);
  }
  function showKaForm() { $id('ka-step-form').hidden = false; $id('ka-step-live').hidden = true; }
  async function kaInput(ev) {
    const r = await api('/api/ll/ka/input', { method: 'POST', body: ev });
    if (r.error) toast('❌ ' + r.error);
  }
  function bindKa() {
    $id('ka-banner').addEventListener('click', async e => {
      const b = e.target.closest('[data-ka]');
      if (!b) return;
      if (b.dataset.ka === 'connect') { showKaForm(); clr('ka-error'); $id('ka-password').value = ''; sheets.open('ka-sheet'); }
      if (b.dataset.ka === 'diag') { $id('ka-diag-out').value = ''; sheets.open('ka-diag-sheet'); }
      if (b.dataset.ka === 'off') {
        if (!confirm('Verbindung zu Kleinanzeigen trennen? Gespeichertes Passwort und Sitzung werden gelöscht. Deine Interessenten bleiben.')) return;
        await api('/api/ll/ka', { method: 'DELETE' }); loadKaBanner();
      }
    });
    $id('ka-start').addEventListener('click', async () => {
      clr('ka-error');
      const r = await api('/api/ll/ka/login', { method: 'POST', body: {
        email: $id('ka-email').value.trim(), password: $id('ka-password').value, remember: $id('ka-remember').checked } });
      if (r.error) return setErr('ka-error', r.error);
      $id('ka-password').value = '';
      $id('ka-step-form').hidden = true; $id('ka-step-live').hidden = false;
      stopKaPolling(); pollKa();
    });
    // Klick ins Bild → Koordinaten der Seite
    $id('ka-screen').addEventListener('click', e => {
      const r = e.currentTarget.getBoundingClientRect();
      kaInput({ type: 'click', x: Math.round((e.clientX - r.left) / r.width * kaUi.vw), y: Math.round((e.clientY - r.top) / r.height * kaUi.vh) });
    });
    $id('ka-type-send').addEventListener('click', () => { const t = $id('ka-type').value; if (t) { kaInput({ type: 'type', text: t }); $id('ka-type').value = ''; } });
    $id('ka-type').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $id('ka-type-send').click(); } });
    $id('ka-step-live').addEventListener('click', e => {
      const k = e.target.closest('[data-ka-key]'); if (k) kaInput({ type: 'key', key: k.dataset.kaKey });
      const s = e.target.closest('[data-ka-scroll]'); if (s) kaInput({ type: 'scroll', dy: Number(s.dataset.kaScroll) });
    });
    $id('ka-cancel').addEventListener('click', () => sheets.close('ka-sheet'));
    $id('ka-diag-run').addEventListener('click', async () => {
      const btn = $id('ka-diag-run'); btn.disabled = true; btn.textContent = 'Läuft … (bis zu einer Minute)';
      const r = await api('/api/ll/ka/diagnose', { method: 'POST' });
      btn.disabled = false; btn.textContent = 'Diagnose starten';
      if (r.error) { $id('ka-diag-out').value = r.error; return; }
      $id('ka-diag-out').value = JSON.stringify(r.diagnose, null, 2);
      if (r.diagnose.loggedOut) toast('⚠️ Die Sitzung ist abgelaufen – bitte neu anmelden');
      loadKaBanner();
    });
    $id('ka-diag-copy').addEventListener('click', () => {
      const t = $id('ka-diag-out').value; if (t) navigator.clipboard?.writeText(t).then(() => toast('📋 Diagnose kopiert'));
    });
  }

  // ── Start ─────────────────────────────────────────────────
  bindInbox(); bindContact(); bindStages(); bindAds(); bindTemplates(); bindExport(); bindKa();
  $id('ll-add-save').addEventListener('click', saveAdd);
  nav.register({ el: $id('ll-contact'), isOpen: () => $id('ll-contact').style.display === 'flex', close: closeContact });
  let lastDesktop = isDesktop();
  addEventListener('resize', () => { if (isDesktop() !== lastDesktop) { lastDesktop = isDesktop(); if (document.getElementById('view-ll-inbox').classList.contains('active')) renderInbox(); } });

  window.llUi = { loadInbox, loadAds, loadTemplates, openContact };
})();
