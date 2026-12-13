// Configuration lue depuis l'environnement (fichier .env en local)
require('dotenv').config();

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variable d'environnement manquante : ${name}`);
  }
  return value;
}

module.exports = {
  port: Number(process.env.PORT || 3000),
  databaseUrl: required('DATABASE_URL'),
  jwtSecret: required('JWT_SECRET'),
  storageDir: process.env.STORAGE_DIR || '../storage',
  // true si le site est servi en HTTPS (cookie de session « Secure »)
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  // Durée de validité d'une invitation, en jours
  invitationDays: Number(process.env.INVITATION_DAYS || 7),
  // Serveur d'envoi des e-mails (facultatif) : voir services/mailer.js
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER || '',
    password: process.env.SMTP_PASSWORD || '',
    from: process.env.MAIL_FROM || '',
  },
};
