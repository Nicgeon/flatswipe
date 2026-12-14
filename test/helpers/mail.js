// Test-Postfach für den E-Mail-Anschluss: IMAP (hoodiecrow, nur im Speicher) und SMTP (smtp-server),
// beide auf 127.0.0.1 ohne TLS – der Test-Server läuft dafür mit LL_MAIL_ALLOW_PRIVATE=1 und LL_MAIL_INSECURE=1.
const hoodiecrow = require('hoodiecrow-imap');
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');
const MailComposer = require('nodemailer/lib/mail-composer');

const MAIL_ENV = { LL_MAIL_ALLOW_PRIVATE: '1', LL_MAIL_INSECURE: '1' };

// wie echte Mails: Umlaute in Kopfzeilen kodiert (RFC 2047)
async function rawMail({ from, replyTo, to = 'vera@example.org', subject, body, id, inReplyTo, date = new Date() }) {
  return (await new MailComposer({ from, replyTo, to, subject, text: body, date, messageId: id || `<${Math.random().toString(36).slice(2)}@test.example>`,
    ...(inReplyTo ? { inReplyTo } : {}) }).compile().build()).toString();
}
const imapDate = d => {
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}-${M[d.getUTCMonth()]}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
};

async function startMailServers({ user = 'vera@example.org', pass = 'postfach-geheim-1' } = {}) {
  const imap = hoodiecrow({
    plugins: ['IDLE', 'SPECIAL-USE', 'UIDPLUS', 'ENABLE', 'ID'],
    users: { [user]: { password: pass } },
    storage: { INBOX: { messages: [] }, '': { separator: '/', folders: { Gesendet: { 'special-use': '\\Sent', messages: [] } } } },
  });
  await new Promise(r => imap.listen(0, '127.0.0.1', r));
  const sent = [];
  const creds = { user, pass };
  const smtp = new SMTPServer({
    secure: false, disabledCommands: ['STARTTLS'], authMethods: ['PLAIN', 'LOGIN'], allowInsecureAuth: true, logger: false,
    onAuth(auth, session, cb) { cb(auth.username === creds.user && auth.password === creds.pass ? null : new Error('Invalid username or password'), { user: auth.username }); },
    onData(stream, session, cb) {
      const chunks = [];
      stream.on('data', c => chunks.push(c));
      stream.on('end', async () => { const raw = Buffer.concat(chunks); sent.push({ envelope: session.envelope, raw: raw.toString(), mail: await simpleParser(raw) }); cb(); });
    },
  });
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  return {
    imapPort: imap.address().port, smtpPort: smtp.server.address().port, user, pass, sent, imap,
    // neue Mail in den Posteingang (internalDate = Eingang beim Mailserver)
    async deliver(o) { imap.appendMessage(imap.getMailbox('INBOX'), [], imapDate(o.date || new Date()), await rawMail(o)); },
    inbox: () => imap.getMailbox('INBOX').messages,
    sentFolder: () => imap.getMailbox('Gesendet').messages,
    setPassword(p) { creds.pass = p; imap.users[user].password = p; },
    stop: () => new Promise(r => { smtp.close(() => imap.close(() => r())); }),
  };
}

module.exports = { startMailServers, rawMail, MAIL_ENV };
