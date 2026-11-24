import { sharedHosting, requireTenant, tenantEnvironment } from "../tenancy";
// Shared services never fall back to another company's process-global credentials.
export const ENV = {
  get appId() {
    return process.env.LOCAL_MODE === "true"
      ? "steelbuild-local"
      : (tenantEnvironment().APP_ID ??
          tenantEnvironment().MANUS_PROJECT_ID ??
          "");
  },
  get cookieSecret() {
    return process.env.LOCAL_MODE === "true"
      ? (process.env.LOCAL_SESSION_SECRET ?? "")
      : (tenantEnvironment().SESSION_SECRET ??
          tenantEnvironment().MANUS_JWT_SECRET ??
          "");
  },
  get databaseUrl() {
    return sharedHosting()
      ? requireTenant().databaseUrl
      : (process.env.DATABASE_URL ?? "");
  },
  get oAuthServerUrl() {
    return process.env.LOCAL_MODE === "true"
      ? ""
      : (tenantEnvironment().MANUS_OAUTH_API_URL ?? "");
  },
  // Preserve the legacy hint when supplied; otherwise roles remain application data.
  get ownerOpenId() {
    return sharedHosting() ? "" : (process.env.OWNER_OPEN_ID ?? "");
  },
  get isProduction() {
    return process.env.NODE_ENV === "production";
  },
  get forgeApiUrl() {
    return process.env.LOCAL_MODE === "true"
      ? ""
      : (tenantEnvironment().MANUS_API_URL ?? "");
  },
  get forgeApiKey() {
    return process.env.LOCAL_MODE === "true"
      ? ""
      : (tenantEnvironment().MANUS_API_KEY ?? "");
  },
};
