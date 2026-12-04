// CORS helpers shared by every CORPUS Edge Function.
// Pure: no secrets, no I/O. Nothing here reads environment or prints.

/** Browser-exposed request headers we allow. */
const ALLOW_HEADERS = [
  'authorization',
  'apikey',
  'content-type',
  'x-client-info',
  'x-supabase-api-version',
  // MCP Streamable HTTP negotiation
  'accept',
  'mcp-protocol-version',
  'mcp-session-id',
  'last-event-id',
].join(', ');

/** Headers we allow the browser to read from responses. */
const EXPOSE_HEADERS = ['mcp-session-id', 'mcp-protocol-version'].join(', ');

/** Static CORS headers applied to every response. */
export const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': ALLOW_HEADERS,
  'Access-Control-Expose-Headers': EXPOSE_HEADERS,
  'Access-Control-Max-Age': '86400',
};

/** Respond to a CORS preflight `OPTIONS` request. */
export function corsPreflight(responseInit?: ResponseInit): Response {
  return new Response(null, {
    status: 204,
    headers: { ...corsHeaders, ...(responseInit?.headers ?? {}) },
  });
}

/** Return a copy of `response` with CORS headers merged in. */
export function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(corsHeaders)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** JSON response with CORS headers. */
export function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
      ...(extraHeaders ?? {}),
    },
  });
}

/** Plain-text error response with CORS headers. Never includes secrets. */
export function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ ok: false, error: message }, status);
}
