import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { checkAuthorizeRequest, oauthConfigured, pickAuthorizeParams, publicOrigin } from "@/lib/oauth";
import AuthorizeForm from "./AuthorizeForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Connect to StockPulse",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function Notice({ title, message }: { title: string; message: string }) {
  return (
    <main className="login-page">
      <div className="login-panel">
        <div className="sidebar-brand">
          <div className="sidebar-brand-icon">S</div>
          <span className="sidebar-brand-text">Finances</span>
        </div>
        <h1 className="login-title">{title}</h1>
        <p className="login-subtitle">{message}</p>
      </div>
    </main>
  );
}

/** The OAuth authorization endpoint: an AI app sends the user here to approve its access. */
export default async function AuthorizePage({ searchParams }: { searchParams: SearchParams }) {
  if (!oauthConfigured()) {
    return <Notice title="Can't connect" message="Sign-in is not configured on the server." />;
  }

  const query = await searchParams;
  const params = pickAuthorizeParams((name) => query[name]);
  const check = checkAuthorizeRequest(params, publicOrigin(await headers()));

  if (!check.ok) {
    // Errors the app can handle go back to it; an untrusted client or callback stays here.
    if (!check.fatal) redirect(check.redirect);
    return <Notice title="Can't connect" message={check.message} />;
  }

  return (
    <main className="login-page">
      <AuthorizeForm
        clientName={check.clientName}
        site={new URL(check.redirectUri).hostname}
        fields={params as Record<string, string>}
        failed={query.failed === "1"}
      />
    </main>
  );
}
