import { afterEach, describe, expect, it } from "vitest";
import {
  describeObservation,
  setWeatherFetch,
  siteWeather,
} from "./siteWeather";

afterEach(() => setWeatherFetch(null));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function service(overrides: Record<string, () => Response> = {}) {
  const calls: string[] = [];
  setWeatherFetch((async (input: string) => {
    const url = String(input);
    calls.push(url);
    for (const [part, answer] of Object.entries(overrides))
      if (url.includes(part)) return answer();
    if (url.includes("geocoding.geo.census.gov"))
      return json({
        result: {
          addressMatches: [{ coordinates: { x: -112.06741, y: 33.45316 } }],
        },
      });
    if (url.includes("/points/"))
      return json({
        properties: {
          observationStations:
            "https://api.weather.gov/gridpoints/PSR/159,58/stations",
        },
      });
    if (url.endsWith("/stations"))
      return json({
        features: [
          { properties: { stationIdentifier: "KPHX" } },
          { properties: { stationIdentifier: "KLUF" } },
        ],
      });
    if (url.includes("/stations/KPHX/observations/latest"))
      return json({
        properties: {
          timestamp: "2026-12-02T23:45:00+00:00",
          textDescription: "Clear",
          temperature: { value: 29.4 },
          windSpeed: { value: 19.3 },
          windGust: { value: 33.8 },
        },
      });
    return json({}, 404);
  }) as unknown as typeof fetch);
  return calls;
}

describe("site weather for the daily report", () => {
  it("turns an observation into field wording in US units", () => {
    expect(
      describeObservation({
        textDescription: "Clear",
        temperature: { value: 29.4 },
        windSpeed: { value: 19.3 },
        windGust: { value: 33.8 },
      })
    ).toEqual({
      weather: "Clear, wind 12 mph, gusts 21 mph",
      temperature: "85°F",
    });
    expect(
      describeObservation({
        textDescription: "Fog",
        windSpeed: { value: 0 },
        windGust: { value: null },
      })
    ).toEqual({ weather: "Fog, calm", temperature: "" });
  });

  it("looks the address up once, then reads the nearest station", async () => {
    const calls = service();
    const first = await siteWeather("475 N 5th St, Phoenix AZ");
    expect(first).toMatchObject({
      weather: "Clear, wind 12 mph, gusts 21 mph",
      temperature: "85°F",
      station: "KPHX",
    });
    await siteWeather("475 n 5th st,  phoenix az");
    expect(calls.filter(u => u.includes("census")).length).toBe(1);
    expect(
      calls.every(u =>
        /^https:\/\/(geocoding\.geo\.census\.gov|api\.weather\.gov)\//.test(u)
      )
    ).toBe(true);
  });

  it("falls back to the next station when the nearest has no reading", async () => {
    service({
      "/stations/KPHX/observations/latest": () => json({}, 404),
      "/stations/KLUF/observations/latest": () =>
        json({
          properties: { textDescription: "Cloudy", temperature: { value: 10 } },
        }),
    });
    expect(await siteWeather("1 Main St, Glendale AZ")).toMatchObject({
      station: "KLUF",
      temperature: "50°F",
    });
  });

  it("says what to fix when there is no address or it cannot be found", async () => {
    service({ census: () => json({ result: { addressMatches: [] } }) });
    await expect(siteWeather("")).rejects.toThrow("Add the site address");
    await expect(siteWeather("somewhere near the yard")).rejects.toThrow(
      "Could not find the site address"
    );
  });

  it("never follows a station address on another host", async () => {
    const calls = service({
      "/points/": () =>
        json({
          properties: { observationStations: "https://evil.example/stations" },
        }),
    });
    await expect(siteWeather("9 Other St, Mesa AZ")).rejects.toThrow(
      "No weather station"
    );
    expect(calls.some(u => u.includes("evil.example"))).toBe(false);
  });
});
