import jwt from 'jsonwebtoken';

const DEV_FALLBACK = 'dev-secret-change-in-production';

function isWeakSecret(value: string | undefined) {
  if (!value) return true;
  const v = value.trim();
  if (v.length < 32) return true;
  const lower = v.toLowerCase();
  return (
    lower === DEV_FALLBACK ||
    lower.includes('change-in-production') ||
    lower === 'secret' ||
    lower === 'jwt_secret'
  );
}

/** Fail closed in production. Local development may use JWT_SECRET or an explicit non-production fallback. */
export function resolveJwtSecret(): string {
  const envSecret = process.env.JWT_SECRET;
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    if (isWeakSecret(envSecret)) {
      throw new Error(
        'JWT_SECRET must be set to a strong value (32+ characters) when NODE_ENV=production. Refusing to start.',
      );
    }
    return envSecret!.trim();
  }
  if (envSecret && envSecret.trim()) return envSecret.trim();
  return DEV_FALLBACK;
}

let SECRET: string | null = null;

function secret() {
  if (!SECRET) SECRET = resolveJwtSecret();
  return SECRET;
}

export interface JwtPayload {
  userId: string;
  email: string;
  role: string;
  companyId: string;
}

export function signToken(payload: JwtPayload) {
  return jwt.sign(payload, secret(), { expiresIn: '7d' });
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, secret()) as JwtPayload;
}
