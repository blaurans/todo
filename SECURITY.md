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

## État de la v1

L'application est volontairement publique et ne possède pas d'authentification.
Toutes les tâches sont partagées entre les visiteurs. Toute personne connaissant
l'URL peut lire, créer, modifier ou supprimer des données. Ne stockez pas
d'informations sensibles dans cette instance.

## Bonnes pratiques appliquées

- validation et normalisation des entrées serveur ;
- requêtes SQL préparées, clés étrangères et suppression en cascade ;
- échappement par construction dans le frontend (`textContent`) ;
- CSP restrictive et absence de ressources frontend externes ;
- limitation de taille des requêtes JSON et limitation de débit API ;
- conteneur non-root avec privilèges réduits ;
- HTTPS et HSTS gérés par Caddy ;
- audit automatique des dépendances de production en CI.

## Déploiement

Mettre à jour depuis le dépôt puis reconstruire l'image :

```bash
cd /app/todo
git pull --ff-only
docker compose up -d --build
```

Vérifier le healthcheck et les logs :

```bash
curl https://todo.laurans.org/api/health
cd /app/todo && docker compose logs --tail=100
```
