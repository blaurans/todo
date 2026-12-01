import { createApp } from './app.js';
import { createGoogleAuth } from './google.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
const databasePath = process.env.DATABASE_PATH ?? '/app/data/todo.db';
const appOrigin = process.env.APP_ORIGIN ?? '';

const googleAuth = createGoogleAuth({
  clientId: process.env.GOOGLE_CLIENT_ID,
  clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  redirectUri: process.env.GOOGLE_REDIRECT_URI
    || (appOrigin ? `${appOrigin.replace(/\/$/, '')}/auth/google/callback` : ''),
});

if (!googleAuth.isConfigured) {
  console.warn(
    'Authentification Google désactivée : GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET '
    + 'et GOOGLE_REDIRECT_URI sont requis.',
  );
}

const app = createApp({
  databasePath,
  googleAuth,
  sessionSecret: process.env.SESSION_SECRET,
  appOrigin,
  allowedEmails: process.env.ALLOWED_EMAILS,
  allowedDomains: process.env.ALLOWED_DOMAINS,
  legacyOwnerEmail: process.env.LEGACY_OWNER_EMAIL,
});

const server = app.listen(port, host, () => {
  console.log(`Todo disponible sur http://${host}:${port}`);
});

function shutdown(signal) {
  console.log(`Arrêt demandé (${signal}).`);
  server.close(() => {
    app.locals.database.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
