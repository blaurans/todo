import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';
import { createGoogleAuth } from '../server/google.js';

const TEST_SECRET = 'test-secret-0123456789-0123456789-abcdef';

const alice = {
  sub: 'google-alice',
  email: 'alice@example.com',
  name: 'Alice Martin',
  picture: '',
};

const bob = {
  sub: 'google-bob',
  email: 'bob@example.com',
  name: 'Bob Durand',
  picture: '',
};

function createFakeGoogleAuth(usersByCode = { 'valid-code': alice }) {
  return {
    isConfigured: true,
    async createAuthorizationRequest() {
      return {
        url: 'https://accounts.google.com/o/oauth2/v2/auth?state=test-state',
        state: 'test-state',
        codeVerifier: 'test-verifier',
        nonce: 'test-nonce',
      };
    },
    async exchangeCode({ code }) {
      const user = usersByCode[code];
      if (!user) {
        throw new Error('Code OAuth invalide');
      }
      return user;
    },
  };
}

function setup(t, options = {}) {
  const app = createApp({
    databasePath: ':memory:',
    googleAuth: options.googleAuth ?? createFakeGoogleAuth(options.users),
    sessionSecret: TEST_SECRET,
    secureCookies: false,
    appOrigin: 'http://localhost',
    allowedEmails: options.allowedEmails,
    allowedDomains: options.allowedDomains,
    legacyOwnerEmail: options.legacyOwnerEmail,
    rateLimitMax: options.rateLimitMax ?? 1000,
  });
  t.after(() => app.locals.database.close());
  return { app };
}

async function login(agent, code = 'valid-code') {
  const start = await agent.get('/auth/google').expect(302);
  const state = new URL(start.headers.location).searchParams.get('state');
  await agent
    .get(`/auth/google/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`)
    .expect(302);
}

async function authenticated(t, options = {}) {
  const { app } = setup(t, options);
  const agent = request.agent(app);
  await login(agent);
  return { app, agent };
}

test('refuse les API sans authentification', async (t) => {
  const { app } = setup(t);

  await request(app).get('/api/lists').expect(401);
  await request(app).post('/api/lists').send({ name: 'Non autorisé' }).expect(401);
  await request(app).get('/api/tasks?listId=1').expect(401);
  await request(app).get('/api/auth/me').expect(401);
});

test('connecte un utilisateur Google, expose sa session puis le déconnecte', async (t) => {
  const { app } = setup(t);
  const agent = request.agent(app);

  await agent.get('/api/auth/me').expect(401);
  await login(agent);

  const me = await agent.get('/api/auth/me').expect(200);
  assert.equal(me.body.user.email, alice.email);
  assert.equal(me.body.user.name, alice.name);

  await agent.post('/api/auth/logout').expect(204);
  await agent.get('/api/auth/me').expect(401);
});

test('crée, liste, renomme et supprime une liste pour un utilisateur connecté', async (t) => {
  const { agent } = await authenticated(t);

  const created = await agent.post('/api/lists').send({ name: '  Personnel  ' }).expect(201);
  assert.equal(created.body.list.name, 'Personnel');
  assert.equal(created.body.list.taskCount, 0);
  const id = created.body.list.id;

  const listed = await agent.get('/api/lists').expect(200);
  assert.deepEqual(listed.body.lists, [created.body.list]);

  const renamed = await agent.patch(`/api/lists/${id}`).send({ name: 'Maison' }).expect(200);
  assert.equal(renamed.body.list.name, 'Maison');

  await agent.delete(`/api/lists/${id}`).expect(204);
  const empty = await agent.get('/api/lists').expect(200);
  assert.deepEqual(empty.body.lists, []);
});

