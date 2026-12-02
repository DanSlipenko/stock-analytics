import { NextRequest, NextResponse } from 'next/server';
import {
  AUTHORIZE_PATH,
  approvedRedirect,
  checkAuthorizeRequest,
  deniedRedirect,
  oauthConfigured,
  passwordMatches,
  pickAuthorizeParams,
  publicOrigin,
} from '@/lib/oauth';

export const maxDuration = 15;

// 303 so the browser follows with a GET, whatever the form used.
const seeOther = (url: string) => NextResponse.redirect(url, 303);

/** Receives the sign-in form on /oauth/authorize and sends the browser back to the app with a code. */
export async function POST(request: NextRequest) {
  if (!oauthConfigured()) {
    return new NextResponse('Sign-in is not configured on the server.', { status: 503 });
  }

  const form = await request.formData();
  const params = pickAuthorizeParams((name) => form.get(name));
  const origin = publicOrigin(request.headers, request.url);
  const check = checkAuthorizeRequest(params, origin);

  if (!check.ok) {
    // The redirect URI is logged by host only; never the code challenge or state.
    const host = URL.canParse(params.redirect_uri ?? '') ? new URL(params.redirect_uri!).host : 'none';
    console.warn('[oauth] authorization rejected:', check.fatal ? check.message : new URL(check.redirect).searchParams.get('error'), `redirect host: ${host}`);
    return check.fatal ? new NextResponse(check.message, { status: 400 }) : seeOther(check.redirect);
  }

  if (form.get('decision') === 'deny') return seeOther(deniedRedirect(check, origin));

  if (!passwordMatches(form.get('password'))) {
    console.warn('[oauth] wrong password on the approval page');
    const retry = new URL(AUTHORIZE_PATH, origin);
    for (const [key, value] of Object.entries(params)) retry.searchParams.set(key, value);
    retry.searchParams.set('failed', '1');
    return seeOther(retry.toString());
  }

  return seeOther(approvedRedirect(check, origin));
}
