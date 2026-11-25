import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../server/app.js';

function setup(t) {
  const app = createApp({ databasePath: ':memory:' });
  t.after(() => app.locals.database.close());
  return app;
}

test('crée, liste, renomme et supprime une liste', async (t) => {
  const app = setup(t);

  const created = await request(app).post('/api/lists').send({ name: '  Personnel  ' }).expect(201);
  assert.equal(created.body.list.name, 'Personnel');
  assert.equal(created.body.list.taskCount, 0);
  const id = created.body.list.id;

  const listed = await request(app).get('/api/lists').expect(200);
  assert.deepEqual(listed.body.lists, [created.body.list]);

  const renamed = await request(app).patch(`/api/lists/${id}`).send({ name: 'Maison' }).expect(200);
  assert.equal(renamed.body.list.name, 'Maison');

  await request(app).delete(`/api/lists/${id}`).expect(204);
  const empty = await request(app).get('/api/lists').expect(200);
  assert.deepEqual(empty.body.lists, []);
});

test('crée, filtre, met à jour et supprime une tâche', async (t) => {
  const app = setup(t);
  const list = (await request(app).post('/api/lists').send({ name: 'Courses' }).expect(201)).body.list;

  const created = await request(app)
    .post('/api/tasks')
    .send({ listId: list.id, title: '  Acheter du pain  ' })
    .expect(201);
  assert.equal(created.body.task.title, 'Acheter du pain');
  assert.equal(created.body.task.completed, false);
  assert.equal(created.body.task.listId, list.id);
  const taskId = created.body.task.id;

  const listed = await request(app).get(`/api/tasks?listId=${list.id}`).expect(200);
  assert.deepEqual(listed.body.tasks, [created.body.task]);

  const updated = await request(app)
    .patch(`/api/tasks/${taskId}`)
    .send({ completed: true })
    .expect(200);
  assert.equal(updated.body.task.completed, true);

  const counts = await request(app).get('/api/lists').expect(200);
  assert.equal(counts.body.lists[0].taskCount, 1);
  assert.equal(counts.body.lists[0].openCount, 0);

  await request(app).delete(`/api/tasks/${taskId}`).expect(204);
  const remaining = await request(app).get(`/api/tasks?listId=${list.id}`).expect(200);
  assert.deepEqual(remaining.body.tasks, []);
});

test('supprimer une liste supprime ses tâches', async (t) => {
  const app = setup(t);
  const list = (await request(app).post('/api/lists').send({ name: 'Temporaire' }).expect(201)).body.list;
  await request(app).post('/api/tasks').send({ listId: list.id, title: 'Tâche liée' }).expect(201);

  await request(app).delete(`/api/lists/${list.id}`).expect(204);
  await request(app).get(`/api/tasks?listId=${list.id}`).expect(404);
});

test('valide les entrées et les champs inconnus', async (t) => {
  const app = setup(t);

  await request(app).post('/api/lists').send({}).expect(400);
  await request(app).post('/api/lists').send({ name: '' }).expect(400);
  await request(app).post('/api/lists').send({ name: 'x'.repeat(81) }).expect(400);
  await request(app).post('/api/lists').send({ name: 'Valide', admin: true }).expect(400);
  await request(app).get('/api/tasks').expect(400);
  await request(app).get('/api/tasks?listId=abc').expect(400);
  await request(app).patch('/api/lists/abc').send({ name: 'Invalide' }).expect(400);
});

test('renvoie 404 pour les ressources inexistantes', async (t) => {
  const app = setup(t);
  await request(app).patch('/api/lists/999').send({ name: 'Inexistante' }).expect(404);
  await request(app).post('/api/tasks').send({ listId: 999, title: 'Tâche' }).expect(404);
  await request(app).patch('/api/tasks/999').send({ completed: true }).expect(404);
  await request(app).get('/api/route-inconnue').expect(404);
});

test('préserve un titre HTML comme texte sans l’exécuter', async (t) => {
  const app = setup(t);
  const list = (await request(app).post('/api/lists').send({ name: 'Test XSS' }).expect(201)).body.list;
  const payload = '<img src=x onerror="alert(1)">';
  const created = await request(app)
    .post('/api/tasks')
    .send({ listId: list.id, title: payload })
    .expect(201);
  assert.equal(created.body.task.title, payload);

  const response = await request(app)
    .get(`/api/tasks?listId=${list.id}`)
    .set('Accept', 'text/html')
    .expect(200);
  assert.match(response.headers['content-type'], /^application\/json/);
});

test('rejette un JSON invalide et un corps trop volumineux', async (t) => {
  const app = setup(t);
  await request(app)
    .post('/api/lists')
    .set('Content-Type', 'application/json')
    .send('{"name":')
    .expect(400);
  await request(app)
    .post('/api/lists')
    .send({ name: 'x'.repeat(20_000) })
    .expect(413);
});

test('sert le front avec des en-têtes de sécurité', async (t) => {
  const app = setup(t);
  const response = await request(app).get('/').expect(200);
  assert.match(response.headers['content-type'], /^text\/html/);
  assert.equal(response.headers['x-powered-by'], undefined);
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.match(response.headers['content-security-policy'], /default-src 'self'/);
  assert.match(response.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(response.headers['cache-control'], 'no-store');
});

test('expose un healthcheck', async (t) => {
  const app = setup(t);
  const response = await request(app).get('/api/health').expect(200);
  assert.deepEqual(response.body, { status: 'ok' });
});
