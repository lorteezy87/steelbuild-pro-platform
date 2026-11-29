export {};
declare global {
  interface Window {
    __MANUS_CONFIG__?: {
      localMode?: boolean;
      oidc?: boolean;
      projectId: string;
      oauthPortalUrl: string;
      apiUrl: string;
      apiBrowserKey: string;
      /** Present only when the server has error monitoring configured. */
      monitoring?: {
        dsn: string;
        environment: string;
        release?: string;
        company?: string;
      };
    };
  }
}
