import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  CURRENT_CONDITIONS_TTL_MS,
  currentConditionsFor,
  redeemTicket,
  ticketRedeemUrl,
} from "../src/lib/weather/current-conditions.ts";

const place = { name: "Home", latitude: -33.9, longitude: 151.2, timezone: "Australia/Sydney", temperature_unit: "celsius" };
const answer = {
  current: { temperature: 18.4, weather_code: 61, is_day: true },
  daily: { sunrise: ["2026-12-13T05:40", "2026-12-14T05:40"], sunset: ["2026-12-13T20:01", "2026-12-14T20:02"] },
  timezone: "Australia/Sydney",
};

function deps({ rows = [place], weather = answer, clock } = {}) {
  const calls = { query: [], fetch: [] };
  return {
    calls,
    query: async (sql, params) => { calls.query.push([sql, params]); return { rows }; },
    fetchWeather: async (...args) => { calls.fetch.push(args); return typeof weather === "function" ? weather() : weather; },
    now: clock,
  };
}

test("current-conditions answers the default saved place's name, code, day, sun times and temperature", async () => {
  const d = deps();
  const result = await currentConditionsFor("person-1001", d);
  assert.deepEqual(result, {
    place: "Home",
    weather_code: 61,
    is_day: true,
    sunrise: "2026-12-13T05:40",
    sunset: "2026-12-13T20:01",
    temperature: 18.4,
    temperature_unit: "celsius",
    timezone: "Australia/Sydney",
  });
  assert.deepEqual(d.calls.query[0][1], ["person-1001"]);
  const sql = d.calls.query[0][0];
  assert.match(sql, /FROM saved_locations l/);
  assert.match(sql, /WHERE l\.user_id = \$1/, "only the person's own saved places");
  assert.match(sql, /ORDER BY \(l\.id = p\.default_location_id\) IS TRUE DESC, l\.sort_order ASC, l\.created_at ASC, l\.id ASC/,
    "the default place first, else the first in Weather's own list order");
  assert.match(sql, /LEFT JOIN user_preferences p ON p\.user_id = l\.user_id/, "a person without saved preferences still gets their place");
  assert.deepEqual(d.calls.fetch[0], [-33.9, 151.2, "Australia/Sydney", "celsius", "person-1001"]);
});

test("current-conditions is empty without a saved place, and fails when the weather service does not answer", async () => {
  assert.equal(await currentConditionsFor("person-1002", deps({ rows: [] })), null);
  // no preferences row: the unit is Celsius
  const bare = await currentConditionsFor("person-1006", deps({ rows: [{ ...place, temperature_unit: null }] }));
  assert.equal(bare.temperature_unit, "celsius");
  await assert.rejects(currentConditionsFor("person-1003", deps({ weather: null })), /unavailable/);
});

test("current-conditions is cached 15 minutes per person and place", async () => {
  let now = 1_000_000;
  const d = deps({ clock: () => now });
  await currentConditionsFor("person-1004", d);
  now += CURRENT_CONDITIONS_TTL_MS - 1000;
  await currentConditionsFor("person-1004", d);
  assert.equal(d.calls.fetch.length, 1);
  await currentConditionsFor("person-1005", d);
  assert.equal(d.calls.fetch.length, 2, "another person is not served from the first one's cache");
  now += 2000;
  await currentConditionsFor("person-1004", d);
  assert.equal(d.calls.fetch.length, 3);
  assert.equal(CURRENT_CONDITIONS_TTL_MS, 15 * 60 * 1000);
});

test("a ticket is redeemed at the app gateway with the app's own headers", async () => {
  assert.equal(ticketRedeemUrl({ YOUEYE_GATEWAY: "http://ui.internal:3000/api/apps/v1" }), "http://ui.internal:3000/api/apps/v1/inter-app-ticket");
  assert.equal(ticketRedeemUrl({ YOUEYE_API_URL: "http://ui.internal:3000/api/v1" }), "http://ui.internal:3000/api/apps/v1/inter-app-ticket");
  assert.equal(ticketRedeemUrl({}), null);

  const ticket = "a".repeat(43);
  const seen = [];
  const ok = await redeemTicket(ticket, "http://ui.internal/t", new Headers({ Authorization: "Bearer fixture" }), async (url, init) => {
    seen.push([url, init]);
    return Response.json({ user_id: "subject-1006", request_type: "current-conditions" });
  });
  assert.deepEqual(ok, { userId: "subject-1006", requestType: "current-conditions" });
  assert.equal(seen[0][1].headers.get("authorization"), "Bearer fixture");
  assert.deepEqual(JSON.parse(seen[0][1].body), { ticket });

  const refused = async () => Response.json({ error: "invalid_ticket" }, { status: 403 });
  assert.equal(await redeemTicket(ticket, "http://ui.internal/t", new Headers(), refused), null);
  assert.equal(await redeemTicket("short", "http://ui.internal/t", new Headers(), async () => { throw new Error("not called"); }), null);
  assert.equal(await redeemTicket(ticket, "http://ui.internal/t", new Headers(), async () => { throw new TypeError("down"); }), null);
});

test("the provide route takes a ticket only for current-conditions, and checks its request type", () => {
  const source = readFileSync(new URL("../src/app/api/inter-app/provide/route.ts", import.meta.url), "utf8");
  assert.match(source, /TICKET_REQUESTS = new Set\(\["current-conditions"\]\)/);
  assert.match(source, /grant\.requestType !== requestType/);
  assert.match(source, /getSession\("ye-weather"\)/, "a signed-in person still works as before");
  assert.match(source, /resolveWeatherDataUserId\(session\.userId\)/);
});
