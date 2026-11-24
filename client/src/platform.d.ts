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
    };
  }
}
