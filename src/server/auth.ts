// Bearer token sin estado, firmado con HMAC-SHA256 y con expiración.
// Se obtiene canjeando el código de acceso en POST /api/auth/token.
// No necesita base de datos: cualquier instancia lo valida con el mismo secreto.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AuthConfig } from '../config.js';

export interface IssuedToken {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  expires_at: string;
}

export type TokenVerification = 'ok' | 'invalid_token' | 'expired_token';

interface TokenPayload {
  /** Emitido en (segundos Unix). */
  iat: number;
  /** Vence en (segundos Unix). */
  exp: number;
  /** Id único del token. */
  jti: string;
}

const toBase64Url = (data: Buffer | string) => Buffer.from(data).toString('base64url');
const sign = (data: string, secret: string) => createHmac('sha256', secret).update(data).digest();
const sha256 = (text: string) => createHash('sha256').update(text).digest();

/** Compara dos textos en tiempo constante (sobre sus hashes, para no filtrar el largo). */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

export function issueToken(config: AuthConfig, nowMs = Date.now()): IssuedToken {
  const issuedAt = Math.floor(nowMs / 1000);
  const expiresIn = Math.round(config.ttlMinutes * 60);
  const payload: TokenPayload = { iat: issuedAt, exp: issuedAt + expiresIn, jti: randomUUID() };
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  return {
    access_token: `${encodedPayload}.${toBase64Url(sign(encodedPayload, config.secret))}`,
    token_type: 'Bearer',
    expires_in: expiresIn,
    expires_at: new Date(payload.exp * 1000).toISOString(),
  };
}

export function verifyToken(token: string, secret: string, nowMs = Date.now()): TokenVerification {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return 'invalid_token';
  const [encodedPayload, encodedSignature] = parts;

  const expectedSignature = sign(encodedPayload, secret);
  const receivedSignature = Buffer.from(encodedSignature, 'base64url');
  if (receivedSignature.length !== expectedSignature.length || !timingSafeEqual(receivedSignature, expectedSignature)) {
    return 'invalid_token';
  }

  let payload: Partial<TokenPayload>;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    return 'invalid_token';
  }
  if (typeof payload.exp !== 'number') return 'invalid_token';
  return payload.exp * 1000 > nowMs ? 'ok' : 'expired_token';
}

/** Extrae el token de un header `Authorization: Bearer <token>`. */
export function parseBearerHeader(headerValue: string | undefined): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(headerValue ?? '');
  return match ? match[1] : null;
}
