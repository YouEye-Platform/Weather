import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

// A person whose access to Weather was taken away keeps its cookie in their browser. Every private route
// refuses it once YouEye ID's session check says no, and the sign-in that follows ends on a page that says why, not in a
// loop through YouEye ID (it answers access_denied, and a new sign-in would get the same answer).
const root = join(import.meta.dirname, '..');
const require = createRequire(join(root, 'package.json'));
const { NextRequest } = require('next/server');
const read = (path) => readFileSync(join(root, path), 'utf8');

function load(path, mocks, extras = {}) {
  const code = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: (name) => mocks[name] ?? require(name), URL, URLSearchParams, Request,
    Response, Headers, TextEncoder, AbortSignal, ...extras });
  return exports;
}

function files(dir, name) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(`${dir}/${e.name}`, name) : e.name === name ? [`${dir}/${e.name}`] : []);
}
// src/app/api/x/[id]/route.ts -> /api/x/x
// A route group's folder, (app), is not part of the URL.
const urlPath = (file) => '/' + relative(join(root, 'src/app'), join(root, file)).split('/').filter((s) => !/^\(.*\)$/.test(s)).join('/')
  .replace(/\/(route\.ts|page\.tsx)$/, '')
  .replace(/^(route\.ts|page\.tsx)$/, '').replace(/\[[^\]]+\]/g, 'x');

