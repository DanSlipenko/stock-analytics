import { NextRequest, NextResponse } from 'next/server';
import { CORS_HEADERS, corsPreflight, exchangeToken, oauthConfigured, publicOrigin } from '@/lib/oauth';

export const maxDuration = 15;

const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };

async function readParams(request: NextRequest): Promise<Record<string, string | undefined>> {
  const raw = await request.text();
  if (request.headers.get('content-type')?.includes('application/json')) {
    try {
      const body = JSON.parse(raw);
      return Object.fromEntries(
        Object.entries(body ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      );
    } catch {
      return {};
    }
  }
  return Object.fromEntries(new URLSearchParams(raw));
}

/** client_id from HTTP Basic auth, for clients that send it there instead of in the body. */
function basicClientId(request: NextRequest) {
  const [scheme, encoded] = request.headers.get('authorization')?.split(' ') ?? [];
  if (scheme?.toLowerCase() !== 'basic' || !encoded) return undefined;
  const [id] = Buffer.from(encoded, 'base64').toString('utf8').split(':');
  try {
    return id ? decodeURIComponent(id) : undefined;
  } catch {
    return undefined;
  }
}

export async function POST(request: NextRequest) {
  if (!oauthConfigured()) {
    return NextResponse.json({ error: 'temporarily_unavailable' }, { status: 503, headers: CORS_HEADERS });
  }

  const params = await readParams(request);
  params.client_id ??= basicClientId(request);

  const result = exchangeToken(params, publicOrigin(request.headers, request.url));
  const headers = { ...CORS_HEADERS, ...NO_STORE };
  if (result.ok) return NextResponse.json(result.value, { headers });

  // Clients only report "couldn't connect", so the reason goes to the function logs.
  console.warn('[oauth] token request rejected:', params.grant_type, result.error.error, result.error.error_description);
  const status = result.error.error === 'invalid_client' ? 401 : 400;
  return NextResponse.json(result.error, { status, headers });
}

export const OPTIONS = corsPreflight;
