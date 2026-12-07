import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';

// Sign-out: the app's own client id, the dashboard as the registered post-logout
// redirect (trailing slash), id_token_hint only for the session being ended, and no
// shared logout cookie on the parent domain.
const root = join(import.meta.dirname, '..');
const require = createRequire(join(root, 'package.json'));
const { NextRequest } = require('next/server');
const { SignJWT } = require('jose');

function load(path, mocks = {}) {
  const code = ts.transpileModule(readFileSync(join(root, path), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function('exports', 'require', 'module', code)(mod.exports, (name) => {
    if (name in mocks) return mocks[name];
    if (name.startsWith('@/')) throw new Error(`Unmocked dependency: ${name}`);
    return require(name);
  }, mod);
  return mod.exports;
}

const key = new TextEncoder().encode('k'.repeat(32));
const jwt = (claims) => new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).sign(key);
const signOut = load('src/lib/auth/sign-out.ts');
let session = null;
let identity = 'live';
const { POST: logout } = load('src/app/api/auth/logout/route.ts', {
  '@/lib/auth': {
    verifySession: async (token) => (token === 'session-token' ? session : null),
    checkIdentitySession: async () => identity,
  },
  '@/lib/auth/sign-out': signOut,
});

const env = {
  IDENTITY_URL: 'https://id.example.test',
  IDENTITY_CLIENT_ID: 'youeye-app-weather',
  IDENTITY_CLIENT_SECRET: 'secret',
  WEATHER_EXTERNAL_URL: 'https://weather.example.test',
  YOUEYE_UI_URL: 'https://elsewhere.example.test',
};
function withEnv(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  return Promise.resolve(fn()).finally(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
}
function logoutRequest(cookies) {
  return new NextRequest('https://weather.example.test/api/auth/logout', {
    method: 'POST',
    headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') },
  });
}

test('the dashboard is https://<domain>/ with its trailing slash', () => {
  assert.equal(signOut.postLogoutRedirectUri('https://weather.example.test'), 'https://example.test/');
  assert.equal(signOut.postLogoutRedirectUri('https://weather.box.example.org/'), 'https://box.example.org/');
  assert.equal(signOut.postLogoutRedirectUri(''), null);
});

test('logout names the client from IDENTITY_CLIENT_ID and the registered redirect', () => withEnv(env, async () => {
  session = { identitySessionId: 'sid-1' };
  const res = await logout(logoutRequest({ 'ye-weather-session': 'session-token' }));
  const { ok, redirect } = await res.json();
  assert.equal(ok, true);
  const url = new URL(redirect);
  assert.equal(url.origin + url.pathname, 'https://id.example.test/application/o/youeye-app-weather/end-session/');
  assert.equal(url.searchParams.get('post_logout_redirect_uri'), 'https://example.test/', 'not YOUEYE_UI_URL');
  assert.equal(url.searchParams.get('id_token_hint'), null);
  const cookies = res.headers.getSetCookie();
  assert.ok(cookies.some((c) => c.startsWith('ye-weather-session=;')), cookies.join('\n'));
  assert.ok(!cookies.some((c) => c.includes('ye-logout-ts')), cookies.join('\n'));
}));

test('the client id is URL-encoded and no identity URL falls back to the dashboard', () => withEnv(env, async () => {
  session = null;
  await withEnv({ IDENTITY_CLIENT_ID: 'a/b c' }, async () => {
    const { redirect } = await (await logout(logoutRequest({}))).json();
    assert.equal(new URL(redirect).pathname, '/application/o/a%2Fb%20c/end-session/');
  });
  await withEnv({ IDENTITY_URL: '' }, async () => {
    const { redirect } = await (await logout(logoutRequest({}))).json();
    assert.equal(redirect, 'https://example.test/');
  });
}));

test('id_token_hint only when the kept token names the session being ended', () => withEnv(env, async () => {
  session = { identitySessionId: 'sid-1' };
  const matching = await jwt({ sid: 'sid-1' });
  let res = await logout(logoutRequest({ 'ye-weather-session': 'session-token', 'weather-id-token': matching }));
  assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), matching);
  const deleted = res.headers.getSetCookie().find((c) => c.startsWith('weather-id-token='));
  assert.match(deleted, /^weather-id-token=; Path=\/api\/auth\/logout; Expires=Thu, 01 Jan 1970/);

  res = await logout(logoutRequest({ 'ye-weather-session': 'session-token', 'weather-id-token': await jwt({ sid: 'other' }) }));
  assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), null);

  res = await logout(logoutRequest({ 'weather-id-token': matching }));
  assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), null, 'no session, no hint');

  res = await logout(logoutRequest({ 'ye-weather-session': 'forged', 'weather-id-token': matching }));
  assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), null, 'unverified session, no hint');

  res = await logout(logoutRequest({ 'ye-weather-session': 'session-token', 'weather-id-token': 'not-a-jwt' }));
  assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), null);
}));

