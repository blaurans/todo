import express from 'express';
import helmet from 'helmet';
import cookieSession from 'cookie-session';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import { createAuthHandlers } from './auth.js';
import { createGoogleAuth } from './google.js';
import {
  HttpError,
  assertKnownFields,
  parseCompletion,
  parsePositiveInteger,
  parseText,
  requireBody,
} from './validation.js';

const SESSION_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_RATE_LIMIT_MAX = 300;
const DEFAULT_RATE_LIMIT_WINDOW = 15 * 60 * 1000;
const AUTH_RATE_LIMIT_MAX = 30;

export function createApp({
  databasePath = ':memory:',
  googleAuth = createGoogleAuth({}),
  sessionSecret = process.env.SESSION_SECRET,
  secureCookies,
  appOrigin = process.env.APP_ORIGIN ?? '',
  allowedEmails = process.env.ALLOWED_EMAILS,
  allowedDomains = process.env.ALLOWED_DOMAINS,
  legacyOwnerEmail = process.env.LEGACY_OWNER_EMAIL,
  rateLimitMax = Number(process.env.RATE_LIMIT_MAX ?? DEFAULT_RATE_LIMIT_MAX),
  rateLimitWindow = Number(process.env.RATE_LIMIT_WINDOW_MS ?? DEFAULT_RATE_LIMIT_WINDOW),
} = {}) {
  if (typeof sessionSecret !== 'string' || sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET est requis et doit contenir au moins 32 caractères.');
  }

  const app = express();
  app.disable('x-powered-by');
  // Un seul saut de proxy : Caddy transmet l'adresse client dans X-Forwarded-For.
  app.set('trust proxy', 1);

  const useSecureCookies = secureCookies
    ?? parseBoolean(process.env.COOKIE_SECURE)
    ?? process.env.NODE_ENV === 'production';

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          connectSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: null,
        },
      },
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );

  app.use(
    cookieSession({
      // Le préfixe __Host- impose Secure, Path=/ et l'absence de Domain.
      name: useSecureCookies ? '__Host-todo.sid' : 'todo.sid',
      keys: [sessionSecret],
      maxAge: SESSION_MAX_AGE,
      httpOnly: true,
      secure: useSecureCookies,
      sameSite: 'lax',
      path: '/',
    }),
  );

  app.use((request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Défense en profondeur contre les requêtes cross-site sur les routes mutantes.
  app.use((request, response, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) {
      return next();
    }

    const fetchSite = request.get('sec-fetch-site');
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      throw new HttpError(403, 'Requête cross-site refusée.');
    }

    const origin = request.get('origin');
    if (!origin) {
      return next();
    }

    const allowedOrigins = new Set([`${request.protocol}://${request.get('host')}`]);
    if (appOrigin) {
      allowedOrigins.add(appOrigin.replace(/\/$/, ''));
    }
    if (!allowedOrigins.has(origin)) {
      throw new HttpError(403, 'Origine de la requête non autorisée.');
    }

    next();
  });

  app.use(express.json({ limit: '16kb', strict: true }));

  const apiLimiter = createRateLimiter({
    windowMs: rateLimitWindow,
    max: rateLimitMax,
    prefix: 'api:',
  });
  const authLimiter = createRateLimiter({
    windowMs: rateLimitWindow,
    max: AUTH_RATE_LIMIT_MAX,
    prefix: 'auth:',
  });

  app.use('/auth', authLimiter);
  app.use(['/api/lists', '/api/tasks', '/api/auth'], apiLimiter);

  const database = openDatabase(databasePath);
  app.locals.database = database;

  const auth = createAuthHandlers({
    database,
    googleAuth,
    allowedEmails: parseList(allowedEmails),
    allowedDomains: parseList(allowedDomains),
    legacyOwnerEmail,
  });

  const now = () => new Date().toISOString();

  const listCounts = `
    SELECT
      l.id,
      l.name,
      COUNT(t.id) AS task_count,
      COALESCE(SUM(CASE WHEN t.completed = 0 THEN 1 ELSE 0 END), 0) AS open_count
    FROM lists AS l
    LEFT JOIN tasks AS t ON t.list_id = l.id
  `;

  function mapList(row) {
    return {
      id: row.id,
      name: row.name,
      taskCount: Number(row.task_count ?? 0),
      openCount: Number(row.open_count ?? 0),
    };
  }

  function mapTask(row) {
    return {
      id: row.id,
      listId: row.list_id,
      title: row.title,
      completed: Boolean(row.completed),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function findListOrFail(id, userId) {
    const list = database
      .prepare('SELECT id FROM lists WHERE id = ? AND user_id = ?')
      .get(id, userId);
    if (!list) throw new HttpError(404, 'Liste introuvable.');
    return list;
  }

  function findTaskOrFail(id, userId) {
    const task = database
      .prepare(`
        SELECT t.*
        FROM tasks AS t
        JOIN lists AS l ON l.id = t.list_id
        WHERE t.id = ? AND l.user_id = ?
      `)
      .get(id, userId);
    if (!task) throw new HttpError(404, 'Tâche introuvable.');
    return task;
  }

  app.get('/api/health', (request, response) => {
    response.json({ status: 'ok' });
  });

  app.get('/auth/google', auth.login);
  app.get('/auth/google/callback', auth.callback);
  app.get('/api/auth/me', auth.me);
  app.post('/api/auth/logout', auth.logout);

  app.use('/api/lists', auth.requireAuth);
  app.use('/api/tasks', auth.requireAuth);

  app.get('/api/lists', (request, response) => {
    const rows = database
      .prepare(`${listCounts} WHERE l.user_id = ? GROUP BY l.id ORDER BY l.created_at ASC, l.id ASC`)
      .all(request.user.id);
    response.json({ lists: rows.map(mapList) });
  });

  app.post('/api/lists', (request, response) => {
    const body = requireBody(request.body);
    assertKnownFields(body, ['name']);
    const name = parseText(body.name, 'Le nom de la liste', 80);
    const result = database
      .prepare('INSERT INTO lists (name, user_id) VALUES (?, ?)')
      .run(name, request.user.id);
    const row = database
      .prepare('SELECT id, name, 0 AS task_count, 0 AS open_count FROM lists WHERE id = ? AND user_id = ?')
      .get(result.lastInsertRowid, request.user.id);
    response.status(201).json({ list: mapList(row) });
  });

  app.patch('/api/lists/:id', (request, response) => {
    const id = parsePositiveInteger(request.params.id, 'Identifiant de liste');
    findListOrFail(id, request.user.id);
    const body = requireBody(request.body);
    assertKnownFields(body, ['name']);
    const name = parseText(body.name, 'Le nom de la liste', 80);
    database
      .prepare('UPDATE lists SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(name, now(), id, request.user.id);
    const row = database
      .prepare(`${listCounts} WHERE l.id = ? AND l.user_id = ? GROUP BY l.id`)
      .get(id, request.user.id);
    response.json({ list: mapList(row) });
  });

  app.delete('/api/lists/:id', (request, response) => {
    const id = parsePositiveInteger(request.params.id, 'Identifiant de liste');
    findListOrFail(id, request.user.id);
    database.prepare('DELETE FROM lists WHERE id = ? AND user_id = ?').run(id, request.user.id);
    response.status(204).end();
  });

  app.get('/api/tasks', (request, response) => {
    const listId = parsePositiveInteger(request.query.listId, 'Identifiant de liste');
    findListOrFail(listId, request.user.id);
    const rows = database
      .prepare('SELECT * FROM tasks WHERE list_id = ? ORDER BY created_at ASC, id ASC')
      .all(listId);
    response.json({ tasks: rows.map(mapTask) });
  });

  app.post('/api/tasks', (request, response) => {
    const body = requireBody(request.body);
    assertKnownFields(body, ['listId', 'title']);
    const listId = parsePositiveInteger(body.listId, 'Identifiant de liste');
    findListOrFail(listId, request.user.id);
    const title = parseText(body.title, 'Le titre de la tâche', 240);
    const result = database
      .prepare('INSERT INTO tasks (list_id, title) VALUES (?, ?)')
      .run(listId, title);
    const row = database.prepare('SELECT * FROM tasks WHERE id = ?').get(result.lastInsertRowid);
    response.status(201).json({ task: mapTask(row) });
  });

  app.patch('/api/tasks/:id', (request, response) => {
    const id = parsePositiveInteger(request.params.id, 'Identifiant de tâche');
    const current = findTaskOrFail(id, request.user.id);
    const body = requireBody(request.body);
    assertKnownFields(body, ['title', 'completed']);
    if (!Object.hasOwn(body, 'title') && !Object.hasOwn(body, 'completed')) {
      throw new HttpError(400, 'Aucune modification fournie.');
    }

    const title = Object.hasOwn(body, 'title')
      ? parseText(body.title, 'Le titre de la tâche', 240)
      : current.title;
    const completed = Object.hasOwn(body, 'completed')
      ? parseCompletion(body.completed)
      : current.completed;
    database
      .prepare('UPDATE tasks SET title = ?, completed = ?, updated_at = ? WHERE id = ?')
      .run(title, completed, now(), id);
    const row = database.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    response.json({ task: mapTask(row) });
  });

  app.delete('/api/tasks/:id', (request, response) => {
    const id = parsePositiveInteger(request.params.id, 'Identifiant de tâche');
    findTaskOrFail(id, request.user.id);
    database.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    response.status(204).end();
  });

  app.use('/api', (request, response) => {
    throw new HttpError(404, 'Route API introuvable.');
  });

  const publicDirectory = fileURLToPath(new URL('../public/', import.meta.url));
  app.use(express.static(publicDirectory, { dotfiles: 'deny', index: 'index.html' }));
  app.get('/{*splat}', (request, response) => {
    response.sendFile('index.html', { root: publicDirectory });
  });

  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);

    if (error instanceof HttpError) {
      return response.status(error.status).json({ error: { message: error.message } });
    }

    if (error?.type === 'entity.parse.failed') {
      return response.status(400).json({ error: { message: 'JSON invalide.' } });
    }
    if (error?.type === 'entity.too.large') {
      return response.status(413).json({ error: { message: 'Requête trop volumineuse.' } });
    }

    console.error('Erreur serveur non gérée', error);
    response.status(500).json({ error: { message: 'Erreur interne du serveur.' } });
  });

  return app;
}

function parseList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }

  return String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseBoolean(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function createRateLimiter({ windowMs, max, prefix = '' }) {
  const clients = new Map();

  return (request, response, next) => {
    const now = Date.now();
    if (clients.size > 2000) {
      for (const [key, entry] of clients) {
        if (entry.resetAt <= now) clients.delete(key);
      }
    }

    const identity = request.session?.userId ? `user:${request.session.userId}` : `ip:${request.ip}`;
    const key = `${prefix}${identity}`;
    let entry = clients.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      clients.set(key, entry);
    }

    entry.count += 1;
    response.setHeader('RateLimit-Limit', String(max));
    response.setHeader('RateLimit-Remaining', String(Math.max(0, max - entry.count)));
    response.setHeader('RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      response.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      return next(new HttpError(429, 'Trop de requêtes. Réessayez plus tard.'));
    }

    return next();
  };
}
