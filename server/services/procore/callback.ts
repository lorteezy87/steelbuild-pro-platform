import type { Express, Request, Response } from "express";
import { sharedHosting } from "../../tenancy";
import { PROCORE_CALLBACK_PATH } from "./config";

/** Where the browser lands in the app to finish connecting. */
export const PROCORE_FINISH_PATH = "/procore/connect";

const CODE = /^[A-Za-z0-9._~-]{8,512}$/;
const NONCE = /^[A-Za-z0-9_-]{32,64}$/;
const COMPANY = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** `<company>.<nonce>` on a shared server, so the service's own address knows which company to send the browser back to. */
export function parseState(state: unknown) {
  if (typeof state !== "string") return null;
  const at = state.lastIndexOf(".");
  const company = at > 0 ? state.slice(0, at) : null;
  const nonce = at > 0 ? state.slice(at + 1) : state;
  if (!NONCE.test(nonce) || (company !== null && !COMPANY.test(company)))
    return null;
  return { company, nonce };
}

/**
 * Procore sends the browser here after sign-in. Nothing is exchanged or stored at this address: the browser
 * is passed on to the company's own address, where the signed-in person's session finishes the connection.
 * The destination is built from the company name in `state` and this server's own domain, never from a URL
 * in the request, so it cannot be used to send someone to another site.
 */
export function procoreCallbackTarget(
  query: Request["query"],
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const state = parseState(query.state);
  if (!state) return null;
  const params = new URLSearchParams();
  if (typeof query.code === "string" && CODE.test(query.code))
    params.set("code", query.code);
  else params.set("error", "denied");
  params.set("state", String(query.state));
  const path = `${PROCORE_FINISH_PATH}?${params}`;
  if (!sharedHosting()) return state.company === null ? path : null;
  const base = env.TENANT_BASE_DOMAIN?.trim().toLowerCase();
  if (!base || state.company === null) return null;
  return `https://${state.company}.${base}${path}`;
}

export function registerProcoreCallback(app: Pick<Express, "get">) {
  app.get(PROCORE_CALLBACK_PATH, (req: Request, res: Response) => {
    const target = procoreCallbackTarget(req.query);
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    if (!target)
      return void res
        .status(400)
        .type("text/plain")
        .send(
          "This Procore sign-in link is not valid. Start again from Settings."
        );
    res.redirect(302, target);
  });
}
