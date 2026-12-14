// Vermieter-Profil: Feldtypen, Umstellung alter Freitexte (ohne Verlust), Übernahme aus Nachrichten
// (nur in leere Felder, nur eindeutig, nie über Eingetragenes), Anzeige für Tabelle/Druck.
// Alle Texte und Adressen sind erfunden.
const initSqlJs = require('sql.js');
const { extract } = require('../../server/ll-extract');
const Profile = require('../../server/ll-profile');
const Landlord = require('../../server/landlord');
let fails = 0; const ok = (c, m) => { console.log((c ? '✓ ' : '✗ ') + m); if (!c) fails++; };
const by = list => Object.fromEntries(list.map(s => [s.field, s]));

(async () => {
  // ── Erkennung: typisierte Werte, Verneinung ──
  let s = by(extract(['Wir sind zu zweit, mit unserem Hund. Ich bin Raucherin, mein Mann nicht. Ich arbeite als Erzieherin, Nettoeinkommen 2.350 €. Keine Bürgschaft nötig.']));
  ok(s.persons.value === 2 && s.pets.value === 'yes' && s.pets.note === 'Hund' && s.smoker.value === 'yes', 'Zahl und Ja/Nein: ' + JSON.stringify([s.persons?.value, s.pets?.value, s.smoker?.value]));
  ok(s.income.value === 2350 && s.income.display === '2.350 €' && s.occupation.value === 'Erzieherin', 'Einkommen als Zahl, Tätigkeit');
  ok(s.guarantor.value === 'no', '"Keine Bürgschaft" → Nein');
  s = by(extract(['Wir haben keine Haustiere und keine Kinder, ohne Jobcenter.']));
  ok(s.pets.value === 'no' && s.children.value === 0 && !s.cost_coverage, '"keine Haustiere", "keine Kinder" → Nein/0; "ohne Jobcenter" ist kein Amt');
  s = by(extract(['Ich habe einen Hund und eine Katze.']));
  ok(s.pets.value === 'yes' && s.pets.note === 'Hund, Katze', 'mehrere Tiere → eine Angabe mit Einzelheit: ' + s.pets.note);
  ok(extract(['Wie viel Kaution? Gruß Kim']).length === 0, 'harmlose Nachricht liefert nichts');

  // Verneinung in allen Wortstellungen, Fragen sind keine Angaben, Uhrzeiten sind keine Einzugsdaten
  const one = (text, field) => { const hit = extract([text]).find(x => x.field === field); return hit ? hit.value : undefined; };
  ok(one('Ich bin kein Raucher.', 'smoker') === 'no', '"kein Raucher" → Nein');
  ok(one('Nicht-Raucherin hier.', 'smoker') === 'no' && one('Wir sind Nichtraucher.', 'smoker') === 'no', '"Nicht-Raucherin", "Nichtraucher" → Nein');
  ok(one('Wir rauchen nicht.', 'smoker') === 'no' && one('Ich rauche nicht.', 'smoker') === 'no', '"rauchen nicht" → Nein');
  ok(one('Ich bin Raucherin.', 'smoker') === 'yes', '"Raucherin" → Ja');
  ok(one('Haustiere habe ich keine.', 'pets') === 'no', '"Haustiere habe ich keine" → Nein');
  ok(one('Wir haben eine Katze.', 'pets') === 'yes', '"Katze" → Ja');
  ok(one('Eine Bürgschaft ist nicht möglich.', 'guarantor') === 'no', '"Bürgschaft ist nicht möglich" → Nein');
  ok(one('Sind Haustiere erlaubt?', 'pets') === undefined, 'Frage nach Haustieren ist keine Angabe');
  ok(one('Darf ich meinen Hund mitbringen?', 'pets') === undefined, 'Frage nach dem Hund ist keine Angabe');
  ok(one('Brauchen Sie eine Bürgschaft?', 'guarantor') === undefined, 'Frage nach der Bürgschaft ist keine Angabe');
  ok(one('Sind Sie Raucher?', 'smoker') === undefined, 'Frage nach dem Rauchen ist keine Angabe');
  ok(one('Ich könnte ab 15.30 Uhr kommen.', 'move_in') === undefined && one('Besichtigung von 9.30 bis 11 Uhr?', 'move_in') === undefined, 'Uhrzeit ist kein Einzugsdatum');
  ok(one('Ab 1.12. würde ich einziehen.', 'move_in') === '1.12.' && one('Ab Januar.', 'move_in') === 'Januar', 'echte Einzugsdaten bleiben');
  ok(one('Ab 31.13. würde ich einziehen.', 'move_in') === undefined, 'Monat 13 gibt es nicht');

  // ── normalize: neue Form, alte Freitexte ──
  let n = Profile.normalize({});
  ok(n.profile.persons === null && n.profile.smoker === '' && n.profile.pets === '' && JSON.stringify(n.profile.docs) === '{}' && n.leftovers.length === 0, 'leeres Profil: alles offen');
  n = Profile.normalize({ smoker: 'Nein', pets: 'Katze, klein', persons: 'zu zweit', children: '2 Kinder', income: '1.800 €', cost_coverage: 'Jobcenter', phone: '0151 1', guarantor: 'Eltern bürgen', move_in: 'ab sofort' });
  const p = n.profile;
  ok(p.smoker === 'no' && p.pets === 'yes' && p.pets_note === 'Katze, klein' && p.persons === 2 && p.children === 2 && p.income === 1800, 'alte Freitexte → Typen: ' + JSON.stringify([p.smoker, p.pets, p.persons, p.children, p.income]));
  ok(p.cost_coverage === 'yes' && p.cost_coverage_note === 'Jobcenter' && p.move_in === 'ab sofort' && p.phone === '0151 1', 'Kostenübernahme: Ja + Einzelheit; Text bleibt Text');
  ok(p.guarantor === '' && n.leftovers.length === 1 && /Bürgschaft: Eltern bürgen/.test(n.leftovers[0]), 'was nicht passt, geht nicht verloren: ' + JSON.stringify(n.leftovers));
  ok(Profile.normalize({ children: 'keine' }).profile.children === 0 && Profile.normalize({ pets: 'keine' }).profile.pets === 'no', '"keine" → 0 bzw. Nein');
  n = Profile.normalize({ persons: '2, mit Baby', income: 'ca. 2000 + Kindergeld' });
  ok(n.profile.persons === 2 && n.profile.income === 2000 && n.leftovers.length === 2, 'Zusätze im Zahlenfeld landen in den Resten: ' + JSON.stringify(n.leftovers));
  ok(Profile.normalize(JSON.parse(JSON.stringify(p))).leftovers.length === 0 && JSON.stringify(Profile.normalize(p).profile) === JSON.stringify(p), 'normalize ist idempotent');
  ok(JSON.stringify(Profile.normalize({ phone: 'x'.repeat(500), docs: { schufa: 1, hacker: 1 }, bogus: 1 }).profile).length < 800 && !('bogus' in Profile.normalize({ bogus: 1 }).profile), 'Längen begrenzt, Unbekanntes verworfen');

  // ── applyInput: Typen, "von Hand"-Merker, Quelle entfällt ──
  let cur = Profile.normalize({}).profile;
  Profile.autoFill(cur, extract(['Ich verdiene 1.800 € netto, wir sind zu dritt.']));
  ok(cur.income === 1800 && cur.persons === 3 && cur._auto.income && cur._auto.persons, 'Übernahme setzt Quelle');
  cur = Profile.applyInput(cur, { persons: '4', pets: true, pets_note: 'Hund', smoker: 'Nein', income: '' }).profile;
  ok(cur.persons === 4 && !cur._auto.persons && cur.pets === 'yes' && cur.pets_note === 'Hund' && cur.smoker === 'no' && cur.income === null && cur._auto.income === undefined,
     'Eingabe: Zahl, Ja/Nein, Einzelheit; Quelle entfällt auch beim Leeren');
  cur = Profile.applyInput(cur, { pets: 'no' }).profile;
  ok(cur.pets === 'no' && cur.pets_note === '', 'Nein löscht die Einzelheit');
  ok(Profile.applyInput(cur, { persons: 9999 }).profile.persons === 20 && Profile.applyInput(cur, { persons: -3 }).profile.persons === 1, 'Zahlen innerhalb der Grenzen');
  ok(Profile.applyInput(cur, { smoker: 'vielleicht' }).profile.smoker === '', 'unbekannter Wert → offen');

  // ── autoFill: nur leer, nur eindeutig, nie über Eingetragenes ──
  let q = Profile.normalize({}).profile;
  let filled = Profile.autoFill(q, extract(['Rufen Sie mich an: 0151 1111111', 'Oder unter 0170 2222222. Ich bin Nichtraucher.']));
  ok(!filled.includes('phone') && q.phone === '', 'zwei verschiedene Nummern → nicht übernommen (Vorschlag bleibt)');
  ok(filled.includes('smoker') && q.smoker === 'no', 'eindeutige Angabe wird übernommen');
  filled = Profile.autoFill(q, extract(['Ich bin Nichtraucher.', 'Mein Partner ist Raucher.']));
  ok(filled.length === 0 && q.smoker === 'no', 'schon gefüllt: nichts überschrieben');
  const q2 = Profile.normalize({}).profile;
  filled = Profile.autoFill(q2, extract(['Ich bin Nichtraucher.', 'Mein Partner ist Raucher.']));
  ok(!filled.includes('smoker') && q2.smoker === '', 'Ja und Nein zugleich → Widerspruch, nichts übernommen');
  const q3 = Profile.applyInput(Profile.normalize({}).profile, { smoker: '' }).profile;   // bewusst leer gelassen
  filled = Profile.autoFill(q3, extract(['Ich bin Nichtraucher.']));
  ok(filled.length === 0 && q3.smoker === '', 'von Hand geleerte Felder bleiben leer');
  const pend = Profile.pending(q3, extract(['Ich bin Nichtraucher. Wir sind zu zweit.']));
  ok(pend.map(x => x.field).join() === 'persons', 'offene Vorschläge: nur Neues, nichts für bewusst geleerte Felder: ' + pend.map(x => x.field));
  const q4 = Profile.applyInput(Profile.normalize({}).profile, { phone: '0170 1' }).profile;
  ok(Profile.pending(q4, extract(['Tel. 0151 23456789'])).map(x => x.field).join() === 'phone', 'abweichender Wert zu einem eingetragenen Feld bleibt Vorschlag');

  // ── Anzeige ──
  const show = Profile.normalize({ smoker: 'Nein', pets: 'Katze', income: 1800, persons: 2, cost_coverage: 'Jobcenter', children: 0 }).profile;
  ok(Profile.show(show, 'smoker') === 'Nein' && Profile.show(show, 'pets') === 'Ja (Katze)' && Profile.show(show, 'income') === '1.800 €'
     && Profile.show(show, 'persons') === '2' && Profile.show(show, 'children') === '0' && Profile.show(show, 'guarantor') === '', 'Anzeige für Tabelle und Druck (offen = leer)');

  // ── mit echter Datenbank: Umstellung alter Zeilen, Übernahme beim Import ──
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  const dbAll = (sql, p = []) => { const st = db.prepare(sql); st.bind(p); const rows = []; while (st.step()) rows.push(st.getAsObject()); st.free(); return rows; };
  const dbGet = (sql, p = []) => dbAll(sql, p)[0] || null;
  const dbRun = (sql, p = []) => { db.run(sql, p); return { lastInsertRowid: db.exec('SELECT last_insert_rowid()')[0].values[0][0] }; };
  let ll = Landlord.init(db, { dbAll, dbGet, dbRun });
  const uid = 5;
  const old = JSON.stringify({ phone: '0151 9', smoker: 'Nein', pets: 'Hund', persons: 'zu zweit', guarantor: 'Eltern bürgen', docs: { schufa: true } });
  db.run("INSERT INTO ll_contacts (user_id,name,channel,profile_json,notes) VALUES (?,?,?,?,?)", [uid, 'Alt', 'manual', old, 'Notiz von früher']);
  db.run("INSERT INTO ll_contacts (user_id,name,channel,profile_json) VALUES (?,?,?,?)", [uid, 'Leer', 'manual', '{}']);
  db.run("INSERT INTO ll_contacts (user_id,name,channel,profile_json) VALUES (?,?,?,?)", [uid, 'Kaputt', 'manual', 'kein json']);
  ll = Landlord.init(db, { dbAll, dbGet, dbRun });   // Server-Neustart: Umstellung läuft
  const alt = dbGet("SELECT * FROM ll_contacts WHERE name='Alt'"), ap = JSON.parse(alt.profile_json);
  ok(ap.smoker === 'no' && ap.pets === 'yes' && ap.pets_note === 'Hund' && ap.persons === 2 && ap.docs.schufa === true && Array.isArray(ap._manual), 'Datenbank: alte Zeile umgestellt');
  ok(alt.notes.startsWith('Notiz von früher') && /Aus dem alten Profil:\nBürgschaft: Eltern bürgen/.test(alt.notes), 'Datenbank: Rest hängt an den Notizen, eigene Notiz bleibt: ' + JSON.stringify(alt.notes));
  ok(JSON.parse(dbGet("SELECT profile_json FROM ll_contacts WHERE name='Kaputt'").profile_json).persons === null, 'Datenbank: kaputtes JSON → leeres Profil');
  const before = dbGet("SELECT profile_json, notes FROM ll_contacts WHERE name='Alt'");
  ll = Landlord.init(db, { dbAll, dbGet, dbRun });
  const after = dbGet("SELECT profile_json, notes FROM ll_contacts WHERE name='Alt'");
  ok(before.profile_json === after.profile_json && before.notes === after.notes, 'Umstellung läuft nur einmal (kein doppelter Eintrag in den Notizen)');

  // Import: Übernahme in das Profil, E-Mail aus dem Absender nur bei echter Adresse
  const base = { channel: 'email', direction: 'in', sent_at: '2026-12-01 10:00:00' };
  let r = ll.importMessage(uid, { ...base, mail: { ref: 'kim.beispiel@example.org', subject: 'Wohnung', msg_id: '<a@x>' }, name: 'Kim', ad: { platform: 'immoscout24', ad_ref: '77', title: 'Altbau' },
    body: 'Guten Tag, wir sind zu dritt und haben keine Haustiere. Ich verdiene 2.400 € netto.', ext_id: 'mail:1' });
  let cp = ll.profileOf(dbGet('SELECT * FROM ll_contacts WHERE id=?', [r.contactId]));
  ok(cp.persons === 3 && cp.pets === 'no' && cp.income === 2400 && cp.email === 'kim.beispiel@example.org' && cp._auto.email, 'Import: Angaben + echte Absenderadresse übernommen');
  r = ll.importMessage(uid, { ...base, mail: { ref: 'abc123@mail.kleinanzeigen.de', subject: 'Anfrage' }, name: 'Lou', ad: { platform: 'kleinanzeigen', ad_ref: '88', title: 'WG' }, body: 'Ist es noch frei?', ext_id: 'mail:2' });
  ok(ll.profileOf(dbGet('SELECT * FROM ll_contacts WHERE id=?', [r.contactId])).email === '', 'Weiterleitungs-Adresse des Portals wird nicht als E-Mail übernommen');
  const cid = r.contactId;
  ll.importMessage(uid, { ...base, mail: { ref: 'abc123@mail.kleinanzeigen.de' }, body: 'Wir sind zu zweit.', sent_at: '2026-12-01 11:00:00', ext_id: 'mail:3' });
  ll.importMessage(uid, { ...base, mail: { ref: 'abc123@mail.kleinanzeigen.de' }, body: 'Eigentlich sind wir zu viert.', sent_at: '2026-12-01 12:00:00', ext_id: 'mail:4' });
  cp = ll.profileOf(dbGet('SELECT * FROM ll_contacts WHERE id=?', [cid]));
  ok(cp.persons === 2, 'spätere, abweichende Nachricht überschreibt nichts');
  const again = ll.autoFillContact(dbGet('SELECT * FROM ll_contacts WHERE id=?', [cid]));
  ok(again.suggestions.some(x => x.field === 'persons' && x.value === 4) && again.filled.length === 0, 'die abweichende Angabe bleibt Vorschlag');

  process.exit(fails ? 1 : 0);
})();
