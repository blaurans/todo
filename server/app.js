import express from 'express';
import helmet from 'helmet';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './db.js';
import {
  HttpError,
  assertKnownFields,
  parseCompletion,
  parsePositiveInteger,
  parseText,
  requireBody,
} from './validation.js';

const DAY = 24 * 60 * 60 * 1000;
const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX ?? 120);
const RATE_LIMIT_WINDOW = Number(process.env.RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000);

export function createApp({ databasePath = ':memory:' } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Un seul saut de proxy : Caddy transmet l'adresse client dans X-Forwarded-For.
  app.set('trust proxy', 1);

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

  app.use((request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(express.json({ limit: '16kb', strict: true }));

  // Limitation simple en mémoire : évite qu'un visiteur public ne remplisse la base.
  const clients = new Map();
  app.use('/api', (request, response, next) => {
    const now = Date.now();
    if (clients.size > 1000) {
      for (const [key, entry] of clients) {
        if (entry.resetAt <= now) clients.delete(key);
      }
    }

    const key = request.ip;
    let entry = clients.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW };
      clients.set(key, entry);
    }

    entry.count += 1;
    response.setHeader('RateLimit-Limit', String(RATE_LIMIT_MAX));
    response.setHeader('RateLimit-Remaining', String(Math.max(0, RATE_LIMIT_MAX - entry.count)));
    response.setHeader('RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > RATE_LIMIT_MAX) {
      response.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      return next(new HttpError(429, 'Trop de requêtes. Réessayez plus tard.'));
    }

    next();
  });

  const database = openDatabase(databasePath);
  app.locals.database = database;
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

  function findListOrFail(id) {
    const list = database.prepare('SELECT id FROM lists WHERE id = ?').get(id);
    if (!list) throw new HttpError(404, 'Liste introuvable.');
  }

  function findTaskOrFail(id) {
    const task = database.prepare('SELECT id FROM tasks WHERE id = ?').get(id);
    if (!task) throw new HttpError(404, 'Tâche introuvable.');
  }

  app.get('/api/health', (request, response) => {
    response.json({ status: 'ok' });
  });

  app.get('/api/lists', (request, response) => {
    const rows = database
      .prepare(`${listCounts} GROUP BY l.id ORDER BY l.created_at ASC, l.id ASC`)
      .all();
    response.json({ lists: rows.map(mapList) });
  });

  app.post('/api/lists', (request, response) => {
    const body = requireBody(request.body);
    assertKnownFields(body, ['name']);
    const name = parseText(body.name, 'Le nom de la liste', 80);
    const result = database
      .prepare('INSERT INTO lists (name) VALUES (?)')
      .run(name);
    const row = database
      .prepare('SELECT id, name, 0 AS task_count, 0 AS open_count FROM lists WHERE id = ?')
      .get(result.lastInsertRowid);
    response.status(201).json({ list: mapList(row) });
  });

  app.patch('/api/lists/:id', (request, response) => {
    const id = parsePositiveInteger(request.params.id, 'Identifiant de liste');
    findListOrFail(id);
    const body = requireBody(request.body);
    assertKnownFields(body, ['name']);
    const name = parseText(body.name, 'Le nom de la liste', 80);
    database.prepare('UPDATE lists SET name = ?, updated_at = ? WHERE id = ?').run(name, now(), id);
    const row = database
      .prepare(`${listCounts} WHERE l.id = ? GROUP BY l.id`)
      .get(id);
    response.json({ list: mapList(row) });
  });

  app.delete('/api/lists/:id', (request, response) => {
    const id = parsePositiveInteger(request.params.id, 'Identifiant de liste');
    findListOrFail(id);
    database.prepare('DELETE FROM lists WHERE id = ?').run(id);
    response.status(204).end();
  });

  app.get('/api/tasks', (request, response) => {
    const listId = parsePositiveInteger(request.query.listId, 'Identifiant de liste');
    findListOrFail(listId);
    const rows = database
      .prepare('SELECT * FROM tasks WHERE list_id = ? ORDER BY created_at ASC, id ASC')
      .all(listId);
    response.json({ tasks: rows.map(mapTask) });
  });

  app.post('/api/tasks', (request, response) => {
    const body = requireBody(request.body);
    assertKnownFields(body, ['listId', 'title']);
    const listId = parsePositiveInteger(body.listId, 'Identifiant de liste');
    findListOrFail(listId);
    const title = parseText(body.title, 'Le titre de la tâche', 240);
    const result = database
      .prepare('INSERT INTO tasks (list_id, title) VALUES (?, ?)')
      .run(listId, title);
    const row = database.prepare('SELECT * FROM tasks WHERE id = ?').get(result.lastInsertRowid);
    response.status(201).json({ task: mapTask(row) });
  });

  app.patch('/api/tasks/:id', (request, response) => {
    const id = parsePositiveInteger(request.params.id, 'Identifiant de tâche');
    findTaskOrFail(id);
    const body = requireBody(request.body);
    assertKnownFields(body, ['title', 'completed']);
    if (!Object.hasOwn(body, 'title') && !Object.hasOwn(body, 'completed')) {
      throw new HttpError(400, 'Aucune modification fournie.');
    }

    const current = database.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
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
    findTaskOrFail(id);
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
