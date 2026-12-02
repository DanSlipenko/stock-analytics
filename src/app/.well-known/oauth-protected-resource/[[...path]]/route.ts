import { NextRequest, NextResponse } from 'next/server';
import { CORS_HEADERS, corsPreflight, protectedResourceMetadata, publicOrigin } from '@/lib/oauth';

// Served at both /.well-known/oauth-protected-resource and the path-suffixed
// /.well-known/oauth-protected-resource/api/mcp (RFC 9728); clients try either.
export function GET(request: NextRequest) {
  return NextResponse.json(protectedResourceMetadata(publicOrigin(request.headers, request.url)), {
    headers: { ...CORS_HEADERS, 'Cache-Control': 'public, max-age=3600' },
  });
}

export const OPTIONS = corsPreflight;
