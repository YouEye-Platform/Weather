/**
 * The `current-conditions` inter-app answer: the weather at the person's default saved place (else the first), for
 * YouEye's Weather wallpaper. Kept free of app imports so the tests load it directly; the route passes
 * in its database query and weather fetch.
 */

export const CURRENT_CONDITIONS_TTL_MS = 15 * 60 * 1000;

export interface CurrentConditions {
  /** The saved place's name, as the person saved it. */
  place: string;
  /** WMO weather interpretation code (Open-Meteo `weather_code`). */
  weather_code: number;
  is_day: boolean;
  /** Today's sunrise and sunset at the place, local time ("2026-12-13T05:42"), or null. */
  sunrise: string | null;
  sunset: string | null;
  temperature: number;
  temperature_unit: "celsius" | "fahrenheit";
  timezone: string;
}

interface PlaceRow {
  name: string;
  latitude: number;
  longitude: number;
  timezone: string;
  temperature_unit: string | null;
}

interface WeatherAnswer {
  current: { temperature: number; weather_code: number; is_day: boolean };
  daily: { sunrise: readonly string[]; sunset: readonly string[] };
  timezone: string;
}

export interface CurrentConditionsDeps {
  query: (sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>;
  fetchWeather: (lat: number, lon: number, timezone: string, unit: "celsius" | "fahrenheit", dataUserId: string) => Promise<WeatherAnswer | null>;
  now?: () => number;
}

const cache = new Map<string, { at: number; value: CurrentConditions }>();

/**
 * The weather now at the person's default saved place, else at their first saved place (Weather's own list
 * order, so someone who saved one place and never starred it still gets its weather); null with no saved place.
 * Throws when the weather service cannot answer (the route answers 502, the wallpaper keeps its last answer).
 */
export async function currentConditionsFor(
  dataUserId: string,
  deps: CurrentConditionsDeps,
): Promise<CurrentConditions | null> {
  const now = deps.now?.() ?? Date.now();
  const { rows } = await deps.query(
    `SELECT l.name, l.latitude, l.longitude, l.timezone, p.temperature_unit
       FROM saved_locations l
       LEFT JOIN user_preferences p ON p.user_id = l.user_id
      WHERE l.user_id = $1
      ORDER BY (l.id = p.default_location_id) IS TRUE DESC, l.sort_order ASC, l.created_at ASC, l.id ASC
      LIMIT 1`,
    [dataUserId],
  );
  const place = rows[0] as PlaceRow | undefined;
  if (!place) return null;
  const unit = place.temperature_unit === "fahrenheit" ? "fahrenheit" : "celsius";
  const key = JSON.stringify([dataUserId, place.latitude, place.longitude, place.timezone, unit, place.name]);
  const hit = cache.get(key);
  if (hit && now - hit.at < CURRENT_CONDITIONS_TTL_MS) return hit.value;

  const weather = await deps.fetchWeather(place.latitude, place.longitude, place.timezone, unit, dataUserId);
  if (!weather) throw new Error("Weather data unavailable");
  const value: CurrentConditions = {
    place: place.name,
    weather_code: weather.current.weather_code,
    is_day: weather.current.is_day,
    sunrise: weather.daily.sunrise?.[0] ?? null,
    sunset: weather.daily.sunset?.[0] ?? null,
    temperature: weather.current.temperature,
    temperature_unit: unit,
    timezone: weather.timezone,
  };
  for (const [k, entry] of cache) if (now - entry.at >= CURRENT_CONDITIONS_TTL_MS) cache.delete(k);
  cache.set(key, { at: now, value });
  return value;
}

/** Where the app redeems a ticket the box sent with a request: the app gateway's inter-app-ticket route. */
export function ticketRedeemUrl(env: Record<string, string | undefined>): string | null {
  const gateway = env.YOUEYE_GATEWAY?.replace(/\/$/, "");
  if (gateway) return `${gateway}/inter-app-ticket`;
  const api = env.YOUEYE_API_URL?.replace(/\/$/, "");
  if (api) return `${api.replace(/\/api\/v\d+$/, "")}/api/apps/v1/inter-app-ticket`;
  return null;
}

/**
 * Whose request a box-issued ticket carries (the box checks it was issued for this app, once, within a
 * minute). `headers` are the app's own service headers. Null when the box refuses it.
 */
export async function redeemTicket(
  ticket: string,
  url: string,
  headers: Headers,
  fetchImpl: typeof fetch = fetch,
): Promise<{ userId: string; requestType: string } | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) return null;
  headers.set("Content-Type", "application/json");
  const response = await fetchImpl(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ ticket }),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  if (!response?.ok) return null;
  const body = (await response.json().catch(() => null)) as { user_id?: unknown; request_type?: unknown } | null;
  if (typeof body?.user_id !== "string" || !body.user_id || typeof body.request_type !== "string") return null;
  return { userId: body.user_id, requestType: body.request_type };
}
