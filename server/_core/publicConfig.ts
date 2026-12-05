import { currentTenant, sharedHosting, tenantEnvironment } from "../tenancy";
import { monitoringSettings } from "./monitoring";
// Only these public values may reach the browser. Never serialize tenant secrets.
export function publicPlatformConfig(
  env: NodeJS.ProcessEnv = tenantEnvironment()
) {
  if (env.LOCAL_MODE === "true")
    return {
      localMode: true,
      projectId: "steelbuild-local",
      oauthPortalUrl: "",
      apiUrl: "",
      apiBrowserKey: "",
    };
  return {
    localMode: env.LOCAL_MODE === "true",
    // True when this company signs in through its own OpenID Connect provider (see _core/oidc.ts).
    // Only the fact is public; the issuer, client ID and secret stay on the server.
    oidc: sharedHosting() && !!env.OIDC_ISSUER,
    projectId: env.APP_ID ?? env.MANUS_PROJECT_ID ?? "",
    oauthPortalUrl: env.MANUS_OAUTH_PORTAL_URL ?? "",
    apiUrl: env.MANUS_API_URL ?? "",
    apiBrowserKey: env.MANUS_API_BROWSER_KEY ?? "",
  };
}

/**
 * What the browser needs to report its own errors, or undefined when monitoring is off. A DSN is a
 * public value by design: it can only be used to send reports, not to read them.
 */
export function publicMonitoringConfig(
  processEnv: NodeJS.ProcessEnv = process.env
) {
  const settings = monitoringSettings(processEnv);
  if (!settings) return undefined;
  return {
    dsn: settings.dsn,
    environment: settings.environment,
    release: settings.release,
    company: currentTenant()?.id,
    tracesSampleRate: settings.tracesSampleRate,
  };
}

export function publicPlatformScript(
  env: NodeJS.ProcessEnv = tenantEnvironment(),
  processEnv: NodeJS.ProcessEnv = process.env
): string {
  const json = JSON.stringify({
    ...publicPlatformConfig(env),
    monitoring: publicMonitoringConfig(processEnv),
  }).replaceAll("<", "\\u003c");
  return `window.__MANUS_CONFIG__=${json};`;
}
