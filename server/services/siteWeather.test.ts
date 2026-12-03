import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  coordinatesIn,
  describeObservation,
  setWeatherClock,
  setWeatherFetch,
  siteWeather,
} from "./siteWeather";

// Every fixture reading is from 2026-12-02 about 23:45 UTC; the clock stands an hour later.
beforeEach(() => setWeatherClock(() => Date.parse("2026-12-03T00:45:00Z")));
afterEach(() => {
  setWeatherFetch(null);
  setWeatherClock(null);
});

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
          properties: {
            timestamp: "2026-12-03T00:10:00+00:00",
            textDescription: "Cloudy",
            temperature: { value: 10 },
          },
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

  it("uses map coordinates in the address for a site with no street number", async () => {
    const calls = service({
      census: () => json({ result: { addressMatches: [] } }),
    });
    const result = await siteWeather(
      "W. Mesquite Ridge Rd, Glendale, AZ (33.6123, -112.2345)"
    );
    expect(result).toMatchObject({ station: "KPHX" });
    // No geocoder call: the position was in the address.
    expect(calls.some(u => u.includes("census"))).toBe(false);
    expect(calls.some(u => u.includes("/points/33.6123,-112.2345"))).toBe(true);
  });

  it("reads coordinates the ways people paste them, and nothing else", () => {
    expect(coordinatesIn("33.6123, -112.2345")).toEqual({
      lat: 33.6123,
      lon: -112.2345,
    });
    expect(coordinatesIn("33.6123 N 112.2345 W")).toEqual({
      lat: 33.6123,
      lon: -112.2345,
    });
    expect(coordinatesIn("33.6123° N, 112.2345° W")).toEqual({
      lat: 33.6123,
      lon: -112.2345,
    });
    expect(
      coordinatesIn("https://www.google.com/maps/@33.61234,-112.23456,17z")
    ).toEqual({ lat: 33.6123, lon: -112.2346 });
    // Unsigned US longitude is west.
    expect(coordinatesIn("33.6123, 112.2345")).toEqual({
      lat: 33.6123,
      lon: -112.2345,
    });
    // Street, suite and ZIP numbers are not positions.
    expect(
      coordinatesIn("475 N 5th St, Suite 12.5, Phoenix AZ 85004")
    ).toBeNull();
    expect(coordinatesIn("1.5 miles past 12.25 mile marker")).toBeNull();
    // Outside the area the weather service covers.
    expect(coordinatesIn("51.5074, -0.1278")).toBeNull();
  });

  it("skips a station whose latest reading is hours old", async () => {
    service({
      "/stations/KPHX/observations/latest": () =>
        json({
          properties: {
            timestamp: "2026-12-02T18:00:00+00:00",
            textDescription: "Sunny",
            temperature: { value: 30 },
          },
        }),
      "/stations/KLUF/observations/latest": () =>
        json({
          properties: {
            timestamp: "2026-12-03T00:30:00+00:00",
            textDescription: "Clear",
            temperature: { value: 20 },
          },
        }),
    });
    expect(await siteWeather("1 Main St, Glendale AZ")).toMatchObject({
      station: "KLUF",
      weather: "Clear",
    });
  });

  it("reads Guam and the Northern Marianas only with an E", () => {
    expect(coordinatesIn("13.4443 N 144.7937 E")).toEqual({
      lat: 13.4443,
      lon: 144.7937,
    });
    // Without the E it would be read as west, in open ocean: refused rather than guessed.
    expect(coordinatesIn("13.4443, 144.7937")).toBeNull();
  });

  it("stays fast on a padded address", () => {
    const padded = "33.6123" + " ".repeat(2000) + "x" + "\t".repeat(2000);
    const started = performance.now();
    expect(coordinatesIn(padded)).toBeNull();
    expect(coordinatesIn("33.6123" + " ".repeat(1500) + ", -112.2345")).toEqual(
      {
        lat: 33.6123,
        lon: -112.2345,
      }
    );
    expect(performance.now() - started).toBeLessThan(50);
  });
});
