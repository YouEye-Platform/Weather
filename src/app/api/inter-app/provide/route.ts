import {getLocale, getTranslations} from "next-intl/server";
import { getSession } from "@/lib/auth";
import { NextRequest, NextResponse } from "next/server";
import { fetchWeather } from "@/lib/weather/client";
import { getWeatherCondition } from "@/lib/weather/codes";
import { formatTemperature, formatWindSpeed, windDirectionToCompass } from "@/lib/weather/units";
import { query } from "@/lib/db/client";
import { ensureSchema } from "@/lib/db/migrate";
import { appServiceHeaders } from "@/lib/api/service-headers";
import { resolveWeatherDataUserId } from "@/lib/weather/user-id";
import { CURRENT_CONDITIONS_TTL_MS, currentConditionsFor, redeemTicket, ticketRedeemUrl } from "@/lib/weather/current-conditions";

type LocationRow = Record<string, unknown> & {
  id: string;
  user_id: string;
  name: string;
  admin1: string | null;
  country: string | null;
  latitude: number;
  longitude: number;
};

/** Requests YouEye itself may send with a one-use ticket instead of the person's session. */
const TICKET_REQUESTS = new Set(["current-conditions"]);

/**
 * The person a request is for: the signed-in session, or, for a request YouEye's own home sends (the
 * Weather wallpaper), the person named by the one-use ticket it carries, which only the box can confirm.
 */
async function requestUser(request: NextRequest, requestType: string | undefined): Promise<{ userId: string } | { refused: Response }> {
  const session = await getSession("ye-weather");
  if (session?.userId) return { userId: session.userId };
  const ticket = request.headers.get("x-youeye-inter-app-ticket");
  if (!ticket) return { refused: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!requestType || !TICKET_REQUESTS.has(requestType)) {
    return { refused: NextResponse.json({ error: `Unknown request_type: ${requestType}` }, { status: 400 }) };
  }
  const url = ticketRedeemUrl(process.env);
  let headers: Headers;
  try {
    headers = appServiceHeaders();
  } catch {
    return { refused: NextResponse.json({ error: "ticket_refused" }, { status: 403 }) };
  }
  const grant = url ? await redeemTicket(ticket, url, headers) : null;
  if (!grant || grant.requestType !== requestType) return { refused: NextResponse.json({ error: "ticket_refused" }, { status: 403 }) };
  return { userId: grant.userId };
}

export async function POST(request: NextRequest) {
  let body: { request_type?: string; data?: Record<string, unknown> };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const user = await requestUser(request, body?.request_type);
  if ("refused" in user) return user.refused;
  const session = { userId: user.userId };

  const locale = await getLocale();
  const conditionText = await getTranslations("weather.conditions");
  const { request_type, data } = body;

  if (request_type === "weather-summary") {
    const lat = typeof data?.lat === "number" ? data.lat : null;
    const lon = typeof data?.lon === "number" ? data.lon : null;
    if (lat === null || lon === null) {
      return NextResponse.json({ error: "lat and lon required for weather-summary" }, { status: 400 });
    }

    const weather = await fetchWeather(lat, lon, "UTC");
    if (!weather) {
      return NextResponse.json({ error: "Weather data unavailable" }, { status: 502 });
    }

    const condition = getWeatherCondition(weather.current.weather_code, weather.current.is_day, conditionText);
    return NextResponse.json({
      result: {
        temperature: formatTemperature(weather.current.temperature, "celsius"),
        condition: condition.description,
        icon: condition.icon,
        wind: `${formatWindSpeed(weather.current.wind_speed, "kmh", locale)} ${windDirectionToCompass(weather.current.wind_direction, locale)}`,
        humidity: weather.current.humidity,
      },
    });
  }

  if (request_type === "current-conditions") {
    await ensureSchema();
    const dataUserId = await resolveWeatherDataUserId(session.userId);
    try {
      const result = await currentConditionsFor(dataUserId, {
        query: (sql, params) => query(sql, params),
        fetchWeather: (lat, lon, timezone, unit, userId) => fetchWeather(lat, lon, timezone, unit, "kmh", "mm", userId, CURRENT_CONDITIONS_TTL_MS),
      });
      return NextResponse.json({ result });
    } catch {
      return NextResponse.json({ error: "Weather data unavailable" }, { status: 502 });
    }
  }

  if (request_type === "search") {
    const q = typeof data?.query === "string" ? data.query : "";
    const userId = session.userId;
    if (!userId) {
      return NextResponse.json({ results: [] });
    }

    const result = await query<LocationRow>(
      `SELECT * FROM saved_locations
       WHERE user_id = $1 AND LOWER(name) LIKE LOWER($2)
       ORDER BY sort_order, created_at LIMIT 10`,
      [userId, `%${q}%`]
    );

    return NextResponse.json({
      results: result.rows.map((loc) => ({
        id: loc.id,
        title: loc.name,
        subtitle: [loc.admin1, loc.country].filter(Boolean).join(", "),
        url: process.env.WEATHER_EXTERNAL_URL ? `${process.env.WEATHER_EXTERNAL_URL}/?location=${loc.id}` : null,
      })),
    });
  }

  return NextResponse.json({ error: `Unknown request_type: ${request_type}` }, { status: 400 });
}
