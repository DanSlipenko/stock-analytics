import { NextRequest, NextResponse } from 'next/server';
import { CORS_HEADERS, authorizationServerMetadata, corsPreflight, publicOrigin } from '@/lib/oauth';

// RFC 8414 metadata. The optional path segment covers clients that append the
// resource path when looking it up.
export function GET(request: NextRequest) {
  return NextResponse.json(authorizationServerMetadata(publicOrigin(request.headers, request.url)), {
    headers: { ...CORS_HEADERS, 'Cache-Control': 'public, max-age=3600' },
  });
}

export const OPTIONS = corsPreflight;
