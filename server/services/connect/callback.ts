import type { Express, Request, Response } from "express";
import { parseState } from "../procore/callback";
import { sharedHosting } from "../../tenancy";
import {
  callbackPath,
  PROVIDER_KEYS,
  providerLabel,
  type ProviderKey,
} from "./providers";

/** Where the browser lands in the app to finish connecting. */
export const finishPath = (provider: ProviderKey) => `/connect/${provider}`;

const CODE = /^[A-Za-z0-9._~\-!*$]{8,4096}$/;

/**
 * The outside service sends the browser here after sign-in. Nothing is exchanged or stored at this
 * address: the browser is passed on to the company's own address, where the signed-in person's session
 * finishes the connection. The destination is built from the company name in `state` and this server's
 * own domain, never from a URL in the request, so it cannot be used to send someone to another site.
 */
export function connectCallbackTarget(
  provider: ProviderKey,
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
  const path = `${finishPath(provider)}?${params}`;
  if (!sharedHosting()) return state.company === null ? path : null;
  const base = env.TENANT_BASE_DOMAIN?.trim().toLowerCase();
  if (!base || state.company === null) return null;
  return `https://${state.company}.${base}${path}`;
}

export function registerConnectCallbacks(app: Pick<Express, "get">) {
  for (const provider of PROVIDER_KEYS)
    app.get(callbackPath(provider), (req: Request, res: Response) => {
      const target = connectCallbackTarget(provider, req.query);
      res.set({
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      });
      if (!target)
        return void res
          .status(400)
          .type("text/plain")
          .send(
            `This ${providerLabel(provider)} sign-in link is not valid. Start again from Settings.`
          );
      res.redirect(302, target);
    });
}
