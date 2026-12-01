# Todo

Une todo list auto-hébergée, simple et légère, avec listes personnalisées et tâches.
Interface française responsive inspirée de Microsoft To Do, sans dépendance frontend.

- Front : HTML / CSS / JavaScript natif
- Back : Node.js + Express + SQLite (`node:sqlite`)
- Authentification : Google OAuth 2.0 (OpenID Connect, PKCE)
- Production : Docker Compose, reverse proxy Caddy, HTTPS Let's Encrypt
- URL : <https://todo.laurans.org>

## Fonctionnalités

- Connexion avec un compte Google
- Listes et tâches **isolées par utilisateur** : chaque compte ne voit que ses données
- Créer, renommer et supprimer des listes
- Ajouter, modifier, terminer et supprimer des tâches
- Compteurs de tâches ouvertes et progression
- Suppression avec confirmation
- Thème clair / sombre mémorisé dans le navigateur
- États de chargement, d'erreur et listes vides
- Accessibilité clavier et navigation responsive

## Configuration Google OAuth

### 1. Créer le client OAuth dans Google Cloud

1. Ouvrir <https://console.cloud.google.com/> et créer un projet (par exemple `todo-laurans`).
2. **APIs & Services → OAuth consent screen** :
   - Type d'utilisateur : **External** (ou **Internal** si vous utilisez Google Workspace).
   - Nom de l'application : `Todo`, email de support et contact développeur.
   - Scopes : `openid`, `email`, `profile` (scopes non sensibles, pas de vérification Google nécessaire).
   - En mode **Testing**, ajoutez votre compte dans **Test users**. Pour autoriser
     tout le monde, publiez l'application (**Publish app**) ; les scopes utilisés ne
     nécessitent pas de vérification.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** :
   - Type : **Web application**.
   - Nom : `Todo web`.
   - **Authorized JavaScript origins** :
     - `https://todo.laurans.org`
     - `http://localhost:3000` (développement local)
   - **Authorized redirect URIs** :
     - `https://todo.laurans.org/auth/google/callback`
     - `http://localhost:3000/auth/google/callback` (développement local)
4. Copier le **Client ID** et le **Client secret**.

> L'URI de redirection doit correspondre **exactement** à `GOOGLE_REDIRECT_URI`,
> y compris le schéma, le domaine, le chemin et l'absence de slash final.

### 2. Renseigner le fichier `.env`

Sur le serveur :

```bash
cd /app/todo
cp .env.example .env
chmod 600 .env
nano .env
```

Générer un secret de session solide :

```bash
openssl rand -base64 48
```

Variables principales :

| Variable | Obligatoire | Description |
|---|---|---|
| `APP_ORIGIN` | oui | Origine publique exacte, ex. `https://todo.laurans.org` |
| `SESSION_SECRET` | oui | Secret de signature des cookies, 32 caractères minimum |
| `GOOGLE_CLIENT_ID` | oui | Client ID OAuth Google |
| `GOOGLE_CLIENT_SECRET` | oui | Client secret OAuth Google |
| `GOOGLE_REDIRECT_URI` | oui | `https://todo.laurans.org/auth/google/callback` |
| `ALLOWED_EMAILS` | non | Emails autorisés, séparés par des virgules |
| `ALLOWED_DOMAINS` | non | Domaines autorisés, séparés par des virgules |
| `LEGACY_OWNER_EMAIL` | non | Email Google qui récupère les listes créées avant l'authentification |
| `COOKIE_SECURE` | non | `true` en production HTTPS, `false` en HTTP local |
| `RATE_LIMIT_MAX` | non | Requêtes API par fenêtre et par utilisateur/IP (défaut `300`) |
| `RATE_LIMIT_WINDOW_MS` | non | Durée de la fenêtre en ms (défaut `900000`) |

Si `ALLOWED_EMAILS` et `ALLOWED_DOMAINS` sont vides, tout compte Google avec un
email vérifié peut se connecter et dispose de son propre espace isolé.

### 3. Récupérer les listes existantes

Les listes créées avant l'ajout de l'authentification n'ont pas de propriétaire.
Pour les rattacher à votre compte, renseignez :

```dotenv
LEGACY_OWNER_EMAIL=votre-adresse@gmail.com
```

Lors de votre première connexion avec ce compte, ces listes vous sont attribuées.
Sans cette variable, elles restent simplement invisibles (aucune suppression).

## Développement local

Prérequis : Node.js 22+ (Node.js 26 recommandé), npm.