const appPublic = JSON.parse(read('src/proxy.ts').match(/publicRoutes:\s*(\[[^\]]*\])/)[1].replace(/'/g, '"'));
const env = { JWT_SECRET: 'x'.repeat(32), IDENTITY_URL: 'https://id.example', IDENTITY_CLIENT_ID: 'youeye-app-weather',
  IDENTITY_CLIENT_SECRET: 'fixture', WEATHER_EXTERNAL_URL: 'https://weather.example.test' };
let identityAnswer = 204;
const { createCanvasProxy } = load('src/lib/proxy/index.ts', {
  jose: { jwtVerify: async () => ({ payload: { userId: 'person', identitySessionId: 'sid', iat: 100 } }) },
  '../security/same-origin': load('src/lib/security/same-origin.ts', {}),
}, { process: { env }, fetch: async () => new Response(null, { status: identityAnswer }) });
const proxy = createCanvasProxy({ appId: 'ye-weather', publicRoutes: appPublic });
const isPublic = (path) => [
  '/api/auth/sso', '/api/auth/callback', '/api/auth/logout', '/api/health', '/api/manifest', '/no-access',
  '/offline', ...appPublic, // /offline: the service worker's page, no data
].some((r) => path === r || (r.endsWith('/') && path.startsWith(r)));
const request = (path) => new NextRequest(`https://weather.example.test${path}`, {
  headers: { cookie: 'ye-weather-session=kept-cookie' },
});

test('every private route and page refuses a kept cookie once YouEye ID says the session may no longer use the app', async () => {
  const routes = [...files('src/app/api', 'route.ts'), ...files('src/app', 'page.tsx').filter((f) => !f.startsWith('src/app/api/'))];
  assert.ok(routes.length > 3, 'the routes are found');
  assert.ok(routes.map(urlPath).includes('/') && routes.map(urlPath).every((path) => !path.includes('(')), 'the pages are checked at their URLs (a route group adds nothing)');
  for (const file of routes) {
    const path = urlPath(file);
    if (isPublic(path)) continue;
    identityAnswer = 204;
    assert.equal((await proxy(request(path))).status, 200, `${path} opens with a live session`);
    identityAnswer = 401;
    const refused = await proxy(request(path));
    if (path.startsWith('/api/')) {
      assert.equal(refused.status, 401, `${path} answers 401`);
    } else {
      assert.equal(refused.status, 307, `${path} starts a new sign-in`);
      assert.equal(refused.headers.get('location'), 'https://weather.example.test/api/auth/sso');
    }
    assert.match(refused.headers.get('set-cookie') ?? '', /ye-weather-session=;/, `${path} drops the kept cookie`);
  }
});

const signOut = load('src/lib/auth/sign-out.ts', {}, { process: { env } });
const { GET: callback } = load('src/app/api/auth/callback/route.ts', {
  '@/lib/auth/identity': { getOAuthConfig: () => null, exchangeCodeForToken: async () => null, fetchUserInfo: async () => null },
  '@/lib/auth': { getOAuthConfig: () => null, exchangeCodeForToken: async () => null, fetchUserInfo: async () => null,
    createSession: async () => 'session-token' },
  '@/lib/auth/admin': { isYouEyeAdmin: () => false },
  '@/lib/auth/sign-out': signOut,
}, { process: { env } });
const helper = { '@/lib/auth/sign-out': signOut };

test('YouEye ID refusing the sign-in ends on the no-access page, not a new sign-in', async () => {
  for (const query of ['error=access_denied&error_description=No&state=state', 'error=access_denied&state=state', 'error=server_error&state=state']) {
    const response = await callback(new NextRequest(`https://weather.example.test/api/auth/callback?${query}`, {
      headers: { cookie: 'weather-oauth-state=state; weather-oauth-redirect=/x' },
    }));
    assert.equal(response.status, 307, query);
    assert.equal(response.headers.get('location'), 'https://weather.example.test/no-access', query);
    const cookies = response.headers.get('set-cookie') ?? '';
    assert.match(cookies, /weather-oauth-state=;/);
    assert.match(cookies, /weather-oauth-redirect=;/);
    assert.doesNotMatch(cookies, /session-token/, 'nobody is signed in');
  }
  // A callback without an answer, and an error that isn't the answer to this browser's sign-in (no state, another
  // state, no state cookie: a link from elsewhere), start the sign-in again, as before.
  const restarts = [
    new NextRequest('https://weather.example.test/api/auth/callback'),
    new NextRequest('https://weather.example.test/api/auth/callback?error=access_denied', { headers: { cookie: 'weather-oauth-state=state' } }),
    new NextRequest('https://weather.example.test/api/auth/callback?error=access_denied&state=other', { headers: { cookie: 'weather-oauth-state=state' } }),
    new NextRequest('https://weather.example.test/api/auth/callback?error=access_denied&state=state'),
  ];
  for (const plain of restarts) {
    assert.equal((await callback(plain)).headers.get('location'), 'https://weather.example.test/api/auth/sso', plain.url);
  }
});

test('the no-access page opens without a session and says why, with the dashboard and a new try', async () => {
  identityAnswer = 401;
  assert.equal((await proxy(new NextRequest('https://weather.example.test/no-access'))).status, 200);
  assert.equal((await proxy(request('/no-access'))).status, 200, 'a refused cookie does not loop either');
  const { renderToStaticMarkup } = require('react-dom/server');
  const english = JSON.parse(read('messages/en.json')).interface;
  const page = load('src/app/(app)/no-access/page.tsx', {
    'next-intl/server': { getTranslations: async () => (key) => english[key] ?? `missing ${key}` },
    ...helper,
  }, { process: { env } });
  const html = renderToStaticMarkup(await page.default());
  assert.doesNotMatch(html, /missing /);
  assert.match(html, /Weather can(&#x27;|')t sign you in/);
  assert.match(html, /doesn(&#x27;|')t have access to Weather/);
  assert.match(html, /href="https:\/\/example.test\/"/);
  assert.match(html, /href="\/api\/auth\/sso"/);
});


test('YouEye\'s ticket request reaches /api/inter-app/provide without a session; nothing else does', async () => {
  const ticketRoutes = JSON.parse(read('src/proxy.ts').match(/ticketRoutes:\s*(\[[^\]]*\])/)[1].replace(/'/g, '"'));
  assert.deepEqual(ticketRoutes, ['/api/inter-app/provide']);
  const guarded = createCanvasProxy({ appId: 'ye-weather', publicRoutes: appPublic, ticketRoutes });
  const server = (path, { method = 'POST', ticket = 'a'.repeat(43) } = {}) => new NextRequest(`https://weather.example.test${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(ticket ? { 'x-youeye-inter-app-ticket': ticket } : {}) },
    ...(method === 'POST' ? { body: '{}' } : {}),
  });
  // through to the route, which redeems the ticket with the box
  assert.equal((await guarded(server('/api/inter-app/provide'))).status, 200);
  // without a ticket, another route, or another method: the session is asked for as before
  assert.equal((await guarded(server('/api/inter-app/provide', { ticket: null }))).status, 401);
  assert.equal((await guarded(server('/api/locations'))).status, 401);
  assert.equal((await guarded(server('/api/inter-app/provide', { method: 'GET' }))).status, 401);
  // a browser on another site cannot use it: the same-origin rule still comes first
  const crossSite = new NextRequest('https://weather.example.test/api/inter-app/provide', {
    method: 'POST', body: '{}',
    headers: { origin: 'https://evil.example.test', 'x-youeye-inter-app-ticket': 'a'.repeat(43) },
  });
  assert.equal((await guarded(crossSite)).status, 403);
});
