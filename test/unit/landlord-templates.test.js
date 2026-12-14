// Vermieter-Vorlagen: Platzhalter, Startvorlagen, automatische erste Antwort beim Import
// (nur neue Unterhaltungen aus einem Anschluss, je Anzeige wählbar), Ziel-Stufe nur vorwärts.
const initSqlJs = require('sql.js');
const Templates = require('../../server/ll-templates');
const Landlord = require('../../server/landlord');
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };

(async () => {
  // render
  let r = Templates.render('Hallo {name},\n{Anzeige} (Nr. {nummer})\n{termine}\n\n\n\n{unterschrift} {foo}', {
    contact: { name: 'Kim Meyer' }, ad: { title: 'WG-Zimmer', ad_ref: '123', viewing_slots: 'Di 18 Uhr\n\n  Sa 11 Uhr ' },
    settings: { signature: 'Maria' } });
  ok(r.text === 'Hallo Kim,\nWG-Zimmer (Nr. 123)\n• Di 18 Uhr\n• Sa 11 Uhr\n\nMaria {foo}', 'placeholders filled, first name only: ' + JSON.stringify(r.text));
  ok(JSON.stringify(r.unknown) === '["{foo}"]', 'unknown placeholder reported');
  ok(Templates.render('Hallo {name},', {}).text === 'Hallo,', 'missing name → "Hallo,"');

  // import with a real (in-memory) database
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  const dbAll = (sql, p = []) => { const s = db.prepare(sql); s.bind(p); const rows = []; while (s.step()) rows.push(s.getAsObject()); s.free(); return rows; };
  const dbGet = (sql, p = []) => dbAll(sql, p)[0] || null;
  const dbRun = (sql, p = []) => { db.run(sql, p); return { lastInsertRowid: db.exec('SELECT last_insert_rowid()')[0].values[0][0] }; };
  const ll = Landlord.init(db, { dbAll, dbGet, dbRun });
  const uid = 7;

  const tpls = ll.templatesOf(uid);
  ok(tpls.map(t => t.name).join('|') === 'Erste Antwort|Einladung zur Besichtigung|Absage', 'starter templates');
  const stages = ll.stagesOf(uid), stage = n => stages.find(s => s.name === n).id;
  ok(tpls[0].stage_id === stage('Angeschrieben') && tpls[2].stage_id === stage('Absage'), 'starter templates have target stages');
  ok(tpls.every(t => !t.auto_first), 'auto reply off by default');
  ok(ll.templatesOf(uid).length === 3, 'seeded only once');

  const msg = (conv, extra = {}) => ({ channel: 'kleinanzeigen', conv_ref: conv, name: 'Kim Meyer', ad: { ad_ref: '555', title: 'Altbau 3 Zimmer' },
    direction: 'in', body: 'Hallo, ist die Wohnung noch frei?', sent_at: '2026-12-01 10:00:00', ext_id: conv + '-1', ...extra });
  let res = ll.importMessage(uid, msg('c1'));
  ok(res.isNewContact && !res.autoReply, 'no auto reply while switched off');

  db.run('UPDATE ll_templates SET auto_first=1 WHERE id=?', [tpls[0].id]);
  db.run("UPDATE ll_settings SET signature='Maria' WHERE user_id=?", [uid]);
  res = ll.importMessage(uid, msg('c2'));
  ok(res.autoReply && res.autoReply.template === 'Erste Antwort', 'new conversation → auto reply');
  let out = dbAll("SELECT * FROM ll_messages WHERE contact_id=? AND direction='out'", [res.contactId]);
  ok(out.length === 1 && out[0].status === 'queued' && /^Hallo Kim,/.test(out[0].body) && /„Altbau 3 Zimmer“/.test(out[0].body) && /Maria$/.test(out[0].body),
     'queued reply, rendered for this contact');
  ok(dbGet('SELECT stage_id FROM ll_contacts WHERE id=?', [res.contactId]).stage_id === stage('Angeschrieben'), 'contact moved to the template stage');
  res = ll.importMessage(uid, msg('c2', { ext_id: 'c2-2', body: 'Und noch eine Frage', sent_at: '2026-12-01 10:05:00' }));
  ok(!res.isNewContact && !res.autoReply && dbAll("SELECT id FROM ll_messages WHERE contact_id=? AND direction='out'", [res.contactId]).length === 1,
     'second message in the same conversation → no second auto reply');
  ok(!ll.importMessage(uid, msg('c3', { direction: 'out', ext_id: 'c3-1' })).autoReply, 'own outgoing message → no auto reply');
  ok(!ll.importMessage(uid, msg('c4', { channel: 'manual' })).autoReply, 'entered by hand → no auto reply');

  // only for certain ads
  const other = ll.adFor(uid, { ad_ref: '777', title: 'Anderes Zimmer' });
  db.run('UPDATE ll_templates SET ad_ids_json=? WHERE id=?', [JSON.stringify([other]), tpls[0].id]);
  ok(!ll.importMessage(uid, msg('c5')).autoReply, 'template limited to another ad → no auto reply');
  ok(ll.importMessage(uid, msg('c6', { ad: { ad_ref: '777', title: 'Anderes Zimmer' } })).autoReply, 'matching ad → auto reply');

  // stage only moves forward (won/lost always)
  const cid = ll.importMessage(uid, msg('c7')).contactId;
  db.run('UPDATE ll_contacts SET stage_id=? WHERE id=?', [stage('Besichtigung'), cid]);
  const c = () => dbGet('SELECT * FROM ll_contacts WHERE id=?', [cid]);
  ll.addReply(uid, c(), 'x', { template: ll.templatesOf(uid)[0] });
  ok(c().stage_id === stage('Besichtigung'), '"Erste Antwort" does not move a contact back');
  ll.addReply(uid, c(), 'x', { template: ll.templatesOf(uid)[2] });
  ok(c().stage_id === stage('Absage'), '"Absage" always applies');
  ll.addReply(uid, c(), 'x', { template: ll.templatesOf(uid)[1] });
  ok(c().stage_id === stage('Absage'), 'from a closed stage, open stages do not apply');

  // isolation: another landlord gets their own starter templates, nothing auto
  ok(ll.templatesOf(8).every(t => !t.auto_first) && ll.templatesOf(8).length === 3, 'other landlord: own templates');
  // retention: inactive longer than the period → deleted, except "Zusage"; 0 = never
  const R = 9, rs = ll.stagesOf(R), won = rs.find(s => s.kind === 'won').id;
  const mk = (conv, ago, stageId) => {
    const id = ll.importMessage(R, msg(conv, { sent_at: '2020-01-01 00:00:00' })).contactId;
    db.run(`UPDATE ll_contacts SET last_message_at=datetime('now', ?), updated_at=datetime('now', ?), created_at=datetime('now', ?)${stageId ? ', stage_id=' + stageId : ''} WHERE id=?`,
      [ago, ago, ago, id]);
    return id;
  };
  const old = mk('r1', '-200 days'), oldWon = mk('r2', '-400 days', won), fresh = mk('r3', '-10 days'), soon = mk('r4', '-175 days');
  const exists = id => !!dbGet('SELECT id FROM ll_contacts WHERE id=?', [id]);
  ok(JSON.stringify(ll.expiredIds(R, 6, 14).sort()) === JSON.stringify([old, soon].sort()), 'due within 14 days: the old one and the one about to expire');
  ll.purgeExpired();
  ok(!exists(old) && exists(oldWon) && exists(fresh) && exists(soon), 'purge: inactive > 6 months deleted, "Zusage" and recent ones kept');
  ok(!dbGet('SELECT id FROM ll_messages WHERE contact_id=?', [old]), 'messages of deleted contacts are gone');
  db.run('UPDATE ll_settings SET retention_months=0 WHERE user_id=?', [R]);
  db.run("UPDATE ll_contacts SET updated_at=datetime('now','-3 years'), last_message_at=datetime('now','-3 years') WHERE id=?", [fresh]);
  ll.purgeExpired();
  ok(exists(fresh), 'retention "never" → nothing deleted');
  ok(dbGet('SELECT COUNT(*) AS n FROM ll_contacts WHERE user_id=7').n > 0, 'other landlords untouched');

  if (fails) console.log(`${fails} FAILS`);
})().catch(e => { console.log('ERR', e && (e.stack || e.message || e)); process.exit(1); });
