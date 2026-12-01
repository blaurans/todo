import { HttpError } from './validation.js';

function normalizeEmailList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim().toLowerCase()).filter(Boolean);
  }
  return String(value ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function normalizeDomainList(value) {
  return normalizeEmailList(value).map((domain) => domain.replace(/^@/, ''));
}

export function createAuthHandlers({
  database,
  googleAuth,
  allowedEmails,
  allowedDomains,
  legacyOwnerEmail,
}) {
  const emails = new Set(normalizeEmailList(allowedEmails));
  const domains = normalizeDomainList(allowedDomains);
  const legacyOwner = String(legacyOwnerEmail ?? '').trim().toLowerCase();

  function isEmailAllowed(email) {
    const normalized = email.toLowerCase();

    if (emails.size === 0 && domains.length === 0) {
      return true;
    }
    if (emails.has(normalized)) {
      return true;
    }
    return domains.some((domain) => normalized.endsWith(`@${domain}`));
  }

  function getSessionUser(request) {
    const userId = request.session?.userId;
    if (!userId) {
      return null;
    }

    return database
      .prepare('SELECT id, email, name, picture FROM users WHERE id = ?')
      .get(userId) ?? null;
  }

  function upsertUser(profile) {
    const existing = database
      .prepare('SELECT id FROM users WHERE google_sub = ?')
      .get(profile.sub);

    if (existing) {
      database
        .prepare('UPDATE users SET email = ?, name = ?, picture = ?, updated_at = ? WHERE id = ?')
        .run(profile.email, profile.name, profile.picture, new Date().toISOString(), existing.id);
      return { id: Number(existing.id) };
    }

    const result = database
      .prepare('INSERT INTO users (google_sub, email, name, picture) VALUES (?, ?, ?, ?)')
      .run(profile.sub, profile.email, profile.name, profile.picture);

    return { id: Number(result.lastInsertRowid) };
  }

  function claimLegacyLists(user) {
    if (!legacyOwner || user.email.toLowerCase() !== legacyOwner) {
      return;
    }

    // Les listes créées avant l'authentification n'ont pas de propriétaire.
    database.prepare('UPDATE lists SET user_id = ? WHERE user_id IS NULL').run(user.id);
  }

  async function login(request, response) {
    if (!googleAuth.isConfigured) {
      throw new HttpError(503, "L'authentification Google n'est pas configurée sur le serveur.");
    }

    const authorization = await googleAuth.createAuthorizationRequest();
    request.session.oauth = {
      state: authorization.state,
      codeVerifier: authorization.codeVerifier,
      nonce: authorization.nonce,
    };

    response.redirect(authorization.url);
  }

  async function callback(request, response) {
    const oauth = request.session?.oauth;
    if (!oauth) {
      return response.redirect('/?auth=expired');
    }

    const { code, state, error } = request.query;

    if (typeof state !== 'string' || state !== oauth.state) {
      request.session = null;
      return response.redirect('/?auth=invalid');
    }

    if (error) {
      request.session = null;
      return response.redirect('/?auth=denied');
    }

    if (typeof code !== 'string') {
      request.session = null;
      return response.redirect('/?auth=invalid');
    }

    try {
      const profile = await googleAuth.exchangeCode({
        code,
        codeVerifier: oauth.codeVerifier,
        nonce: oauth.nonce,
      });

      if (!isEmailAllowed(profile.email)) {
        request.session = null;
        return response.redirect('/?auth=forbidden');
      }

      const user = upsertUser(profile);
      claimLegacyLists({ id: user.id, email: profile.email });
      request.session = { userId: user.id };
      return response.redirect('/');
    } catch (error) {
      console.error('Échec de la connexion Google :', error.message);
      request.session = null;
      return response.redirect('/?auth=error');
    }
  }

  function me(request, response) {
    const user = getSessionUser(request);
    if (!user) {
      request.session = null;
      throw new HttpError(401, 'Authentification requise.');
    }

    response.json({ user: { id: user.id, email: user.email, name: user.name, picture: user.picture } });
  }

  function logout(request, response) {
    request.session = null;
    response.status(204).end();
  }

  function requireAuth(request, response, next) {
    const user = getSessionUser(request);
    if (!user) {
      request.session = null;
      throw new HttpError(401, 'Authentification requise.');
    }

    request.user = user;
    next();
  }

  return { login, callback, me, logout, requireAuth };
}
