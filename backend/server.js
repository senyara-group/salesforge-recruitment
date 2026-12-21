require('./instrument');
const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
 
const app = express();
app.disable('etag'); // désactive l'ETag auto d'Express (source des 304 sur /api/* avec données dynamiques)
// Compression gzip des réponses texte (HTML, CSS, JS, JSON) : pages et design system ~5x plus légers.
app.use(require('compression')());
// En-têtes de sécurité : pas d'interprétation de type, pages encadrables uniquement par le
// site lui-même (la coque charge les espaces en iframe), référent réduit, HTTPS forcé en production.
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Caméra et micro : uniquement pour le pitch vidéo candidat, sur le site lui-même.
  res.set('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  if (req.headers['x-forwarded-proto'] === 'https') res.set('Strict-Transport-Security', 'max-age=15552000');
  next();
});
app.use(cors());
app.use('/api/stripe/webhook', express.raw({ type: 'application/json' }));
app.use(require('./middleware/jsonBodyParser'));
app.use((req, res, next) => {
  if (req.path.endsWith('.html') || req.path === '/') {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
  } else if (req.path.startsWith('/api/')) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
  }
  next();
});
app.use(express.static(path.join(__dirname, '../frontend')));
 
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/swipsales_landing.html'));
});
 
// Config publique pour le frontend (clé anonyme Supabase : conçue pour être publique, protégée par RLS)
app.get('/api/config', (req, res) => {
  res.json({
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
    AUTOMATION_ENABLED: process.env.BREVO_OUTBOX_ENABLED === 'true'
  });
});
 
// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/candidats', require('./routes/candidats'));
app.use('/api/recruteurs', require('./routes/recruteurs'));
app.use('/api/offres', require('./routes/offres'));
app.use('/api/matchs', require('./routes/matchs'));
app.use('/api/candidatures', require('./routes/candidatures'));
app.use('/api/swipes', require('./routes/swipes'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/abonnements', require('./routes/abonnements'));
app.use('/api/automation', require('./routes/automation'));
app.use('/api/coaching', require('./routes/coaching'));
app.use('/api/bilan-carriere', require('./routes/bilanCarriere'));
app.use('/api/community', require('./routes/community'));
app.use('/api/stripe', require('./routes/stripe'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/assistant', require('./routes/assistant'));
app.use('/api/adn-approfondi', require('./routes/deepAdn'));
app.use('/api/disc', require('./routes/disc'));
app.use('/api/pitch-video', require('./routes/pitchVideo'));
 
// Doit etre place APRES toutes les routes, mais avant tout autre gestionnaire
// d'erreurs personnalise : capture les erreurs non gerees et les envoie a Sentry.
const Sentry = require('@sentry/node');
Sentry.setupExpressErrorHandler(app);

app.use(require('./middleware/apiErrorHandler'));

const PORT = process.env.PORT || 3000;
 
if (require.main === module) {
  app.listen(PORT, () => console.log(`Serveur sur port ${PORT}`));
}
 
module.exports = app;
