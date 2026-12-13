const express = require('express');
const config = require('./config');
const apiRouter = require('./routes');
const { ensureStorage } = require('./services/photos');

const app = express();
app.disable('x-powered-by');
// req.ip : adresse du visiteur transmise par les proxys du réseau local
app.set('trust proxy', ['loopback', 'linklocal', 'uniquelocal']);
app.use(express.json({ limit: '100kb' }));

app.get('/health', (req, res) => res.json({ status: 'ok' }));
app.use('/api', apiRouter);

app.use((req, res) => res.status(404).json({ error: 'introuvable' }));

// Gestion centralisée des erreurs (Express 5 transmet les erreurs des fonctions async)
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ error: 'erreur_serveur' });
});

ensureStorage()
  .then(() => require('./routes/files').ensureDirs())
  .then(() => {
    app.listen(config.port, () => {
      // Ouverture et clôture automatiques des concours : vérifiées chaque minute
      setInterval(() => require('./routes/contests').applySchedules().catch(err => console.error(err)), 60 * 1000);
      console.log(`API du club photo en écoute sur le port ${config.port}`);
    });
  })
  .catch(err => {
    console.error('Impossible de préparer le stockage :', err);
    process.exit(1);
  });
