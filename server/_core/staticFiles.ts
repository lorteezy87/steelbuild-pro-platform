import express, { type Express, type Response } from "express";
import path from "path";

/**
 * Build output, with the caching each kind of file needs.
 * - /assets/* carry a content hash in the name: cache for a year, never revalidate.
 * - A missing /assets/* file is a 404. It used to fall through to index.html, so a tab left open across a
 *   deploy asked for a script that no longer existed, got HTML with a 200, and showed an error screen.
 * - index.html and the other unhashed files are revalidated on every load, so a deploy is picked up at once.
 */
export function registerStaticFiles(app: Express, distPath: string) {
  const revalidate = (res: Response) =>
    void res.setHeader("Cache-Control", "no-cache");
  app.use(
    "/assets",
    express.static(path.join(distPath, "assets"), {
      immutable: true,
      maxAge: "365d",
      index: false,
    })
  );
  app.use(
    "/assets",
    (_req, res) =>
      void res
        .status(404)
        .set("Cache-Control", "no-store")
        .type("text/plain")
        .send("Not found")
  );
  app.use(express.static(distPath, { setHeaders: revalidate }));

  // the app's not-found page keeps a real 404 status for crawlers
  app.get("/404", (_req, res) => {
    revalidate(res);
    res.status(404).sendFile(path.resolve(distPath, "index.html"));
  });

  // fall through to index.html if the file doesn't exist
  app.use("*", (_req, res) => {
    revalidate(res);
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
