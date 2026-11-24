import { describe, expect, it } from "vitest";
import {
  DEFAULT_PREFS,
  inferNotificationKind,
  inQuietHours,
  mergeOverrides,
  prefsPatchSchema,
  resetOverrides,
  resolvePrefs,
  sanitizeOverrides,
  wantsNotification,
} from "@shared/prefs";
describe("settings integration contracts", () => {
  it("validates IANA timezone names and safely ignores stale invalid stored zones", () => {
    for (const timeZone of [
      "",
      "UTC",
      "America/Phoenix",
      "Asia/Kolkata",
      "Etc/GMT+5",
    ])
      expect(
        prefsPatchSchema.safeParse({ formats: { timeZone } }).success
      ).toBe(true);
    expect(
      prefsPatchSchema.safeParse({ formats: { timeZone: "not/a_zone" } })
        .success
    ).toBe(false);
    expect(
      resolvePrefs({}, { formats: { timeZone: "not/a_zone" } }).formats.timeZone
    ).toBe("");
  });
  it("inherits changing company values until explicitly overridden or reset", () => {
    const company = {
      appearance: { theme: "dark", textSize: "l" },
      notifications: { events: { mention: false } },
    } as const;
    const personal = mergeOverrides(
      {},
      {
        appearance: { textSize: "xl" },
        notifications: { events: { assignment: false } },
      }
    );
    const result = resolvePrefs(company, personal);
    expect(result.appearance.theme).toBe("dark");
    expect(result.appearance.textSize).toBe("xl");
    expect(wantsNotification(result, "mention")).toBe(false);
    expect(wantsNotification(result, "assignment")).toBe(false);
    expect(
      resolvePrefs(company, resetOverrides(personal, "appearance")).appearance
        .textSize
    ).toBe("l");
    expect(
      resolvePrefs(company, resetOverrides(personal)).notifications.events
    ).toEqual({ mention: false });
  });
  it("keeps pinned jobs capped at twelve and phone shortcuts at four", () => {
    expect(
      prefsPatchSchema.safeParse({
        home: { pinnedJobIds: Array.from({ length: 13 }, (_, i) => i + 1) },
      }).success
    ).toBe(false);
    expect(
      prefsPatchSchema.safeParse({
        home: {
          phoneShortcuts: ["/", "/jobs", "/timesheet", "/settings", "/admin"],
        },
      }).success
    ).toBe(false);
    expect(
      sanitizeOverrides({
        home: { startPage: "https://example.test", navOrder: ["/settings"] },
        appearance: { modelQuality: "low" },
      })
    ).toEqual({
      home: { navOrder: ["/settings"] },
      appearance: { modelQuality: "low" },
    });
  });
  it("classifies legacy updates and workflow follower notifications", () => {
    expect(inferNotificationKind("PM mentioned you", "/jobs/1")).toBe(
      "mention"
    );
    expect(inferNotificationKind("Assigned: Steel", "/jobs/1")).toBe(
      "assignment"
    );
    expect(inferNotificationKind("Timesheet submitted", "/approvals")).toBe(
      "approval"
    );
    expect(
      inferNotificationKind("RFI-001 is delayed", "/jobs/1/logs/rfi/2")
    ).toBe("rfi_due");
    expect(inferNotificationKind("Load is late", "/jobs/1/deliveries")).toBe(
      "delivery_late"
    );
    expect(inferNotificationKind("Notice window", "/jobs/1/logs/dn/2")).toBe(
      "delay_notice"
    );
    expect(
      inferNotificationKind("Drawing awaiting review", "/jobs/1/drawings")
    ).toBe("drawing_review");
    expect(
      inferNotificationKind("CO-001 → Approved", "/jobs/1/logs/co/2")
    ).toBe("co_status");
    expect(inferNotificationKind("Status updated")).toBe("other");
  });
  it("quiet hours have exclusive end, handle equal boundaries, and do not affect collection", () => {
    const p = resolvePrefs(
      {},
      {
        notifications: {
          quietHours: { enabled: true, start: "09:00", end: "17:00" },
        },
      }
    );
    expect(inQuietHours(p, "08:59")).toBe(false);
    expect(inQuietHours(p, "09:00")).toBe(true);
    expect(inQuietHours(p, "17:00")).toBe(false);
    expect(wantsNotification(p, "other")).toBe(true);
    expect(
      inQuietHours(
        resolvePrefs(
          {},
          {
            notifications: {
              quietHours: { enabled: true, start: "00:00", end: "00:00" },
            },
          }
        ),
        "12:00"
      )
    ).toBe(false);
    expect(DEFAULT_PREFS.notifications.digest.enabled).toBe(false);
  });
});
