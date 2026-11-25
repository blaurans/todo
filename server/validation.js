export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export function parsePositiveInteger(value, label) {
  if (!/^[1-9]\d*$/.test(String(value))) {
    throw new HttpError(400, `${label} invalide.`);
  }

  const number = Number(value);
  if (!Number.isSafeInteger(number)) {
    throw new HttpError(400, `${label} invalide.`);
  }

  return number;
}

export function parseText(value, label, maxLength) {
  if (typeof value !== 'string') {
    throw new HttpError(400, `${label} doit être une chaîne de caractères.`);
  }

  const text = value.trim();
  if (text.length === 0) {
    throw new HttpError(400, `${label} ne peut pas être vide.`);
  }

  if (text.length > maxLength) {
    throw new HttpError(400, `${label} ne peut pas dépasser ${maxLength} caractères.`);
  }

  // Les caractères de contrôle peuvent perturber l'affichage et les logs.
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(text)) {
    throw new HttpError(400, `${label} contient des caractères non autorisés.`);
  }

  return text;
}

export function parseCompletion(value) {
  if (typeof value !== 'boolean') {
    throw new HttpError(400, 'Le statut terminé doit être un booléen.');
  }
  return value ? 1 : 0;
}

export function requireBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Le corps de la requête doit être un objet JSON.');
  }
  return body;
}

export function assertKnownFields(body, allowedFields) {
  const unknownField = Object.keys(body).find((key) => !allowedFields.includes(key));
  if (unknownField) {
    throw new HttpError(400, `Champ non autorisé : ${unknownField}.`);
  }
}
