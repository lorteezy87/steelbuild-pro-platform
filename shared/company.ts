/** Company letterhead shown on printed documents (Admin → Company profile). */
export type CompanyProfile = {
  name: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  license: string;
  /** Durable /manus-storage/ path or https URL; empty uses the SteelBuild Pro badge. */
  logoUrl: string;
  footerNote: string;
};

export const COMPANY_PROFILE_DEFAULTS: CompanyProfile = {
  name: "Your Company",
  address: "",
  phone: "",
  email: "",
  website: "",
  license: "",
  logoUrl: "",
  footerNote: "",
};