function callbackWith(idToken) {
  return load('src/app/api/auth/callback/route.ts', {
    '@/lib/auth/identity': {
      getOAuthConfig: () => ({ clientId: 'youeye-app-weather' }),
      exchangeCodeForToken: async () => ({ access_token: 'a', id_token: idToken }),
      fetchUserInfo: async () => ({ sub: 'u1', sid: 'sid-1', preferred_username: 'tester', groups: [] }),
    },
    '@/lib/auth': { createSession: async () => 'session-token' },
    '@/lib/auth/admin': { isYouEyeAdmin: () => false },
    '@/lib/auth/sign-out': signOut,
  }).GET;
}
const callbackRequest = () => new NextRequest('https://weather.example.test/api/auth/callback?code=c&state=s', {
  headers: { cookie: 'weather-oauth-state=s' },
});

test('the callback keeps the ID token for the logout route only', () => withEnv(env, async () => {
  const res = await callbackWith('header.payload.signature')(callbackRequest());
  const cookies = res.headers.getSetCookie();
  const idToken = cookies.find((c) => c.startsWith('weather-id-token='));
  assert.ok(idToken, cookies.join('\n'));
  assert.match(idToken, /^weather-id-token=header\.payload\.signature; Path=\/api\/auth\/logout;/);
  assert.match(idToken, /Max-Age=2592000/);
  assert.match(idToken, /HttpOnly/);
  assert.match(idToken, /Secure/);
  assert.match(idToken, /SameSite=lax/i);
  assert.ok(cookies.some((c) => c.startsWith('ye-weather-session=session-token; Path=/;')));
}));

test('the callback keeps no ID token that is missing or too big for a cookie', () => withEnv(env, async () => {
  for (const idToken of [undefined, 'x'.repeat(3801)]) {
    const cookies = (await callbackWith(idToken)(callbackRequest())).headers.getSetCookie();
    const kept = cookies.find((c) => c.startsWith('weather-id-token='));
    assert.match(kept, /^weather-id-token=; Path=\/api\/auth\/logout; Expires=Thu, 01 Jan 1970/, String(idToken?.length));
  }
  await withEnv({ SECURE_COOKIES: 'false' }, async () => {
    const cookies = (await callbackWith('h.p.s')(callbackRequest())).headers.getSetCookie();
    assert.doesNotMatch(cookies.find((c) => c.startsWith('weather-id-token=')), /Secure/);
  });
}));

test('a session already ended in YouEye ID goes straight to the dashboard', () => withEnv(env, async () => {
  // Signed out in another app (or the dashboard) first: YouEye ID refuses a hint for a session it no longer has.
  session = { identitySessionId: 'sid-1' };
  const matching = await jwt({ sid: 'sid-1' });
  const cookies = { 'ye-weather-session': 'session-token', 'weather-id-token': matching };
  identity = 'ended';
  try {
    let res = await logout(logoutRequest(cookies));
    assert.equal((await res.json()).redirect, 'https://example.test/');
    assert.ok(res.headers.getSetCookie().some((c) => c.startsWith('ye-weather-session=;')));
    assert.ok(res.headers.getSetCookie().some((c) => c.startsWith('weather-id-token=; Path=/api/auth/logout;')));

    identity = 'unknown'; // YouEye ID did not answer: end-session without a hint can't be refused
    res = await logout(logoutRequest(cookies));
    const url = new URL((await res.json()).redirect);
    assert.equal(url.pathname, '/application/o/youeye-app-weather/end-session/');
    assert.equal(url.searchParams.get('id_token_hint'), null);
    assert.equal(url.searchParams.get('post_logout_redirect_uri'), 'https://example.test/');

    identity = 'live';
    res = await logout(logoutRequest(cookies));
    assert.equal(new URL((await res.json()).redirect).searchParams.get('id_token_hint'), matching);
  } finally {
    identity = 'live';
  }
}));

test('checkIdentitySession: 204 live, 401 ended, anything else unknown', () => withEnv(env, async () => {
  const { checkIdentitySession } = load('src/lib/auth/session.ts', { 'next/headers': { cookies: async () => ({}) } });
  const saved = globalThis.fetch;
  const calls = [];
  let answer = () => new Response(null, { status: 204 });
  globalThis.fetch = async (url, options) => { calls.push({ url, headers: options.headers }); return answer(); };
  try {
    const live = { userId: 'u1', identitySessionId: 'sid-1', iat: 100 };
    assert.equal(await checkIdentitySession(live), 'live');
    assert.equal(calls[0].url, 'https://id.example.test/identity/session/check');
    assert.equal(calls[0].headers['x-youeye-expected-sid'], 'sid-1');
    assert.equal(calls[0].headers['x-youeye-session-issued-at'], '100');
    answer = () => new Response(null, { status: 401 });
    assert.equal(await checkIdentitySession(live), 'ended');
    answer = () => new Response(null, { status: 502 });
    assert.equal(await checkIdentitySession(live), 'unknown');
    answer = () => { throw new TypeError('fetch failed'); };
    assert.equal(await checkIdentitySession(live), 'unknown');
    assert.equal(await checkIdentitySession({ userId: 'u1', iat: 100 }), 'unknown');
  } finally {
    globalThis.fetch = saved;
  }
}));

test('no shared logout cookie anywhere in the source', () => {
  const walk = (dir) => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);
  const hits = walk('src').filter((path) => readFileSync(join(root, path), 'utf8').includes('ye-logout-ts'));
  assert.deepEqual(hits, []);
  assert.doesNotMatch(readFileSync(join(root, 'src/app/api/auth/logout/route.ts'), 'utf8'), /SSO_SLUG|YOUEYE_UI_URL/);
});
