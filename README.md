# YouEye Weather

Multi-location weather app for the [YouEye](https://github.com/YouEye-Platform/YouEye) platform.

Weather runs as a native YouEye app. It provides current conditions, forecasts, dashboard widgets, and timeline cards with account and settings integration supplied by YouEye.

`VERSION` holds the release line; each build is published on dev as `X.Y.Z-dev.N` and carries only the line (see [CONTRIBUTING.md](CONTRIBUTING.md)).

## Features

- Current conditions with temperature, humidity, wind, and UV index
- Hourly and multi-day forecasts
- Multiple saved locations
- Location search with geocoding
- Current weather and forecast dashboard widgets
- Timeline info-card surface for weather summaries
- App-owned settings panel for YouEye Settings
- Theme, language, and account menu integration
- PWA-ready build with service worker assets

Current conditions load independently of the optional forecast. If a forecast
request fails, current conditions remain visible alongside a translated retry
notice. Changing locations cancels the previous request and ignores its late
responses.

## YouEye Surfaces

| Surface | Purpose |
|---|---|
| `/` | Main Weather app |
| `/embed/widget/weather-current` | Dashboard current weather widget |
| `/embed/widget/weather-forecast` | Dashboard forecast widget |
| `/embed/card/weather` | Timeline/info-card surface |
| `/embed/settings` | App settings panel shown inside YouEye Settings |
| `/api/manifest` | Native app manifest consumed by Market and UI |
| `/api/health` | Container health and version endpoint |

Embeds emit `youeye:ready` and `youeye:resize` through `src/app/embed/layout.tsx`.
Dashboard frames may not navigate the top window, so the layout turns a plain
click on an `<a target="_top">` into `{ type: "youeye:open", url }` and the
dashboard opens `url` when it is on the app's own origin: link a widget or card
to the app with `target="_top"`.

## Development

```bash
pnpm install
pnpm dev
```

The app uses Next.js 16, TypeScript, Tailwind CSS, Open-Meteo data, and YouEye's native app surface contract.

## Build and release checks

```bash
pnpm test
pnpm build
```

The source-owned `.youeye/build/app` entrypoint produces an unsigned
`standalone.tar` and the release copy of `youeye-app.yaml`; releases are checked
by SHA-256 digest. It requires the build environment described in
`.youeye/build/manifest.json` and `YOUEYE_VERSION` (the build name `X.Y.Z-dev.N`
on the line in `VERSION`, checked and not written anywhere). Release tags are
`v<version>` on every channel.
See [PUBLIC_RELEASE_POLICY.md](PUBLIC_RELEASE_POLICY.md) for publication rules.

## License

YouEye source code is licensed under the [Business Source License 1.1](LICENSE). Each version converts to AGPL-3.0 after four years.

The "YouEye" name and logo are trademarks. See [TRADEMARK.md](TRADEMARK.md) for usage guidelines.

## Acting user and household admission

Private routes derive the acting identity from `getSession(appId)`, which checks
the native cookie and current identity session through the configured client.
Never use a browser-supplied `X-YouEye-User`, `userId` or `user_id` to select
private rows or nominate the user of a platform service call. Household admission
and per-user service consent are separate checks; administrative status does not
grant access to every app.

Widget, card and inter-app routes require a native session. Inter-app factories
receive an explicit app ID and pass `{ userId }` as the second handler argument;
user fields are removed from request data. A server-to-server caller without a
validated native session is denied (the one exception is a ticket YouEye issued
for `current-conditions`, below). Header/body identity nomination is not a
supported delegation protocol. Existing explicitly public shares and public
content remain distinct from private routes, and external public exposure must
be chosen by the appliance administrator.

## Inter-app requests

`POST /api/inter-app/provide` answers other apps on the box, through YouEye:

| `request_type` | Answer |
|---|---|
| `weather-summary` | `{ result: { temperature, condition, icon, wind, humidity } }` for `data.lat` and `data.lon` |
| `search` | `{ results: [{ id, title, subtitle, url }] }`: the person's saved places matching `data.query` |
| `current-conditions` | `{ result: { place, weather_code, is_day, sunrise, sunset, temperature, temperature_unit, timezone } }` for the person's default saved place (else their first saved place), or `{ result: null }` when they have none; cached 15 minutes |

`current-conditions` is what YouEye's Weather wallpaper shows: `weather_code` is the WMO code Open-Meteo
gives, `sunrise` and `sunset` are today's at the place in its local time (`2026-12-13T05:40`). A failed
weather request answers 502 and the wallpaper keeps its last answer.

YouEye's own home has no Weather session when it asks, so it sends a one-use ticket in
`X-YouEye-Inter-App-Ticket` instead. Weather redeems it at YouEye
(`POST $YOUEYE_GATEWAY/inter-app-ticket`, with Weather's own app credential) and learns whose request it
is; YouEye refuses a ticket issued for another app, used once already, or older than a minute. A ticket is
accepted only for `current-conditions`; every other request still needs the person's session.

## Sign-in, sign-out and cross-site writes

`/api/auth/sso` and `/api/auth/callback` sign the person in with YouEye ID. The
callback keeps the token response's ID token in an httpOnly cookie
`weather-id-token` that only `/api/auth/logout` receives. `POST
/api/auth/logout` clears the app's cookies and answers `{ ok, redirect }`; the
page follows `redirect`, YouEye ID's end-session endpoint for the app's own
client (`/application/o/<IDENTITY_CLIENT_ID>/end-session/`) with
`post_logout_redirect_uri=https://<domain>/` (the dashboard, trailing slash
included) and the kept ID token as `id_token_hint` when it names the session
being ended and that session is still live, so YouEye ID signs out without
asking. When the YouEye ID session has already ended (a sign-out elsewhere, or
expiry), `redirect` is the dashboard itself: an older YouEye ID refuses a hint
for a session it no longer has. Ending the YouEye ID session signs the person
out of every app: each app checks the session on every request. There is no
shared logout cookie.

The proxy refuses, before anything else (public routes included), a `POST`,
`PUT`, `PATCH` or `DELETE` that does not come from the app's own origin: `403
{"error":"Cross-site request refused"}`. Every app on a box is same-site with
every other, so SameSite cookies alone would let another app's page write here
with the person's cookie. `Origin` must equal the proxy's scheme
(`X-Forwarded-Proto`) and the `Host`; without `Origin`, `Sec-Fetch-Site` must be
`same-origin` or `none`, and a request with neither header (a server call such
as an inter-app request) passes (`src/lib/security/same-origin.ts`).

## App service credentials

Platform calls run on the server with the protected `YOUEYE_APP_ID`,
`YOUEYE_APP_TOKEN` and `YOUEYE_GATEWAY` values injected by the installer.
The app ID is the exact installed ID; helpers do not invent prefix aliases.
A missing credential fails with an integration-not-ready error. Use Market's
administrator credential reconciliation action to repair delivery.

Pass the acting user from a validated server session. Caller-supplied headers
cannot replace machine identity, select another user, or attach a browser/bridge
credential. Keep platform helpers in server code and keep runtime credentials
out of source, browser bundles and logs. Public health/manifests do not need a
service credential. Rotation and restore reinject a credential and prove it
before marking integration ready.

## Database setup

The first request after a start creates or completes the schema
(`ensureSchema` in `src/lib/db/migrate.ts`). Requests that arrive together
share that one setup, and a lock in the app's database keeps a second process
out of it. After a failure the next request runs it again. New statements go
into `createSchema`; each commits by itself and must be repeatable (`IF NOT
EXISTS`). `pnpm test` checks this on a throwaway PostgreSQL when its server
programs are installed.

## Web build baseline

Use Node 26.15.1 and pnpm 12.30.1 with the committed frozen lockfile.
Next.js 16.5.3 builds explicitly use webpack for Serwist 9.6.0; run `pnpm lint`
and `pnpm typecheck` separately. Static-only offline caching excludes private
API, HTML and RSC responses.

The standalone payload carries the exact Node runtime and upstream licence
in `.youeye-runtime`. The existing `server.js` entrypoint forwards to this runtime,
so native update/recovery switches application and runtime together.

The remaining `braces` advisory is confined to build-time lint glob patterns;
there is no upstream fix. Do not introduce untrusted glob patterns.

### Platform locale

The authenticated platform header supplies the resolved personal or instance
locale. The app uses it for the document language and, where present, its
next-intl provider and message request. Missing or unsupported values fall back
to English. Locale propagation does not supply new translated strings. Keep
header responses out of browser caches and test user changes independently.
