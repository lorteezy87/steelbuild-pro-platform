/**
 * Current weather at a job site, for the daily report. United States only, from two public government
 * services that need no key: the Census geocoder turns the site address into a position, and the National
 * Weather Service gives the latest observation from the nearest station.
 *
 * Only those two hosts are ever called. The address is the only job detail sent, and only to the geocoder.
 */
export type SiteWeather = {
  weather: string;
  temperature: string;
  station: string;
  observedAt: string;
};

type Fetch = typeof fetch;
let weatherFetch: Fetch = (...args) => fetch(...args);
/** Test hook: replace fetch for weather calls; pass null to restore it. */
export function setWeatherFetch(replacement: Fetch | null) {
  weatherFetch = replacement ?? ((...args) => fetch(...args));
  places.clear();
}

const GEOCODER = "https://geocoding.geo.census.gov";
const NWS = "https://api.weather.gov";
const AGENT = "SteelBuildPro/1.0 (steelbuild-pro.com)";

export class SiteWeatherError extends Error {}

async function getJson(url: string): Promise<unknown> {
  const response = await weatherFetch(url, {
    headers: {
      "User-Agent": AGENT,
      Accept: "application/geo+json, application/json",
    },
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok)
    throw new SiteWeatherError(
      "The weather service did not answer. Try again in a minute."
    );
  return response.json();
}

type Place = { lat: number; lon: number; stations: string };
/** Address to station list, kept in memory: a site does not move, and both lookups are slow. */
const places = new Map<string, Place>();
const MAX_PLACES = 500;

async function place(address: string): Promise<Place> {
  const key = address.trim().toLowerCase().replace(/\s+/g, " ");
  const known = places.get(key);
  if (known) return known;
  const found = (await getJson(
    `${GEOCODER}/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=${encodeURIComponent(key.slice(0, 300))}`
  )) as {
    result?: {
      addressMatches?: { coordinates?: { x?: number; y?: number } }[];
    };
  };
  const at = found.result?.addressMatches?.[0]?.coordinates;
  if (typeof at?.x !== "number" || typeof at?.y !== "number")
    throw new SiteWeatherError(
      "Could not find the site address. Check the street, city and state on the job."
    );
  const lat = Number(at.y.toFixed(4)),
    lon = Number(at.x.toFixed(4));
  const point = (await getJson(`${NWS}/points/${lat},${lon}`)) as {
    properties?: { observationStations?: string };
  };
  const stations = point.properties?.observationStations ?? "";
  // The service hands back the next address to call; follow it only on its own host.
  if (!stations.startsWith(`${NWS}/`))
    throw new SiteWeatherError("No weather station covers this site.");
  const result = { lat, lon, stations };
  if (places.size >= MAX_PLACES) places.delete(places.keys().next().value!);
  places.set(key, result);
  return result;
}

const mph = (kmh: unknown) =>
  typeof kmh === "number" && Number.isFinite(kmh)
    ? Math.round(kmh * 0.621371)
    : null;

/** "Clear, wind 12 mph, gusts 20 mph" and "85°F" from one observation. */
export function describeObservation(o: {
  textDescription?: string | null;
  temperature?: { value?: number | null };
  windSpeed?: { value?: number | null };
  windGust?: { value?: number | null };
}) {
  const wind = mph(o.windSpeed?.value),
    gust = mph(o.windGust?.value);
  const parts = [
    o.textDescription?.trim() || null,
    wind === null ? null : wind === 0 ? "calm" : `wind ${wind} mph`,
    gust && gust > (wind ?? 0) ? `gusts ${gust} mph` : null,
  ].filter(Boolean);
  const c = o.temperature?.value;
  return {
    weather: parts.join(", ").slice(0, 128),
    temperature:
      typeof c === "number" && Number.isFinite(c)
        ? `${Math.round((c * 9) / 5 + 32)}°F`
        : "",
  };
}

export async function siteWeather(
  address: string | null | undefined
): Promise<SiteWeather> {
  if (!address?.trim())
    throw new SiteWeatherError(
      "Add the site address on the job to fill in the weather."
    );
  const at = await place(address);
  const list = (await getJson(at.stations)) as {
    features?: { properties?: { stationIdentifier?: string } }[];
  };
  // The nearest station sometimes has no fresh reading; the next ones are close enough for a daily report.
  for (const feature of (list.features ?? []).slice(0, 3)) {
    const id = feature.properties?.stationIdentifier;
    if (!id || !/^[A-Z0-9]{3,8}$/.test(id)) continue;
    try {
      const latest = (await getJson(
        `${NWS}/stations/${id}/observations/latest`
      )) as {
        properties?: Parameters<typeof describeObservation>[0] & {
          timestamp?: string;
        };
      };
      const text = describeObservation(latest.properties ?? {});
      if (!text.weather && !text.temperature) continue;
      return {
        ...text,
        station: id,
        observedAt: latest.properties?.timestamp ?? "",
      };
    } catch (error) {
      if (!(error instanceof SiteWeatherError)) throw error;
    }
  }
  throw new SiteWeatherError("No current weather reading near this site.");
}
