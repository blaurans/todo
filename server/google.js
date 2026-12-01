import { randomBytes } from 'node:crypto';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { HttpError } from './validation.js';

const SCOPES = ['openid', 'email', 'profile'];

function randomToken() {
  return randomBytes(32).toString('base64url');
}

/**
 * Encapsule le client OAuth Google. Les tests peuvent fournir une implémentation
 * factice avec la même interface, sans appel réseau.
 */
export function createGoogleAuth({ clientId, clientSecret, redirectUri } = {}) {
  const configured = Boolean(clientId && clientSecret && redirectUri);
  const client = configured ? new OAuth2Client(clientId, clientSecret, redirectUri) : null;

  return {
    isConfigured: configured,

    async createAuthorizationRequest() {
      if (!client) {
        throw new HttpError(503, "L'authentification Google n'est pas configurée sur le serveur.");
      }

      const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
      const state = randomToken();
      const nonce = randomToken();
      const url = client.generateAuthUrl({
        access_type: 'online',
        scope: SCOPES,
        prompt: 'select_account',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256,
      });

      return { url, state, codeVerifier, nonce };
    },

    async exchangeCode({ code, codeVerifier, nonce }) {
      if (!client) {
        throw new HttpError(503, "L'authentification Google n'est pas configurée sur le serveur.");
      }

      const { tokens } = await client.getToken({ code, codeVerifier });
      if (!tokens.id_token) {
        throw new HttpError(400, "Google n'a pas renvoyé de jeton d'identité.");
      }

      const ticket = await client.verifyIdToken({
        idToken: tokens.id_token,
        audience: clientId,
      });
      const payload = ticket.getPayload();

      if (!payload) {
        throw new HttpError(400, "Le jeton d'identité Google est vide.");
      }
      if (payload.nonce !== nonce) {
        throw new HttpError(400, 'Le nonce OAuth ne correspond pas.');
      }
      if (!payload.sub || !payload.email) {
        throw new HttpError(400, "Le compte Google n'a pas fourni d'identifiant ou d'email.");
      }
      if (payload.email_verified !== true) {
        throw new HttpError(403, "L'adresse email Google n'est pas vérifiée.");
      }

      return {
        sub: payload.sub,
        email: payload.email,
        name: payload.name ?? '',
        picture: payload.picture ?? '',
      };
    },
  };
}
