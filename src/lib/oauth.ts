/**
 * A minimal OAuth 2.1 authorization server for the MCP endpoint, so clients that
 * can only sign in through OAuth (ChatGPT) can connect. Clients that send the
 * static MCP_AUTH_TOKEN keep working alongside it.
 *
 * Everything is stateless: client registrations, authorization codes and tokens
 * are HMAC-signed payloads, so nothing is stored. The catch is that a single
 * grant can't be revoked on its own; changing SESSION_SECRET revokes them all
 * (and signs out the web app too).
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

/** Only these sites may receive authorization codes. Anything else could phish a code. */
const ALLOWED_REDIRECT_HOSTS = ['chatgpt.com', 'chat.openai.com', 'claude.ai', 'claude.com'];

export const OAUTH_SCOPE = 'portfolio';
export const MCP_PATH = '/api/mcp';
export const AUTHORIZE_PATH = '/oauth/authorize';

const CODE_TTL_SECONDS = 5 * 60;
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
const REFRESH_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;
const MAX_REDIRECT_URIS = 5;

/** The fields of an authorization request, as they arrive on the query string or form. */
export const AUTHORIZE_FIELDS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
  'resource',
] as const;

export type AuthorizeParams = Partial<Record<(typeof AUTHORIZE_FIELDS)[number], string>>;

type Kind = 'client' | 'code' | 'access' | 'refresh';
type Client = { ru: string[]; n?: string };
type Code = { cid: string; ru: string; cc: string; aud: string };
type Grant = { cid: string; aud: string; scope: string };

const nowSeconds = () => Math.floor(Date.now() / 1000);
const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** Kept separate from the session cookie key, so one can never be passed off as the other. */
function signingKey() {
  const secret = process.env.SESSION_SECRET;
  return secret ? createHmac('sha256', secret).update('stockpulse-oauth-v1').digest() : null;
}

export function oauthConfigured() {
  return Boolean(process.env.SESSION_SECRET && process.env.APP_PASSWORD);
}

function sign(kind: Kind, payload: object, ttlSeconds?: number) {
  const key = signingKey();
  if (!key) throw new Error('SESSION_SECRET is not set');
  const claims = { ...payload, typ: kind, ...(ttlSeconds ? { exp: nowSeconds() + ttlSeconds } : {}) };
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
}

function verify<T>(kind: Kind, token: string | undefined | null): (T & { exp?: number }) | null {
  const key = signingKey();
  if (!key || !token) return null;

  const [body, mac, extra] = token.split('.');
  if (!body || !mac || extra !== undefined) return null;

  const expected = createHmac('sha256', key).update(body).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (claims?.typ !== kind) return null;
    if (typeof claims.exp === 'number' && claims.exp <= nowSeconds()) return null;
    return claims;
  } catch {
    return null;
  }
}

/** Short, stable reference to a client, so codes and tokens don't carry the whole client_id. */
const clientRef = (clientId: string) => sha256(clientId).toString('base64url').slice(0, 22);

/** The site's public origin as the client sees it, behind Vercel's proxy or locally. */
export function publicOrigin(headers: Headers, fallbackUrl?: string) {
  const host = headers.get('x-forwarded-host')?.split(',')[0].trim() || headers.get('host');
  if (host) {
    const forwardedProto = headers.get('x-forwarded-proto')?.split(',')[0].trim();
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
    return `${forwardedProto || (local ? 'http' : 'https')}://${host}`;
  }
  return fallbackUrl ? new URL(fallbackUrl).origin : 'http://localhost';
}

export const resourceFor = (origin: string) => `${origin}${MCP_PATH}`;

const acceptedResources = (origin: string) => [resourceFor(origin), origin, `${origin}/`];

export function passwordMatches(password: unknown) {
  const appPassword = process.env.APP_PASSWORD;
  if (!appPassword || typeof password !== 'string') return false;
  return timingSafeEqual(sha256(password), sha256(appPassword));
}

