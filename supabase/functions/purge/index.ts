// supabase/functions/purge/index.ts
//
// CORPUS right-to-erase purge (Deno). verify_jwt=true at platform.
//
// AUTHENTICATED JWT ONLY:
//   - Authorization: Bearer <Supabase user JWT>
//   - verified in-function via supabase.auth.admin.getUser (service role)
//   - scoped `cpk_...` tokens are REJECTED (no CPK), service-role key is NOT a
//     user credential and cannot purge.
//
// Calls the SECURITY DEFINER `public.purge_user()` RPC with a USER-SCOPED
// Supabase client (carrying the caller's JWT) so `auth.uid()` inside the SQL
// function resolves to the calling user; it only erases that user's data.
// The `events` append-only trigger is satisfied by purge_user setting
// `corpus.purge='on'`. Only this user's rows are removed. Nothing secret is
// read or printed; service-role key + JWT are read from env / header in-memory.
//
// pipeline safe: purge does NOT write pipeline_runs (table is erased; writing
// a run row would defeat erasure and purge_user deletes it anyway).
import { corsPreflight, errorResponse, jsonResponse, withCors } from '../_shared/cors.ts';
import {
  CPK_PREFIX,
  authenticateJwt,
  bearerToken,
  createServiceClient,
  createUserClient,
} from '../_shared/auth.ts';


Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return corsPreflight();
  if (req.method !== 'POST' && req.method !== 'DELETE') return errorResponse('method not allowed', 405);
  return withCors(await handlePurge(req));
});

async function handlePurge(req: Request): Promise<Response> {
  const token = bearerToken(req);
  if (!token) return errorResponse('missing Authorization bearer JWT', 401);

  // JWT ONLY — explicitly reject scoped CORPUS cpk_ tokens.
  if (token.startsWith(CPK_PREFIX)) {
    return errorResponse('purge requires a Supabase user JWT; cpk_ tokens are not accepted', 403);
  }

  // verify JWT with a service-role admin client (token never printed).
  const service = createServiceClient();
  const authRes = await authenticateJwt(token, service);
  if (!authRes.ok) return errorResponse(authRes.error, authRes.status);
  const userId = authRes.auth.userId;

  // user-scoped client so auth.uid() == userId inside purge_user().
  // anon key + user JWT; never a service-role-only call.
  const userClient = createUserClient(token);

  try {
    const { error } = await userClient.rpc('purge_user');
    if (error) {
      // do not leak DB internals
      return errorResponse('purge failed', 500);
    }
  } catch {
    return errorResponse('purge failed', 500);
  }

  // No pipeline_runs write: pipeline_runs for this user are erased by purge_user
  // and writing one would re-create state after erasure.
  return jsonResponse({ ok: true, purged: true, userId });
}

export {};


