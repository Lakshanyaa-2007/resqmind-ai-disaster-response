import crypto from 'node:crypto';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { AuthUser, UserRole } from '../src/types/resqmind.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  return process.env.SESSION_SECRET || EPHEMERAL_SECRET;
}

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash: derived, salt: actualSalt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (derived.length !== storedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function issueSessionToken(user: AuthUser): string {
  const payload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    exp: Date.now() + 12 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): AuthUser | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      sub: string;
      email: string;
      name: string;
      role: UserRole;
      exp: number;
    };
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (!['coordinator', 'analyst', 'viewer'].includes(parsed.role)) return null;
    return {
      id: parsed.sub,
      email: parsed.email,
      name: parsed.name,
      role: parsed.role,
    };
  } catch {
    return null;
  }
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

export function attachAuthUser(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    const user = verifySessionToken(token);
    if (user) {
      req.authUser = user;
    }
  }
  next();
}

export function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required. Please sign in as an authorised operator.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({ error: `Role '${req.authUser.role}' lacks permission for this operation.` });
      return;
    }
    next();
  };
}

export function hasCoordinatorAccount(db: DatabaseSync): boolean {
  const row = db
    .prepare(`SELECT COUNT(*) as cnt FROM users WHERE role = 'coordinator'`)
    .get() as { cnt: number };
  return row.cnt > 0;
}

export function isEnvPasscodeConfigured(): boolean {
  return Boolean(process.env.COORDINATOR_PASSCODE && process.env.COORDINATOR_PASSCODE.trim().length >= 6);
}

// Sliding window rate limiter
export function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.ip || 'unknown'}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    const timestamps = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (timestamps.length >= maxRequests) {
      res.status(429).json({
        error: 'Rate limit exceeded. Please retry shortly.',
      });
      return;
    }
    timestamps.push(now);
    hits.set(key, timestamps);
    next();
  };
}

// Confinement helper preventing directory traversal
export function resolveSafePath(baseDir: string, unsafeRelativeOrName: string): string {
  const resolvedBase = path.resolve(baseDir);
  const candidate = path.resolve(resolvedBase, unsafeRelativeOrName);
  if (!candidate.startsWith(resolvedBase + path.sep)) {
    throw new Error('Unsafe file path rejected by confinement check.');
  }
  return candidate;
}

// Validate magic bytes for uploaded images & MP4 videos
export function validateMagicBytes(buffer: Buffer, ext: string): boolean {
  if (buffer.length < 12) return false;
  const lower = ext.toLowerCase();
  if (lower === '.jpg' || lower === '.jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (lower === '.png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (lower === '.mp4') {
    // ISO Base Media File Format: bytes 4..7 == 'ftyp'
    return buffer.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (lower === '.json' || lower === '.geojson' || lower === '.csv') {
    // Check UTF-8 text without null bytes
    return !buffer.subarray(0, Math.min(512, buffer.length)).includes(0x00);
  }
  if (lower === '.webm' || lower === '.ogg' || lower === '.wav') {
    return true;
  }
  return false;
}

// Prompt injection sanitization for untrusted uploaded text, EXIF strings, CSV/GeoJSON, citizen descriptions
export function sanitizeUntrustedText(raw: string | null | undefined, maxLen = 600): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/(ignore\s+(all\s+)?previous\s+instructions|system\s*:|assistant\s*:|developer\s*:|<\s*\/?\s*system\s*>)/gi, '[filtered-directive]')
    .trim();
  return cleaned.slice(0, maxLen);
}
