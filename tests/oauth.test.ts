import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { POST as register } from '@/app/api/oauth/register/route';
import { POST as authorize } from '@/app/api/oauth/authorize/route';
import { POST as token } from '@/app/api/oauth/token/route';
import { GET as resourceMetadata } from '@/app/.well-known/oauth-protected-resource/[[...path]]/route';
import { GET as serverMetadata } from '@/app/.well-known/oauth-authorization-server/[[...path]]/route';
import { verifyAccessToken } from '@/lib/oauth';

// lib/oauth reads these per call, so setting them here (after the imports) is enough.
process.env.SESSION_SECRET = 'test-session-secret';
process.env.APP_PASSWORD = 'correct horse';

const ORIGIN = 'https://stock.test';
const CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect';

const json = (path: string, body: unknown) =>
  new NextRequest(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const form = (path: string, fields: Record<string, string>) =>
  new NextRequest(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  });

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

async function registerClient(redirectUris = [CALLBACK]) {
  const res = await register(json('/api/oauth/register', { redirect_uris: redirectUris, client_name: 'ChatGPT' }));
  assert.equal(res.status, 201);
  return (await res.json()).client_id as string;
}

function authorizeFields(clientId: string, challenge: string, extra: Record<string, string> = {}) {
  return {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'xyz',
    resource: `${ORIGIN}/api/mcp`,
    ...extra,
  };
}

async function getCode(clientId: string, challenge: string) {
  const res = await authorize(form('/api/oauth/authorize', { ...authorizeFields(clientId, challenge), password: 'correct horse', decision: 'allow' }));
  assert.equal(res.status, 303);
  const location = new URL(res.headers.get('location')!);
  assert.equal(`${location.origin}${location.pathname}`, CALLBACK);
  assert.equal(location.searchParams.get('state'), 'xyz');
  assert.equal(location.searchParams.get('iss'), ORIGIN);
  return location.searchParams.get('code')!;
}

const exchange = (fields: Record<string, string>) => token(form('/api/oauth/token', fields));

test('metadata points clients at the MCP resource and this server', async () => {
  const resource = await (await resourceMetadata(new NextRequest(`${ORIGIN}/.well-known/oauth-protected-resource/api/mcp`))).json();
  assert.equal(resource.resource, `${ORIGIN}/api/mcp`);
  assert.deepEqual(resource.authorization_servers, [ORIGIN]);

  const server = await (await serverMetadata(new NextRequest(`${ORIGIN}/.well-known/oauth-authorization-server`))).json();
  assert.equal(server.issuer, ORIGIN);
  assert.equal(server.authorization_endpoint, `${ORIGIN}/oauth/authorize`);
  assert.equal(server.token_endpoint, `${ORIGIN}/api/oauth/token`);
  assert.equal(server.registration_endpoint, `${ORIGIN}/api/oauth/register`);
  assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
});

test('registration only accepts ChatGPT and Claude callbacks', async () => {
  for (const uri of ['https://evil.example/cb', 'http://chatgpt.com/cb', 'https://chatgpt.com.evil.example/cb', 'https://chatgpt.com:8443/cb']) {
    const res = await register(json('/api/oauth/register', { redirect_uris: [uri] }));
    assert.equal(res.status, 400, uri);
    assert.equal((await res.json()).error, 'invalid_redirect_uri');
  }
  assert.equal((await register(json('/api/oauth/register', {}))).status, 400);
  await registerClient(['https://claude.ai/api/mcp/auth_callback']);

  // A client asking for a secret is registered as public instead of refused.
  const res = await register(json('/api/oauth/register', { redirect_uris: [CALLBACK], token_endpoint_auth_method: 'client_secret_basic' }));
  assert.equal(res.status, 201);
  assert.equal((await res.json()).token_endpoint_auth_method, 'none');
});

