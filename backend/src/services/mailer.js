// Envoi d'e-mails par le serveur SMTP déclaré dans .env (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, MAIL_FROM)
const nodemailer = require('nodemailer');
const { smtp } = require('../config');

const isConfigured = () => Boolean(smtp.host && smtp.from);

async function sendMail({ to, subject, text, replyTo }) {
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    // Jamais de mot de passe envoyé en clair
    requireTLS: Boolean(smtp.user) && smtp.port !== 465,
    auth: smtp.user ? { user: smtp.user, pass: smtp.password } : undefined,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
  try {
    await transport.sendMail({ from: smtp.from, to, subject, text, replyTo });
  } finally {
    transport.close();
  }
}

module.exports = { isConfigured, sendMail };
