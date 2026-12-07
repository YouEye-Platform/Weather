/**
 * Sign-out helpers shared by /api/auth/callback and /api/auth/logout.
 *
 * The callback keeps the ID token from sign-in for one-click sign-out: YouEye ID
 * ends the session at once when the end-session request carries it as
 * id_token_hint, and asks the person first when it doesn't. Only the logout
 * route receives that cookie.
 */

import { decodeJwt } from "jose";

export const ID_TOKEN_COOKIE = "weather-id-token";
export const ID_TOKEN_COOKIE_PATH = "/api/auth/logout";
/** A token too big for a cookie is not kept; that sign-out asks first. */
export const ID_TOKEN_COOKIE_MAX_VALUE = 3800;
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

/** Attributes of the ID token cookie; delete() must repeat its path. */
export function idTokenCookie() {
  return {
    name: ID_TOKEN_COOKIE,
    httpOnly: true,
    secure: process.env.SECURE_COOKIES !== "false",
    sameSite: "lax" as const,
    path: ID_TOKEN_COOKIE_PATH,
  };
}

/**
 * Where YouEye ID sends the person after signing out: the dashboard,
 * https://<domain>/ with its trailing slash, exactly as the app's client
 * registers it. The domain is the app URL's host without its first label
 * (https://weather.example.test -> https://example.test/).
 */
export function postLogoutRedirectUri(appUrl: string): string | null {
  try {
    const host = new URL(appUrl).hostname;
    const labels = host.split(".");
    if (labels.length < 2) return null;
    return `https://${labels.slice(1).join(".")}/`;
  } catch {
    return null;
  }
}

/** The kept ID token, only when it names the session being ended (else YouEye ID would refuse it). */
export function hintFor(token: string | undefined, identitySessionId: string | undefined): string | null {
  if (!token || !identitySessionId) return null;
  try {
    return decodeJwt(token).sid === identitySessionId ? token : null;
  } catch {
    return null;
  }
}
