import { tenantEnvironment } from "../tenancy";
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
    projectId: env.MANUS_PROJECT_ID ?? "",
    oauthPortalUrl: env.MANUS_OAUTH_PORTAL_URL ?? "",
    apiUrl: env.MANUS_API_URL ?? "",
    apiBrowserKey: env.MANUS_API_BROWSER_KEY ?? "",
  };
}

export function publicPlatformScript(
  env: NodeJS.ProcessEnv = tenantEnvironment()
): string {
  const json = JSON.stringify(publicPlatformConfig(env)).replaceAll(
    "<",
    "\\u003c"
  );
  return `window.__MANUS_CONFIG__=${json};`;
}
