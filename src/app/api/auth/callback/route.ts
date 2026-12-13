import { NextResponse, type NextRequest } from "next/server";
import { getOAuthConfig, exchangeCodeForToken, fetchUserInfo } from "@/lib/auth/identity";
import { createSession } from "@/lib/auth";
import { isYouEyeAdmin } from "@/lib/auth/admin";
import { ID_TOKEN_COOKIE_MAX_VALUE, SESSION_MAX_AGE, idTokenCookie } from "@/lib/auth/sign-out";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const storedState = request.cookies.get("weather-oauth-state")?.value;

  // YouEye ID said no: the person may not use this app (the owner took the access away or never gave it), or they
  // didn't allow it. Starting the sign-in again would only get the same answer, over and over: show why instead.
  // Only for the answer to this browser's own sign-in (its state): a link from elsewhere starts a sign-in.
  if (searchParams.has("error") && state && state === storedState) {
    const externalUrl = process.env.WEATHER_EXTERNAL_URL || `${request.nextUrl.protocol}//${request.nextUrl.host}`;
    const response = NextResponse.redirect(`${externalUrl.replace(/\/$/, "")}/no-access`);
    response.cookies.delete("weather-oauth-state");
    response.cookies.delete("weather-oauth-redirect");
    return response;
  }

  if (!code || !state || state !== storedState) {
    return NextResponse.redirect(new URL("/api/auth/sso", request.url));
  }

  const config = getOAuthConfig();
  if (!config) return NextResponse.json({ error: "SSO not configured" }, { status: 503 });

  const externalUrl = process.env.WEATHER_EXTERNAL_URL || `${request.nextUrl.protocol}//${request.nextUrl.host}`;
  const redirectUri = `${externalUrl}/api/auth/callback`;

  const tokenData = await exchangeCodeForToken(config, code, redirectUri);
  if (!tokenData) return NextResponse.redirect(new URL("/api/auth/sso", request.url));

  const userInfo = await fetchUserInfo(config, tokenData.access_token);
  if (!userInfo) return NextResponse.redirect(new URL("/api/auth/sso", request.url));
  if (!userInfo.sid) return NextResponse.redirect(new URL("/api/auth/sso", request.url));

  const isAdmin = isYouEyeAdmin(userInfo.groups);
  const sessionToken = await createSession({
    userId: userInfo.sub,
    identitySessionId: userInfo.sid,
    username: userInfo.preferred_username || userInfo.name || "user",
    name: userInfo.name || userInfo.preferred_username || "User",
    email: userInfo.email || "",
    isAdmin,
    groups: userInfo.groups || [],
  });

  const externalRoot = process.env.WEATHER_EXTERNAL_URL ?? new URL("/", request.url).origin;
  const postLoginRedirect = request.cookies.get("weather-oauth-redirect")?.value;
  const redirectTo = postLoginRedirect && postLoginRedirect.startsWith("/")
    ? `${externalRoot}${postLoginRedirect}`
    : `${externalRoot}/`;
  const response = NextResponse.redirect(redirectTo);
  response.cookies.set("ye-weather-session", sessionToken, {
    httpOnly: true,
    secure: process.env.SECURE_COOKIES !== "false",
    sameSite: "lax",
    maxAge: SESSION_MAX_AGE,
    path: "/",
  });
  // The ID token, for the logout route only: it lets YouEye ID sign out without asking.
  if (tokenData.id_token && tokenData.id_token.length <= ID_TOKEN_COOKIE_MAX_VALUE) {
    response.cookies.set({ ...idTokenCookie(), value: tokenData.id_token, maxAge: SESSION_MAX_AGE });
  } else {
    response.cookies.delete(idTokenCookie());
  }
  response.cookies.delete("weather-oauth-state");
  response.cookies.delete("weather-oauth-redirect");
  return response;
}
