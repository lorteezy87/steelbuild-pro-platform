import type { Express, Request, Response } from "express";
import { NOTIFY_EVENTS } from "@shared/prefs";
import { escapeHtml } from "./services/mail";
import {
  readUnsubscribeToken,
  type EmailTopic,
} from "./services/notificationEmail";
import { writeOverrides } from "./services/prefsWrite";
import { mergeOverrides } from "@shared/prefs";

const page = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:48px auto;padding:0 16px;color:#1d2125;line-height:1.5">
<h1 style="font-size:20px">${escapeHtml(title)}</h1>${body}</body></html>`;

const topicName = (topic: EmailTopic) =>
  topic === "digest"
    ? "daily digest"
    : (
        NOTIFY_EVENTS.find(e => e.key === topic)?.label ?? "these"
      ).toLowerCase();

/**
 * Unsubscribe links in notification email. Opening the link shows a button, so mail scanners that
 * open links do not unsubscribe anyone; the button and mail apps' one-click unsubscribe POST.
 * The signed token names the person and the one topic; nothing else is changed.
 */
export function registerEmailRoutes(app: Express): void {
  const headers = (res: Response) =>
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
  const invalid = (res: Response) =>
    void res
      .status(400)
      .type("html")
      .send(
        page(
          "This link is not valid",
          "<p>The link is incomplete or was changed. Change email settings in SteelBuild Pro under Settings, Notifications.</p>"
        )
      );

  app.get("/api/email/unsubscribe", (req: Request, res: Response) => {
    headers(res);
    const token = String(req.query.t ?? "");
    const target = readUnsubscribeToken(token);
    if (!target) return invalid(res);
    res.type("html").send(
      page(
        "Stop these emails?",
        `<p>You will stop getting ${escapeHtml(topicName(target.topic))} emails. You will still see them in SteelBuild Pro.</p>
<form method="post" action="/api/email/unsubscribe?t=${encodeURIComponent(token)}">
<button type="submit" style="font-size:15px;padding:9px 14px;border-radius:4px;border:0;background:#1d2125;color:#fff">Stop these emails</button></form>`
      )
    );
  });

  app.post("/api/email/unsubscribe", async (req: Request, res: Response) => {
    headers(res);
    const target = readUnsubscribeToken(String(req.query.t ?? ""));
    if (!target) return invalid(res);
    try {
      await writeOverrides(target.userId, current =>
        mergeOverrides(
          current,
          target.topic === "digest"
            ? { notifications: { emailDigest: false } }
            : { notifications: { emailEvents: { [target.topic]: false } } }
        )
      );
    } catch {
      return void res
        .status(503)
        .type("html")
        .send(
          page(
            "Try again",
            "<p>Your setting could not be saved just now. Try the link again in a minute.</p>"
          )
        );
    }
    res
      .type("html")
      .send(
        page(
          "Emails stopped",
          `<p>You will no longer get ${escapeHtml(topicName(target.topic))} emails. Turn them back on in SteelBuild Pro under Settings, Notifications.</p>`
        )
      );
  });
}