export function isAllowedRedirectUri(uri: unknown): uri is string {
  if (typeof uri !== 'string') return false;
  try {
    const url = new URL(uri);
    return (
      url.protocol === 'https:' &&
      ALLOWED_REDIRECT_HOSTS.includes(url.hostname) &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash
    );
  } catch {
    return false;
  }
}

/** Metadata, registration and token requests may come from browser-based MCP clients. */
export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
};

export const corsPreflight = () => new Response(null, { status: 204, headers: CORS_HEADERS });

// ---- Metadata ----

export function protectedResourceMetadata(origin: string) {
  return {
    resource: resourceFor(origin),
    authorization_servers: [origin],
    scopes_supported: [OAUTH_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'StockPulse',
  };
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}${AUTHORIZE_PATH}`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [OAUTH_SCOPE],
    authorization_response_iss_parameter_supported: true,
  };
}

// ---- Dynamic client registration (RFC 7591) ----

type OAuthError = { error: string; error_description: string };
type Result<T> = { ok: true; value: T } | { ok: false; error: OAuthError };

const fail = (error: string, error_description: string) => ({ ok: false as const, error: { error, error_description } });

export function registerClient(body: unknown): Result<Record<string, unknown>> {
  const request = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const redirectUris = request.redirect_uris;

  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > MAX_REDIRECT_URIS) {
    return fail('invalid_redirect_uri', 'redirect_uris must list 1 to 5 URLs');
  }
  const rejected = redirectUris.find((uri) => !isAllowedRedirectUri(uri));
  if (rejected !== undefined) {
    return fail('invalid_redirect_uri', `Redirect URI not allowed: ${String(rejected).slice(0, 200)}`);
  }
  // Whatever auth method was requested, the client is registered as public
  // ("none", PKCE only): RFC 7591 lets the server replace requested metadata,
  // and the response says so.
  const name = typeof request.client_name === 'string' ? request.client_name.slice(0, 80) : undefined;
  const client: Client = { ru: redirectUris as string[], ...(name ? { n: name } : {}) };

  return {
    ok: true,
    value: {
      client_id: sign('client', client),
      client_id_issued_at: nowSeconds(),
      redirect_uris: client.ru,
      ...(name ? { client_name: name } : {}),
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: OAUTH_SCOPE,
    },
  };
}

// ---- Authorization ----

export type AuthorizeCheck =
  | { ok: true; clientName: string; redirectUri: string; resource: string; state?: string; challenge: string; clientId: string }
  /** The client or redirect URI can't be trusted, so the error is shown here instead of redirected. */
  | { ok: false; fatal: true; message: string }
  | { ok: false; fatal: false; redirect: string };

function withParams(redirectUri: string, params: Record<string, string | undefined>) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

export function checkAuthorizeRequest(params: AuthorizeParams, origin: string): AuthorizeCheck {
  const client = verify<Client>('client', params.client_id);
  if (!client || !params.client_id) {
    return { ok: false, fatal: true, message: 'This app is not registered with StockPulse. Remove it and connect again.' };
  }

  const redirectUri = params.redirect_uri ?? (client.ru.length === 1 ? client.ru[0] : undefined);
  if (!redirectUri || !client.ru.includes(redirectUri)) {
    return { ok: false, fatal: true, message: 'The redirect address does not match the one this app registered.' };
  }

  const reject = (error: string, description: string): AuthorizeCheck => ({
    ok: false,
    fatal: false,
    redirect: withParams(redirectUri, { error, error_description: description, state: params.state, iss: origin }),
  });

  if (params.response_type !== 'code') return reject('unsupported_response_type', 'Only the code flow is supported');
  if (!params.code_challenge || params.code_challenge_method !== 'S256') {
    return reject('invalid_request', 'PKCE with code_challenge_method S256 is required');
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(params.code_challenge)) return reject('invalid_request', 'Malformed code_challenge');
  if (params.resource && !acceptedResources(origin).includes(params.resource)) {
    return reject('invalid_target', 'Unknown resource');
  }

  return {
    ok: true,
    clientId: params.client_id,
    clientName: client.n || new URL(redirectUri).hostname,
    redirectUri,
    resource: params.resource || resourceFor(origin),
    state: params.state,
    challenge: params.code_challenge,
  };
}

/** Where to send the browser once the user approves: the client's callback with a fresh code. */
export function approvedRedirect(check: Extract<AuthorizeCheck, { ok: true }>, origin: string) {
  const code = sign(
    'code',
    {
      cid: clientRef(check.clientId),
      ru: check.redirectUri,
      cc: check.challenge,
      aud: check.resource,
      // Makes every code unique even for identical requests in the same second.
      jti: randomBytes(9).toString('base64url'),
    } satisfies Code & { jti: string },
    CODE_TTL_SECONDS,
  );
  return withParams(check.redirectUri, { code, state: check.state, iss: origin });
}

export function deniedRedirect(check: Extract<AuthorizeCheck, { ok: true }>, origin: string) {
  return withParams(check.redirectUri, {
    error: 'access_denied',
    error_description: 'The user declined',
    state: check.state,
    iss: origin,
  });
}

// ---- Token endpoint ----

function issueTokens(grant: Grant) {
  return {
    access_token: sign('access', grant, ACCESS_TOKEN_TTL_SECONDS),
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: sign('refresh', grant, REFRESH_TOKEN_TTL_SECONDS),
    scope: grant.scope,
  };
}

export function exchangeToken(params: Record<string, string | undefined>, origin: string): Result<ReturnType<typeof issueTokens>> {
  const clientId = params.client_id;
  if (!clientId || !verify<Client>('client', clientId)) return fail('invalid_client', 'Unknown client_id');
  const cid = clientRef(clientId);

  if (params.resource && !acceptedResources(origin).includes(params.resource)) {
    return fail('invalid_target', 'Unknown resource');
  }

  if (params.grant_type === 'authorization_code') {
    const code = verify<Code>('code', params.code);
    if (!code || code.cid !== cid) return fail('invalid_grant', 'The authorization code is invalid or expired');
    if (params.redirect_uri && params.redirect_uri !== code.ru) return fail('invalid_grant', 'redirect_uri does not match');

    const verifier = params.code_verifier;
    if (!verifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
      return fail('invalid_grant', 'A valid code_verifier is required');
    }
    const expected = Buffer.from(code.cc, 'base64url');
    const actual = sha256(verifier);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      return fail('invalid_grant', 'code_verifier does not match');
    }

    return { ok: true, value: issueTokens({ cid, aud: code.aud, scope: OAUTH_SCOPE }) };
  }

  if (params.grant_type === 'refresh_token') {
    const refresh = verify<Grant>('refresh', params.refresh_token);
    if (!refresh || refresh.cid !== cid) return fail('invalid_grant', 'The refresh token is invalid or expired');
    return { ok: true, value: issueTokens({ cid, aud: refresh.aud, scope: refresh.scope }) };
  }

  return fail('unsupported_grant_type', 'Use authorization_code or refresh_token');
}

/** The grant behind an access token presented to the MCP endpoint, or null. */
export function verifyAccessToken(token: string, origin: string) {
  const grant = verify<Grant>('access', token);
  if (!grant || !acceptedResources(origin).includes(grant.aud)) return null;
  return { clientId: grant.cid, scopes: grant.scope.split(' '), expiresAt: grant.exp };
}

/** Fields of an authorization request, taken from a query string or a submitted form. */
export function pickAuthorizeParams(get: (name: string) => unknown): AuthorizeParams {
  const params: AuthorizeParams = {};
  for (const field of AUTHORIZE_FIELDS) {
    const value = get(field);
    if (typeof value === 'string' && value) params[field] = value;
  }
  return params;
}
