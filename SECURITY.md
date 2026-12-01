# Sécurité

## Signaler une vulnérabilité

Ne publiez pas de vulnérabilité dans une issue publique. Utilisez les
**GitHub Security Advisories** du dépôt :

<https://github.com/blaurans/todo/security/advisories/new>

Merci d'inclure :

- la version ou le commit concerné ;
- les étapes de reproduction ;
- l'impact potentiel ;
- une proposition de correctif si vous en avez une.

## Modèle d'accès

L'application exige une connexion Google. Chaque utilisateur authentifié dispose
de ses propres listes et tâches ; les données ne sont pas partagées entre comptes.
Les routes API de listes et de tâches renvoient `401` sans session et `404` pour
les ressources appartenant à un autre utilisateur.

Par défaut, tout compte Google avec un email vérifié peut se connecter et créer
son espace. Pour restreindre l'accès, renseignez `ALLOWED_EMAILS` et/ou
`ALLOWED_DOMAINS` dans `.env`.

## Bonnes pratiques appliquées

- Google OAuth 2.0 Authorization Code avec PKCE S256, state et nonce ;
- vérification du jeton d'identité (signature, audience, expiration, nonce, email vérifié) ;
- session dans un cookie signé, `HttpOnly`, `Secure`, `SameSite=Lax` ;
- aucun jeton Google stocké en base ;
- validation et normalisation des entrées serveur ;
- requêtes SQL préparées, filtrage systématique par `user_id`, clés étrangères
  et suppression en cascade ;
- échappement par construction dans le frontend (`textContent`) ;
- CSP restrictive et absence de ressources frontend externes ;
- vérification `Origin` / `Sec-Fetch-Site` sur les requêtes mutantes ;
- limitation de taille des requêtes JSON et limitation de débit par utilisateur/IP ;
- conteneur non-root avec privilèges réduits et système de fichiers en lecture seule ;
- HTTPS et HSTS gérés par Caddy ;
- secrets dans `.env` uniquement, jamais dans le dépôt ni dans l'image ;
- audit automatique des dépendances de production en CI.

## Gestion des secrets

- `SESSION_SECRET` : générer avec `openssl rand -base64 48` et conserver hors Git.
- `GOOGLE_CLIENT_SECRET` : ne jamais le committer ni l'exposer côté navigateur.
- Le fichier `.env` doit être en `chmod 600`.
- Une rotation de `SESSION_SECRET` invalide toutes les sessions (les utilisateurs
  devront se reconnecter).

## Migration des données historiques

Les listes créées avant l'authentification n'ont pas de propriétaire. Elles
peuvent être rattachées à un compte via `LEGACY_OWNER_EMAIL` lors de la première
connexion de ce compte. Sans cette variable, elles restent inaccessibles mais ne
sont pas supprimées.

## Déploiement

Mettre à jour depuis le dépôt puis reconstruire l'image :

```bash
cd /app/todo
git pull --ff-only
docker compose up -d --build --force-recreate
```

Vérifier le healthcheck, les logs et la protection des routes :

```bash
curl https://todo.laurans.org/api/health
curl -i https://todo.laurans.org/api/lists   # doit répondre 401
cd /app/todo && docker compose logs --tail=100
```
