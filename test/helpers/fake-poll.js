// Preloaded into the test server (node -r): search agents get fixed results from the JSON file in
// $FAKE_POLL ({ "<agent label>": [listing data …] }) instead of fetching real portals.
// Everything after the fetch – linking, duplicates, visibility, notifications – runs for real.
const fs = require('fs');
const poller = require('../../server/poller');

poller.pollSearchJob = async (job, exists, insert) => {
  const plan = JSON.parse(fs.readFileSync(process.env.FAKE_POLL, 'utf8'))[job.label] || [];
  let newCount = 0;
  for (const d of plan) {
    if (exists(d.url)) continue;
    insert({ status: 'active', images_json: '[]', tags_json: '[]', ...d });
    newCount++;
  }
  return { newCount, totalFound: plan.length };
};

// Ortssuche ohne Netz: feste Orte (Kleinanzeigen-IDs wie im echten Leben)
const FAKE_PLACES = [{ id: 1, label: 'Bremen' }, { id: 41, label: 'Neustadt - Bremen' }, { id: 42, label: '28199 Neustadt' }, { id: 917, label: 'Bad Oldesloe - Schleswig-Holstein' }];
poller.lookupPlaces = async q => FAKE_PLACES.filter(p => p.label.toLowerCase().includes(String(q).toLowerCase()));
