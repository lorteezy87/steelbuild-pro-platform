/**
 * Procore connection settings. One Procore app serves every company on this server, so these are read from
 * the server's own environment, never a company's.
 *
 *   PROCORE_CLIENT_ID, PROCORE_CLIENT_SECRET   the app's credentials for the chosen environment
 *   PROCORE_BASE_URL                           https://sandbox.procore.com (testing) or https://api.procore.com
 *   PROCORE_REDIRECT_URI                       required unless PLATFORM_HOST is set, which gives
 *                                              https://<PLATFORM_HOST>/api/integrations/procore/callback
 */
export type ProcoreConfig = {
  clientId: string;
  clientSecret: string;
  /** REST calls. */
  apiBase: string;
  /** Sign-in and tokens. */
  loginBase: string;
  /** Pages a person opens in Procore. */
  appBase: string;
  redirectUri: string;
  sandbox: boolean;
};

const ENVIRONMENTS = {
  "https://api.procore.com": {
    loginBase: "https://login.procore.com",
    appBase: "https://app.procore.com",
    sandbox: false,
  },
  "https://sandbox.procore.com": {
    loginBase: "https://login-sandbox.procore.com",
    appBase: "https://sandbox.procore.com",
    sandbox: true,
  },
} as const;

export const PROCORE_CALLBACK_PATH = "/api/integrations/procore/callback";

export function procoreConfig(
  env: NodeJS.ProcessEnv = process.env
): ProcoreConfig | null {
  const clientId = env.PROCORE_CLIENT_ID?.trim(),
    clientSecret = env.PROCORE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const apiBase = (env.PROCORE_BASE_URL?.trim() || "https://api.procore.com")
    .replace(/\/+$/, "")
    .toLowerCase();
  // Only Procore's own two hosts: a typo must not send a person's sign-in somewhere else.
  const known = ENVIRONMENTS[apiBase as keyof typeof ENVIRONMENTS];
  if (!known) return null;
  const host = env.PLATFORM_HOST?.trim();
  const redirectUri =
    env.PROCORE_REDIRECT_URI?.trim() ||
    (host ? `https://${host.toLowerCase()}${PROCORE_CALLBACK_PATH}` : "");
  if (!redirectUri) return null;
  return { clientId, clientSecret, apiBase, ...known, redirectUri };
}