test('crée, filtre, met à jour et supprime une tâche', async (t) => {
  const { agent } = await authenticated(t);
  const list = (await agent.post('/api/lists').send({ name: 'Courses' }).expect(201)).body.list;

  const created = await agent
    .post('/api/tasks')
    .send({ listId: list.id, title: '  Acheter du pain  ' })
    .expect(201);
  assert.equal(created.body.task.title, 'Acheter du pain');
  assert.equal(created.body.task.completed, false);
  assert.equal(created.body.task.listId, list.id);
  const taskId = created.body.task.id;

  const listed = await agent.get(`/api/tasks?listId=${list.id}`).expect(200);
  assert.deepEqual(listed.body.tasks, [created.body.task]);

  const updated = await agent.patch(`/api/tasks/${taskId}`).send({ completed: true }).expect(200);
  assert.equal(updated.body.task.completed, true);

  const counts = await agent.get('/api/lists').expect(200);
  assert.equal(counts.body.lists[0].taskCount, 1);
  assert.equal(counts.body.lists[0].openCount, 0);

  await agent.delete(`/api/tasks/${taskId}`).expect(204);
  const remaining = await agent.get(`/api/tasks?listId=${list.id}`).expect(200);
  assert.deepEqual(remaining.body.tasks, []);
});

test('supprimer une liste supprime ses tâches', async (t) => {
  const { agent } = await authenticated(t);
  const list = (await agent.post('/api/lists').send({ name: 'Temporaire' }).expect(201)).body.list;
  await agent.post('/api/tasks').send({ listId: list.id, title: 'Tâche liée' }).expect(201);

  await agent.delete(`/api/lists/${list.id}`).expect(204);
  await agent.get(`/api/tasks?listId=${list.id}`).expect(404);
});

test('isole les listes et les tâches entre utilisateurs', async (t) => {
  const { app } = setup(t, {
    users: { 'alice-code': alice, 'bob-code': bob },
  });

  const aliceAgent = request.agent(app);
  await login(aliceAgent, 'alice-code');
  const list = (await aliceAgent.post('/api/lists').send({ name: 'Liste Alice' }).expect(201)).body.list;
  const task = (await aliceAgent
    .post('/api/tasks')
    .send({ listId: list.id, title: 'Tâche Alice' })
    .expect(201)).body.task;

  const bobAgent = request.agent(app);
  await login(bobAgent, 'bob-code');

  const bobLists = await bobAgent.get('/api/lists').expect(200);
  assert.deepEqual(bobLists.body.lists, []);
  await bobAgent.get(`/api/tasks?listId=${list.id}`).expect(404);
  await bobAgent.patch(`/api/lists/${list.id}`).send({ name: 'Piraté' }).expect(404);
  await bobAgent.delete(`/api/lists/${list.id}`).expect(404);
  await bobAgent.patch(`/api/tasks/${task.id}`).send({ completed: true }).expect(404);
  await bobAgent.delete(`/api/tasks/${task.id}`).expect(404);
  await bobAgent.post('/api/tasks').send({ listId: list.id, title: 'Intrusion' }).expect(404);

  const aliceLists = await aliceAgent.get('/api/lists').expect(200);
  assert.equal(aliceLists.body.lists.length, 1);
  assert.equal(aliceLists.body.lists[0].taskCount, 1);
});

test('refuse un compte Google absent de la liste d’autorisation', async (t) => {
  const { app } = setup(t, { allowedEmails: 'allowed@example.com' });
  const agent = request.agent(app);
  const start = await agent.get('/auth/google').expect(302);
  const state = new URL(start.headers.location).searchParams.get('state');

  const response = await agent
    .get(`/auth/google/callback?code=valid-code&state=${encodeURIComponent(state)}`)
    .expect(302);
  assert.equal(response.headers.location, '/?auth=forbidden');
  await agent.get('/api/auth/me').expect(401);
});

test('refuse un état OAuth invalide', async (t) => {
  const { app } = setup(t);
  const agent = request.agent(app);

  await agent.get('/auth/google').expect(302);
  const response = await agent
    .get('/auth/google/callback?code=valid-code&state=mauvais-etat')
    .expect(302);
  assert.equal(response.headers.location, '/?auth=invalid');
  await agent.get('/api/auth/me').expect(401);
});

