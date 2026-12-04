// Authentication + authorization for CORPUS Edge Functions.
//
// Two accepted credential types (verify_jwt=false functions do their own auth):
//   1. Supabase JWT (user access token) -> verified with supabase.auth.getUser
//   2. Scoped CORPUS API key `cpk_...`   -> sha256Hex(token) matched against a
//      non-revoked public.mcp_tokens row; scope 'read' and/or 'write' enforced.
//
// SECURITY:
//   - The service-role key is read from env (SUPABASE_SERVICE_ROLE_KEY, falling
//     back to SUPABASE_SECRET_KEY) and NEVER printed, logged, or returned.
//   - Raw user tokens / `cpk_` keys are NEVER printed, logged, or returned.
//   - Only the sha256 *hash* of a cpk_ token is used to look up mcp_tokens.
//   - This module never reads .env files directly; env injection is the platform's job.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { sha256Hex } from '@corpus/engine';

/** Token prefix for CORPUS-scoped MCP keys. */
export const CPK_PREFIX = 'cpk_';

/** Granted scope on a mcp_tokens row. */
export type Scope = 'read' | 'write';

/** Successfully authenticated caller. */
export interface AuthContext {
  userId: string;
  /** 'jwt' = Supabase user JWT; 'cpk' = scoped CORPUS token. */
  authType: 'jwt' | 'cpk';
  /** Granted scopes. JWT users have full ['read','write']; cpk uses the row. */
  scopes: Scope[];
  /** mcp_tokens.id when authType==='cpk'. */
  tokenId?: string;
  /** Raw Supabase user JWT when authType==='jwt' (kept in-memory only). */
  userJwt?: string;
}

/** Result of an auth attempt. Never carries secrets. */
export type AuthResult =
  | { ok: true; auth: AuthContext }
  | { ok: false; error: string; status: number };

// ---------------------------------------------------------------------------
// Environment (never printed)
// ---------------------------------------------------------------------------

type EnvLike = { env?: { get?: (k: string) => string | undefined } };
type ProcessLike = { env?: Record<string, string | undefined> };

/** Read a single env var. Returns undefined when unset/empty. Never logs. */
export function envGet(key: string): string | undefined {
  const deno = (globalThis as { Deno?: EnvLike }).Deno;
  if (deno?.env?.get) {
    const v = deno.env.get(key);
    if (v !== undefined && v !== '') return v;
  }
  const proc = (globalThis as { process?: ProcessLike }).process;
  const v = proc?.env?.[key];
  if (v !== undefined && v !== '') return v;
  return undefined;
}

/** Supabase project URL. */
export function supabaseUrl(): string {
  const url = envGet('SUPABASE_URL');
  if (!url) throw new Error('SUPABASE_URL is not configured');
  return url;
}

/**
 * Service-role key. Supabase injects SUPABASE_SERVICE_ROLE_KEY; we fall back to
 * SUPABASE_SECRET_KEY. NEVER printed. Throws if neither is set.
 */
export function serviceRoleKey(): string {
  const key = envGet('SUPABASE_SERVICE_ROLE_KEY') ?? envGet('SUPABASE_SECRET_KEY');
  if (!key) throw new Error('service-role key is not configured');
  return key;
}

/** Anon/publishable key for user-scoped clients (purge). Never printed. */
export function anonKey(): string {
  return (
    envGet('SUPABASE_ANON_KEY') ??
    envGet('SUPABASE_PUBLISHABLE_KEY') ??
    serviceRoleKey()
  );
}

