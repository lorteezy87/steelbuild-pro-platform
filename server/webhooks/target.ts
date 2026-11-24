import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request } from "node:https";

/** Conservative IPv4-only egress policy; IPv6 requires a separately reviewed policy. */
export function isPublicAddress(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split(".").map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}
export function validateWebhookUrl(value: string): URL {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== "443") ||
    host === "localhost" ||
    !host.includes(".") ||
    /\.(localhost|local|internal|test|invalid)$/.test(host) ||
    (isIP(host) && !isPublicAddress(host)) ||
    host.includes(":")
  ) {
    throw new Error(
      "Webhook must use a public HTTPS destination on port 443 without credentials or fragments"
    );
  }
  return url;
}
export async function resolveWebhookTarget(value: string) {
  const url = validateWebhookUrl(value);
  // Only request A records: IPv6 transport is deliberately unsupported.
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  if (!addresses.length || addresses.some(a => !isPublicAddress(a.address)))
    throw new Error("Webhook destination resolves to a non-public address");
  return { url, address: addresses[0].address };
}
export async function postWebhook(
  value: string,
  headers: Record<string, string>,
  body: string
): Promise<{ status: number; text: string }> {
  const { url, address } = await resolveWebhookTarget(value);
  return new Promise((resolve, reject) => {
    // Pin the checked address in the actual transport lookup; preserve hostname for TLS verification.
    // https.request never follows redirects. Bound both duration and response buffering.
    const req = request(
      url,
      {
        method: "POST",
        headers,
        agent: false,
        lookup: (_host, _options, callback) => callback(null, address, 4),
      },
      res => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        res.on("data", (chunk: Buffer) => {
          if (bytes < 1000) chunks.push(chunk.subarray(0, 1000 - bytes));
          bytes += chunk.length;
          if (bytes > 65536)
            res.destroy(new Error("Webhook response too large"));
        });
        res.on("end", () => {
          clearTimeout(timer);
          resolve({
            status: res.statusCode ?? 0,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", reject);
      }
    );
    const timer = setTimeout(
      () => req.destroy(new Error("Webhook request timed out")),
      10_000
    );
    req.on("error", reject);
    req.on("close", () => clearTimeout(timer));
    req.end(body);
  });
}
