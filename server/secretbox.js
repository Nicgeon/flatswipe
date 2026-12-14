/**
 * secretbox.js – verschlüsselt Zugangsdaten (Vermieter-Bereich: Passwort des E-Mail-Postfachs)
 *
 * AES-256-GCM mit einem zufälligen Schlüssel, der beim ersten Gebrauch neben der Datenbank als
 * "credentials.key" (nur für den Server-Nutzer lesbar) angelegt wird. Wer die Datenbank allein hat,
 * kann damit nichts anfangen; wer Datenbank UND Schlüsseldatei hat, schon – deshalb das
 * Datenverzeichnis schützen und sichern (siehe README, "Stay safe").
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

let key = null;
function loadKey(dataDir) {
  if (key) return key;
  const file = path.join(dataDir, 'credentials.key');
  try {
    const raw = fs.readFileSync(file);
    if (raw.length === 32) return (key = raw);
  } catch (_) {}
  const fresh = crypto.randomBytes(32);
  fs.writeFileSync(file, fresh, { mode: 0o600 });
  return (key = fresh);
}

// → "v1:<iv>:<tag>:<daten>" (base64)
function seal(dataDir, plaintext) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', loadKey(dataDir), iv);
  const data = Buffer.concat([c.update(String(plaintext), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}
function open(dataDir, sealed) {
  if (!sealed) return null;
  const [v, iv, tag, data] = String(sealed).split(':');
  if (v !== 'v1') return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', loadKey(dataDir), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  } catch (_) { return null; }        // anderer Schlüssel oder beschädigt
}

module.exports = { seal, open };