```bash
npm ci
cp .env.example .env
# Éditer .env :
#   APP_ORIGIN=http://localhost:3000
#   GOOGLE_REDIRECT_URI=http://localhost:3000/auth/google/callback
#   COOKIE_SECURE=false
mkdir -p data
npm run dev
```

Puis ouvrir <http://localhost:3000> et se connecter avec Google.

La base SQLite et les fichiers WAL/SHM sont stockés dans `data/`. Ce répertoire
ainsi que `.env` sont ignorés par Git. `npm run dev` charge automatiquement `.env`
via `--env-file-if-exists`.

## Tests

```bash
npm ci
npm test
npm run check
```

Les tests couvrent l'authentification (session, état OAuth, allowlist), l'isolation
des données entre utilisateurs, le CRUD, les validations, la migration de base,
la suppression en cascade, les entrées malformées, les en-têtes de sécurité et le
service des fichiers statiques.

## Lancer avec Docker

En local (port publié uniquement sur `127.0.0.1`, réseau Docker isolé) :

```bash
cp .env.example .env
# Éditer .env avec les valeurs locales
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

### 1. Installer ou mettre à jour le projet

```bash
ssh ociuc
cd /app/todo
git pull --ff-only
cp .env.example .env   # si absent
chmod 600 .env
nano .env
docker compose up -d --build --force-recreate
docker compose ps
```

Le container tourne sous l'utilisateur `node` (UID/GID 1000 dans l'image). Le
volume `data/` doit appartenir à `1000:1000` :

```bash
sudo chown -R 1000:1000 /app/todo/data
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

### 2. Configurer Caddy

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

### 3. Vérifier

```bash
curl -I https://todo.laurans.org
curl https://todo.laurans.org/api/health
curl https://todo.laurans.org/api/auth/me   # doit répondre 401 sans session
docker compose logs --tail=100
```

## API

Toutes les réponses sont JSON et les erreurs ont la forme
`{"error":{"message":"…"}}`.

### Authentification

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/auth/google` | Redirige vers Google (state + PKCE) |
| `GET` | `/auth/google/callback` | Callback OAuth, crée la session |
| `GET` | `/api/auth/me` | Utilisateur courant ou `401` |
| `POST` | `/api/auth/logout` | Détruit la session |

### Listes et tâches

Ces routes exigent une session valide. Les ressources d'un autre utilisateur
répondent `404`.

| Méthode | Route | Description |
|---|---|---|
| `GET` | `/api/health` | État du service (public) |
| `GET` | `/api/lists` | Listes et compteurs de l'utilisateur |
| `POST` | `/api/lists` | `{ "name": "…" }` |
| `PATCH` | `/api/lists/:id` | `{ "name": "…" }` |
| `DELETE` | `/api/lists/:id` | Supprime la liste et ses tâches |
| `GET` | `/api/tasks?listId=1` | Tâches d'une liste |
| `POST` | `/api/tasks` | `{ "listId": 1, "title": "…" }` |
| `PATCH` | `/api/tasks/:id` | `{ "title": "…" }` et/ou `{ "completed": true }` |
| `DELETE` | `/api/tasks/:id` | Supprime une tâche |

## Sécurité

- Google OAuth 2.0 Authorization Code avec **PKCE S256**, **state** et **nonce**
- Vérification du jeton d'identité Google (signature, audience, expiration, nonce,
  email vérifié)
- Session dans un cookie **signé**, `HttpOnly`, `Secure`, `SameSite=Lax`, 30 jours
- Aucun jeton Google stocké en base
- Toutes les requêtes SQL filtrées par `user_id` ; les données des autres
  utilisateurs renvoient `404`
- Protection CSRF par vérification `Origin` et `Sec-Fetch-Site` sur les mutations
- Allowlist optionnelle par email ou domaine
- Limitation de débit par utilisateur connecté (ou IP)
- Requêtes SQL préparées et contraintes SQLite
- Validation des types, longueurs et champs JSON
- Corps JSON limité à 16 Ko
- Aucun HTML construit depuis les données utilisateur (`textContent`)
- CSP stricte et en-têtes Helmet
- Container non-root, système de fichiers racine en lecture seule,
  capacités Linux supprimées et `no-new-privileges`
- Secrets uniquement dans `.env` (ignoré par Git), jamais dans l'image
- Dépendances verrouillées et audit npm en CI

Voir [SECURITY.md](SECURITY.md) pour signaler une vulnérabilité.

## Licence

[MIT](LICENSE).
