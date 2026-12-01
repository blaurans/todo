import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../server/db.js';

test('migre une base existante créée avant l’authentification', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'todo-db-'));
  const path = join(directory, 'todo.db');
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const legacy = new DatabaseSync(path);
  legacy.exec(`
    CREATE TABLE lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    INSERT INTO lists (name) VALUES ('Liste historique');
  `);
  legacy.close();

  const database = openDatabase(path);
  t.after(() => database.close());

  const columns = database.prepare('PRAGMA table_info(lists)').all().map((column) => column.name);
  assert.ok(columns.includes('user_id'));

  const row = database.prepare('SELECT name, user_id FROM lists').get();
  assert.equal(row.name, 'Liste historique');
  assert.equal(row.user_id, null);
});
