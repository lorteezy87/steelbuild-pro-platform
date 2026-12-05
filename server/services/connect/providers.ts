/**
 * The outside services a person can connect their own account to. One app registration per service
 * serves every company on this server, so the settings come from the server's own environment, never
 * a company's. A service with no settings is simply not offered.
 *
 *   MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET   an app registered in Microsoft Entra ("Accounts in
 *                                                  any organizational directory and personal accounts")
 *   MICROSOFT_REDIRECT_URI                         required unless PLATFORM_HOST is set, which gives
 *                                                  https://<PLATFORM_HOST>/api/integrations/microsoft/callback
 *
 * Every address below is fixed in code. Nothing a person, a company or a response supplies decides
 * where a sign-in or a token is sent.
 *
 * One exception, for the end-to-end check (scripts/e2e-microsoft.mjs), which runs a stand-in for
 * Microsoft on the same machine: MICROSOFT_TEST_BASE is honoured only in the local single-company
 * edition (LOCAL_MODE=true, never set on the hosted service) and only for a loopback address.
 */
export function microsoftTestBase(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const base = env.MICROSOFT_TEST_BASE?.trim();
  if (!base || env.LOCAL_MODE !== "true") return null;
  try {
    const url = new URL(base);
    if (
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost"].includes(url.hostname) &&
      !url.username &&
      !url.password
    )
      return base.replace(/\/+$/, "");
  } catch {
    /* not an address: ignored */
  }
  return null;
}

export type ProviderKey = "microsoft";

export type ProviderConfig = {
  key: ProviderKey;
  /** What people call it. */
  label: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  authorizeUrl: string;
  tokenUrl: string;
  /** What is asked for at sign-in. Listed for the person on the consent screen. */
  scopes: string[];
};

export const PROVIDER_KEYS: readonly ProviderKey[] = ["microsoft"];
export const isProviderKey = (value: unknown): value is ProviderKey =>
  typeof value === "string" &&
  (PROVIDER_KEYS as readonly string[]).includes(value);

export const callbackPath = (key: ProviderKey) =>
  `/api/integrations/${key}/callback`;

const DEFINITIONS: Record<
  ProviderKey,
  Pick<ProviderConfig, "label" | "authorizeUrl" | "tokenUrl" | "scopes"> & {
    env: string;
  }
> = {
  microsoft: {
    env: "MICROSOFT",
    label: "Microsoft 365",
    authorizeUrl:
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    // The least that does the job: read files the person picks, read mail the person picks, and
    // keep this app's own calendar entries. Nothing here can send mail or change files.
    scopes: [
      "offline_access",
      "User.Read",
      "Files.Read",
      "Mail.Read",
      "Calendars.ReadWrite",
    ],
  },
};

export const providerLabel = (key: ProviderKey) => DEFINITIONS[key].label;

export function providerConfig(
  key: ProviderKey,
  env: NodeJS.ProcessEnv = process.env
): ProviderConfig | null {
  const definition = DEFINITIONS[key];
  const clientId = env[`${definition.env}_CLIENT_ID`]?.trim(),
    clientSecret = env[`${definition.env}_CLIENT_SECRET`]?.trim();
  if (!clientId || !clientSecret) return null;
  const host = env.PLATFORM_HOST?.trim().toLowerCase();
  const redirectUri =
    env[`${definition.env}_REDIRECT_URI`]?.trim() ||
    (host ? `https://${host}${callbackPath(key)}` : "");
  if (
    !/^https:\/\/[^\s]+$/.test(redirectUri) &&
    !/^http:\/\/localhost[:/]/.test(redirectUri)
  )
    return null;
  const standIn = key === "microsoft" ? microsoftTestBase(env) : null;
  return {
    key,
    label: definition.label,
    clientId,
    clientSecret,
    redirectUri,
    authorizeUrl: standIn ? `${standIn}/authorize` : definition.authorizeUrl,
    tokenUrl: standIn ? `${standIn}/token` : definition.tokenUrl,
    scopes: definition.scopes,
  };
}
