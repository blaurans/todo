# Todo

Une todo list auto-hébergée, simple et légère, avec listes personnalisées et tâches.
Interface française responsive inspirée de Microsoft To Do, sans dépendance frontend.

- Front : HTML / CSS / JavaScript natif
- Back : Node.js + Express + SQLite (`node:sqlite`)
- Production : Docker Compose, reverse proxy Caddy, HTTPS Let's Encrypt
- URL : <https://todo.laurans.org>

## Fonctionnalités

- Créer, renommer et supprimer des listes
- Ajouter, modifier, terminer et supprimer des tâches
- Compteurs de tâches ouvertes et progression
- Suppression avec confirmation
- Thème clair / sombre mémorisé dans le navigateur
- États de chargement, d'erreur et listes vides
- Accessibilité clavier et navigation responsive

L'application est actuellement **publique** : toute personne connaissant l'URL peut
consulter et modifier les listes et tâches partagées.

## Développement local

Prérequis : Node.js 22+ (Node.js 26 recommandé), npm.

```bash
npm ci
mkdir -p data
DATABASE_PATH=./data/todo.db npm run dev
```

Puis ouvrir <http://localhost:3000>.

La base SQLite et les fichiers WAL/SHM sont stockés dans `data/`. Ce répertoire
ainsi que `.env` sont ignorés par Git.

## Tests

```bash
npm ci
npm test
npm run check
```

Les tests couvrent le CRUD, les validations, la suppression en cascade, les
entrées malformées, les en-têtes de sécurité et le service des fichiers statiques.

## Lancer avec Docker

En local (port publié uniquement sur `127.0.0.1`, réseau Docker isolé) :

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
docker compose ps
curl http://localhost:3000/api/health
```

Sur `ociuc`, le réseau Docker `traefik` doit exister : il est partagé avec Caddy.

```bash
docker compose up -d --build
```

Le port applicatif n'est alors pas publié sur l'hôte. Caddy joint le service `todo`
sur son port interne 3000 via le réseau `traefik`.

## Déploiement sur `ociuc`

### 1. Installer le projet

```bash
ssh ociuc
sudo mkdir -p /app/todo
sudo chown "$USER:$USER" /app/todo
git clone https://github.com/blaurans/todo.git /app/todo
cd /app/todo
mkdir -p data
# Le container tourne sous l'utilisateur node (UID/GID 1000 dans l'image).
sudo chown -R 1000:1000 data
docker compose up -d --build
```

### 2. Mettre à jour

```bash
cd /app/todo
git pull --ff-only
docker compose up -d --build
docker compose ps
```

Les données restent dans `/app/todo/data` pendant les mises à jour.

Sauvegarde :

```bash
cd /app/todo
docker compose exec todo sh -c 'sqlite3 /app/data/todo.db ".backup /app/data/backup.db"' 2>/dev/null \
  || cp data/todo.db "data/todo-backup-$(date +%F-%H%M%S).db"
```

> `sqlite3` n'est pas installé dans le container. La commande de repli copie le
> fichier SQLite ; pour une sauvegarde cohérente à chaud, arrêter brièvement le
> service ou utiliser un outil SQLite depuis l'hôte.

### 3. Configurer Caddy

Caddy est déjà déployé sur `ociuc` via `/app/caddy/docker-compose.yml`. Son fichier
est `/var/lib/docker/volumes/caddy_config/_data/caddy/Caddyfile`, avec une copie
dans `/app/caddy/Caddyfile`.

Sauvegarder puis ajouter le bloc suivant au Caddyfile :

```caddy
todo.laurans.org {
    reverse_proxy todo:3000
}
```

Synchroniser la copie hôte avec le volume puis recharger :

```bash
sudo cp /app/caddy/Caddyfile /var/lib/docker/volumes/caddy_config/_data/caddy/Caddyfile
docker exec caddy caddy validate --config /config/caddy/Caddyfile
docker exec caddy caddy reload --config /config/caddy/Caddyfile
```

Caddy gère le certificat Let's Encrypt et la redirection HTTP vers HTTPS.

### 4. Vérifier

```bash
curl -I https://todo.laurans.org
curl https://todo.laurans.org/api/health
docker compose logs --tail=100
```

## API

Toutes les réponses sont JSON et les erreurs ont la forme
`{"error":{"message":"…"}}`.

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/health` | État du service |
| `GET` | `/api/lists` | Listes et compteurs |
| `POST` | `/api/lists` | `{ "name": "…" }` |
| `PATCH` | `/api/lists/:id` | `{ "name": "…" }` |
| `DELETE` | `/api/lists/:id` | Supprime la liste et ses tâches |
| `GET` | `/api/tasks?listId=1` | Tâches d'une liste |
| `POST` | `/api/tasks` | `{ "listId": 1, "title": "…" }` |
| `PATCH` | `/api/tasks/:id` | `{ "title": "…" }` et/ou `{ "completed": true }` |
| `DELETE` | `/api/tasks/:id` | Supprime une tâche |

## Sécurité

- HTTPS et certificats gérés par Caddy
- Requêtes SQL préparées et contraintes SQLite
- Validation des types, longueurs et champs JSON
- Corps JSON limité à 16 Ko et limitation de débit API
- Aucun HTML construit depuis les données utilisateur (`textContent`)
- CSP stricte et en-têtes Helmet
- Container non-root, système de fichiers racine en lecture seule,
  capacités Linux supprimées et `no-new-privileges`
- Aucun secret dans le dépôt, dépendances verrouillées et audit npm en CI
- Application non exposée directement sur l'hôte

Voir [SECURITY.md](SECURITY.md) pour signaler une vulnérabilité.

## Licence

[MIT](LICENSE).