test('refuse une requête mutante cross-site', async (t) => {
  const { agent } = await authenticated(t);

  await agent
    .post('/api/lists')
    .set('Origin', 'https://evil.example')
    .send({ name: 'CSRF' })
    .expect(403);
});

test('rattache les listes historiques à LEGACY_OWNER_EMAIL', async (t) => {
  const { app } = setup(t, { legacyOwnerEmail: alice.email });
  app.locals.database.prepare('INSERT INTO lists (name) VALUES (?)').run('Liste historique');

  const agent = request.agent(app);
  await login(agent);

  const lists = await agent.get('/api/lists').expect(200);
  assert.equal(lists.body.lists.length, 1);
  assert.equal(lists.body.lists[0].name, 'Liste historique');
});

test('renvoie 503 quand Google OAuth n’est pas configuré', async (t) => {
  const { app } = setup(t, { googleAuth: createGoogleAuth({}) });

  await request(app).get('/auth/google').expect(503);
});

test('limite le débit API par utilisateur', async (t) => {
  const { agent } = await authenticated(t, { rateLimitMax: 2 });

  await agent.get('/api/lists').expect(200);
  await agent.get('/api/lists').expect(200);
  const limited = await agent.get('/api/lists').expect(429);
  assert.match(limited.body.error.message, /Trop de requêtes/);
});

test('valide les entrées et les champs inconnus', async (t) => {
  const { agent } = await authenticated(t);

  await agent.post('/api/lists').send({}).expect(400);
  await agent.post('/api/lists').send({ name: '' }).expect(400);
  await agent.post('/api/lists').send({ name: 'x'.repeat(81) }).expect(400);
  await agent.post('/api/lists').send({ name: 'Valide', admin: true }).expect(400);
  await agent.get('/api/tasks').expect(400);
  await agent.get('/api/tasks?listId=abc').expect(400);
  await agent.patch('/api/lists/abc').send({ name: 'Invalide' }).expect(400);
});

test('renvoie 404 pour les ressources inexistantes', async (t) => {
  const { agent } = await authenticated(t);

  await agent.patch('/api/lists/999').send({ name: 'Inexistante' }).expect(404);
  await agent.post('/api/tasks').send({ listId: 999, title: 'Tâche' }).expect(404);
  await agent.patch('/api/tasks/999').send({ completed: true }).expect(404);
  await agent.get('/api/route-inconnue').expect(404);
});

test('préserve un titre HTML comme texte sans l’exécuter', async (t) => {
  const { agent } = await authenticated(t);
  const list = (await agent.post('/api/lists').send({ name: 'Test XSS' }).expect(201)).body.list;
  const payload = '<img src=x onerror="alert(1)">';
  const created = await agent
    .post('/api/tasks')
    .send({ listId: list.id, title: payload })
    .expect(201);
  assert.equal(created.body.task.title, payload);

  const response = await agent
    .get(`/api/tasks?listId=${list.id}`)
    .set('Accept', 'text/html')
    .expect(200);
  assert.match(response.headers['content-type'], /^application\/json/);
});

test('rejette un JSON invalide et un corps trop volumineux', async (t) => {
  const { agent } = await authenticated(t);

  await agent
    .post('/api/lists')
    .set('Content-Type', 'application/json')
    .send('{"name":')
    .expect(400);
  await agent
    .post('/api/lists')
    .send({ name: 'x'.repeat(20_000) })
    .expect(413);
});

test('sert le front avec des en-têtes de sécurité', async (t) => {
  const { app } = setup(t);
  const response = await request(app).get('/').expect(200);
  assert.match(response.headers['content-type'], /^text\/html/);
  assert.equal(response.headers['x-powered-by'], undefined);
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.match(response.headers['content-security-policy'], /default-src 'self'/);
  assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(response.headers['cache-control'], 'no-store');
});

test('expose un healthcheck public', async (t) => {
  const { app } = setup(t);
  const response = await request(app).get('/api/health').expect(200);
  assert.deepEqual(response.body, { status: 'ok' });
});
