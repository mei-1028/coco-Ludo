import { createHash, randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString('base64url');
}

export function hashParams(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex');
}

export function isOriginAllowed(
  headers: IncomingHttpHeaders,
  allowedOrigins: Set<string>,
): boolean {
  const origin = headers.origin;
  if (!origin) {
    // Allow non-browser clients (e.g. health checks or test harness) when Origin is omitted on GET/HEAD;
    // write endpoints and WS upgrades check origin explicitly via requireOrigin flag when configured.
    return allowedOrigins.size === 0;
  }
  if (allowedOrigins.size > 0) {
    return allowedOrigins.has(origin);
  }
  const host = headers.host;
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

export function parseAllowedOrigins(raw?: string): Set<string> {
  if (!raw || !raw.trim()) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export function maskIdentifier(id: string): string {
  if (id.length <= 6) return '***';
  return `${id.slice(0, 3)}…${id.slice(-3)}`;
}
