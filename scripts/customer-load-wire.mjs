// Local synthetic probe transport; no retries conceal request failures.
import { request } from "node:http";
export const wire = (url, init = {}, timeoutMs = 15000) =>
  new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      if (error) reject(error);
      else resolve(value);
    };
    const req = request(
      url,
      {
        method: init.method || "GET",
        headers: Object.fromEntries(new Headers(init.headers).entries()),
        timeout: timeoutMs,
      },
      res => {
        const chunks = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("error", error => finish(error));
        res.on("aborted", () =>
          finish(Error("Synthetic HTTP response aborted"))
        );
        res.on("end", () => {
          try {
            finish(
              null,
              new Response(Buffer.concat(chunks), {
                status: res.statusCode,
                headers: res.headers,
              })
            );
          } catch (error) {
            finish(error);
          }
        });
      }
    );
    const deadline = setTimeout(
      () =>
        req.destroy(
          Error(`Synthetic HTTP wall-clock deadline ${timeoutMs}ms exceeded`)
        ),
      timeoutMs
    );
    req.on("error", error => finish(error));
    req.on("timeout", () =>
      req.destroy(Error(`Synthetic HTTP inactivity timeout ${timeoutMs}ms`))
    );
    if (init.body) req.write(init.body);
    req.end();
  });
