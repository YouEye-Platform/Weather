import { NextResponse, type NextRequest } from "next/server";
import { checkIdentitySession, verifySession } from "@/lib/auth";
import { ID_TOKEN_COOKIE, hintFor, idTokenCookie, postLogoutRedirectUri } from "@/lib/auth/sign-out";

const APP_COOKIE = "ye-weather-session";

/**
 * Clears the app's session and answers with YouEye ID's end-session URL for the
 * page to follow: the app's own client (IDENTITY_CLIENT_ID), the dashboard as
 * post_logout_redirect_uri and, when the kept ID token names this session and
 * that session is still live, id_token_hint (no confirmation page). Ending the
 * YouEye ID session signs the person out of every app: each app checks it on
 * every request. When the YouEye ID session has already ended (a sign-out
 * elsewhere, or expiry) nothing is left to end and the page goes straight to
 * the dashboard: an older YouEye ID refuses a hint for a session it no longer
 * has. The middleware only lets same-origin posts reach this route.
 */
export async function POST(request: NextRequest) {
  const token = request.cookies.get(APP_COOKIE)?.value;
  const session = token ? await verifySession(token) : null;
  // This route is public: the middleware has not checked the identity session.
  const identity = session ? await checkIdentitySession(session) : "unknown";
  const hint = session && identity === "live"
    ? hintFor(request.cookies.get(ID_TOKEN_COOKIE)?.value, session.identitySessionId)
    : null;

  const identityUrl = process.env.IDENTITY_URL || "";
  const clientId = process.env.IDENTITY_CLIENT_ID || "";
  const dashboardUrl = postLogoutRedirectUri(process.env.WEATHER_EXTERNAL_URL || process.env.NEXT_PUBLIC_APP_URL || "");
  let redirect: string | null = dashboardUrl;
  if (identityUrl && clientId && identity !== "ended") {
    const endSession = new URL(`${identityUrl}/application/o/${encodeURIComponent(clientId)}/end-session/`);
    if (hint) endSession.searchParams.set("id_token_hint", hint);
    if (dashboardUrl) endSession.searchParams.set("post_logout_redirect_uri", dashboardUrl);
    redirect = endSession.toString();
  }

  const response = NextResponse.json({ ok: true, redirect });
  response.cookies.delete(APP_COOKIE);
  // delete() writes an expired cookie; it must name the path the cookie was set with.
  if (request.cookies.has(ID_TOKEN_COOKIE)) response.cookies.delete(idTokenCookie());
  return response;
}
