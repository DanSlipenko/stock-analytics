import { NextRequest, NextResponse } from 'next/server';
import { CORS_HEADERS, corsPreflight, oauthConfigured, registerClient } from '@/lib/oauth';

export const maxDuration = 15;

/** Dynamic client registration (RFC 7591). Nothing is stored: the client_id is a signed copy of the registration. */
export async function POST(request: NextRequest) {
  if (!oauthConfigured()) {
    return NextResponse.json({ error: 'temporarily_unavailable' }, { status: 503, headers: CORS_HEADERS });
  }

  const result = registerClient(await request.json().catch(() => null));
  if (result.ok) {
    return NextResponse.json(result.value, { status: 201, headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store' } });
  }
  // Clients only report "couldn't connect", so the reason goes to the function logs.
  console.warn('[oauth] registration rejected:', result.error.error, result.error.error_description);
  return NextResponse.json(result.error, { status: 400, headers: CORS_HEADERS });
}

export const OPTIONS = corsPreflight;
