import { createApp } from './app.js';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
const databasePath = process.env.DATABASE_PATH ?? '/app/data/todo.db';

const app = createApp({ databasePath });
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