/** Service-role client (bypasses RLS; mcp_tokens reads happen only here). */
export function createServiceClient(): SupabaseClient {
  return createClient(supabaseUrl(), serviceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** User-scoped client carrying the caller's JWT (auth.uid() resolves). */
export function createUserClient(userJwt: string): SupabaseClient {
  return createClient(supabaseUrl(), anonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${userJwt}` } },
  });
}

// ---------------------------------------------------------------------------
// Token extraction
// ---------------------------------------------------------------------------

/** Extract a Bearer token from the Authorization header (or `apikey`). */
export function bearerToken(req: Request): string | undefined {
  const authz = req.headers.get('authorization') ?? req.headers.get('Authorization');
  if (authz) {
    const m = /^Bearer\s+(.+)$/i.exec(authz.trim());
    if (m && m[1]) return m[1].trim();
  }
  const apikey = req.headers.get('apikey');
  if (apikey && apikey.trim() !== '') return apikey.trim();
  return undefined;
}

// ---------------------------------------------------------------------------
// sha256Hex lookup of cpk_ tokens in mcp_tokens
// ---------------------------------------------------------------------------

interface McpTokenRow {
  id: string;
  user_id: string;
  scopes: string[] | null;
  revoked_at: string | null;
}

function normalizeScopes(raw: string[] | null | undefined): Scope[] {
  const out = new Set<Scope>();
  for (const s of raw ?? []) {
    if (s === 'read' || s === 'write') out.add(s);
  }
  // A token with no recognized scope still grants nothing.
  return [...out];
}

/** sha256 hex of a cpk_ token. The raw token is never logged. */
export function cpkTokenHash(token: string): string {
  return sha256Hex(token);
}

/**
 * Verify a `cpk_...` token against mcp_tokens.
 * Requires `revoked_at IS NULL` and (when `scope` given) the scope present.
 * Updates `last_used_at` on success. Never prints the token or its hash.
 */
export async function authenticateCpk(
  token: string,
  supabase: SupabaseClient,
  scope?: Scope,
): Promise<AuthResult> {
  const tokenHash = cpkTokenHash(token);
  const { data, error } = await supabase
    .from('mcp_tokens')
    .select('id, user_id, scopes, revoked_at')
    .eq('token_hash', tokenHash)
    .is('revoked_at', null)
    .maybeSingle();

  if (error) {
    return { ok: false, error: 'token lookup failed', status: 500 };
  }
  const row = data as McpTokenRow | null;
  if (!row) {
    return { ok: false, error: 'invalid or revoked token', status: 401 };
  }
  const scopes = normalizeScopes(row.scopes);
  if (scope && !scopes.includes(scope)) {
    return { ok: false, error: `token missing required scope: ${scope}`, status: 403 };
  }

  // Best-effort last_used_at touch; failure here must not block the request.
  try {
    await supabase
      .from('mcp_tokens')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', row.id);
  } catch {
    /* ignore */
  }

  return {
    ok: true,
    auth: { userId: row.user_id, authType: 'cpk', scopes, tokenId: row.id },
  };
}

// ---------------------------------------------------------------------------
// Supabase JWT verification
// ---------------------------------------------------------------------------

/** Verify a Supabase user JWT via the service client. */
export async function authenticateJwt(token: string, supabase: SupabaseClient): Promise<AuthResult> {
  try {
    // supabase-js v2 verifies a caller JWT against the auth server via auth.getUser(jwt).
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
      return { ok: false, error: 'invalid or expired JWT', status: 401 };
    }
    return {
      ok: true,
      auth: {
        userId: data.user.id,
        authType: 'jwt',
        scopes: ['read', 'write'],
        userJwt: token,
      },
    };
  } catch {
    return { ok: false, error: 'JWT verification failed', status: 401 };
  }
}

// ---------------------------------------------------------------------------
// Combined entry point
// ---------------------------------------------------------------------------

/**
 * Authenticate the request.
 *   - `cpk_...` token -> mcp_tokens sha256Hex path (scope enforced)
 *   - otherwise       -> Supabase JWT path
 * `scope` is only enforced for cpk tokens; JWT users always pass.
 */
export async function authenticate(
  req: Request,
  supabase: SupabaseClient,
  scope?: Scope,
): Promise<AuthResult> {
  const token = bearerToken(req);
  if (!token) {
    return { ok: false, error: 'missing Authorization bearer token', status: 401 };
  }
  if (token.startsWith(CPK_PREFIX)) {
    return authenticateCpk(token, supabase, scope);
  }
  return authenticateJwt(token, supabase);
}

/** Convenience: require a scope. Returns the context or throws a tagged error. */
export function requireScope(auth: AuthContext, scope: Scope): boolean {
  return auth.scopes.includes(scope);
}