test('the token endpoint also takes client_id from HTTP Basic auth', async () => {
  const clientId = await registerClient();
  const { verifier, challenge } = pkce();
  const code = await getCode(clientId, challenge);
  const res = await token(
    new NextRequest(`${ORIGIN}/api/oauth/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: verifier }).toString(),
    }),
  );
  assert.equal(res.status, 200);
});

test('full sign-in: code, token exchange, refresh, and the token opens /api/mcp', async () => {
  const clientId = await registerClient();
  const { verifier, challenge } = pkce();
  const code = await getCode(clientId, challenge);

  const res = await exchange({ grant_type: 'authorization_code', code, client_id: clientId, code_verifier: verifier, redirect_uri: CALLBACK });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const tokens = await res.json();
  assert.equal(tokens.token_type, 'Bearer');
  assert.ok(verifyAccessToken(tokens.access_token, ORIGIN));

  const refreshed = await exchange({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId });
  assert.equal(refreshed.status, 200);
  assert.ok(verifyAccessToken((await refreshed.json()).access_token, ORIGIN));

  // The MCP route reads its own env at import, so load it after setting them.
  process.env.MCP_AUTH_TOKEN = 'static-token';
  process.env.MONGODB_URI ??= 'mongodb://127.0.0.1:1/unused';
  const { POST: mcp } = await import('@/app/api/mcp/route');
  const listTools = (bearer: string) =>
    mcp(
      new Request(`${ORIGIN}/api/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${bearer}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      }),
    );

  const ok = await listTools(tokens.access_token);
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /list_campaigns/);
  // The static token still works alongside OAuth.
  assert.equal((await listTools('static-token')).status, 200);

  const denied = await listTools(tokens.refresh_token);
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get('www-authenticate') ?? '', /oauth-protected-resource\/api\/mcp/);
});

test('wrong password returns to the form; cancel tells the app the user declined', async () => {
  const clientId = await registerClient();
  const { challenge } = pkce();

  const wrong = await authorize(form('/api/oauth/authorize', { ...authorizeFields(clientId, challenge), password: 'nope', decision: 'allow' }));
  assert.equal(wrong.status, 303);
  const retry = new URL(wrong.headers.get('location')!);
  assert.equal(retry.pathname, '/oauth/authorize');
  assert.equal(retry.searchParams.get('failed'), '1');
  assert.equal(retry.searchParams.get('client_id'), clientId);
  assert.equal(retry.searchParams.get('password'), null);

  const denied = await authorize(form('/api/oauth/authorize', { ...authorizeFields(clientId, challenge), decision: 'deny' }));
  const location = new URL(denied.headers.get('location')!);
  assert.equal(location.searchParams.get('error'), 'access_denied');
  assert.equal(location.searchParams.get('state'), 'xyz');
});

test('authorization rejects unknown callbacks, unsigned clients and missing PKCE', async () => {
  const clientId = await registerClient();
  const { challenge } = pkce();
  const approve = (fields: Record<string, string>) =>
    authorize(form('/api/oauth/authorize', { ...fields, password: 'correct horse', decision: 'allow' }));

  // Never redirect to a callback the client didn't register.
  assert.equal((await approve(authorizeFields(clientId, challenge, { redirect_uri: 'https://claude.ai/other' }))).status, 400);
  assert.equal((await approve(authorizeFields(`${clientId}x`, challenge))).status, 400);

  const noPkce = await approve(authorizeFields(clientId, challenge, { code_challenge_method: 'plain' }));
  assert.equal(noPkce.status, 303);
  assert.equal(new URL(noPkce.headers.get('location')!).searchParams.get('error'), 'invalid_request');
});

test('a code only works with its own verifier and client, and expires', async (t) => {
  const clientId = await registerClient();
  const otherClient = await registerClient(['https://claude.ai/api/mcp/auth_callback']);
  const { verifier, challenge } = pkce();
  const code = await getCode(clientId, challenge);

  const wrongVerifier = await exchange({ grant_type: 'authorization_code', code, client_id: clientId, code_verifier: pkce().verifier });
  assert.equal((await wrongVerifier.json()).error, 'invalid_grant');

  const wrongClient = await exchange({ grant_type: 'authorization_code', code, client_id: otherClient, code_verifier: verifier });
  assert.equal((await wrongClient.json()).error, 'invalid_grant');

  assert.equal((await exchange({ grant_type: 'authorization_code', code, client_id: clientId, code_verifier: verifier })).status, 200);

  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 6 * 60 * 1000 });
  const expired = await exchange({ grant_type: 'authorization_code', code, client_id: clientId, code_verifier: verifier });
  assert.equal((await expired.json()).error, 'invalid_grant');
});

test('access tokens are bound to this site and cannot be forged', async () => {
  const clientId = await registerClient();
  const { verifier, challenge } = pkce();
  const code = await getCode(clientId, challenge);
  const { access_token } = await (await exchange({ grant_type: 'authorization_code', code, client_id: clientId, code_verifier: verifier })).json();

  assert.equal(verifyAccessToken(access_token, 'https://other.test'), null);
  const [body, mac] = access_token.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), exp: 9e9 })).toString('base64url');
  assert.equal(verifyAccessToken(`${forged}.${mac}`, ORIGIN), null);

  process.env.SESSION_SECRET = 'rotated';
  assert.equal(verifyAccessToken(access_token, ORIGIN), null);
  process.env.SESSION_SECRET = 'test-session-secret';
});
