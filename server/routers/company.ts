import { sharedHosting } from "../tenancy";
import { privateCompanyLogoUrl } from "../privateStorage";
import { z } from "zod";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import { getSetting, setSetting } from "../bootstrap";
import { COMPANY_PROFILE_DEFAULTS, type CompanyProfile } from "@shared/company";
import { storagePut } from "../storage";
import { bad } from "./_util";

const KEY = "company_profile";
const text = (max: number) => z.string().trim().max(max);

const profileInput = z.object({
  name: text(200).min(1, "Company name is required"),
  address: text(500),
  phone: text(64),
  email: text(320),
  website: text(200),
  license: text(120),
  /** Only validated company raster uploads; empty uses the SteelBuild Pro badge. */
  logoUrl: text(1000).refine(
    v =>
      v === "" ||
      /^\/manus-storage\/company\/[A-Za-z0-9_.-]+\.(png|jpe?g|webp)$/i.test(v),
    "Upload a PNG, JPEG or WebP company logo; SVG and external URLs are not allowed"
  ),
  footerNote: text(300),
});

export async function loadCompanyProfile(): Promise<CompanyProfile> {
  const stored = await getSetting<Partial<CompanyProfile> | null>(KEY, null);
  const profile = { ...COMPANY_PROFILE_DEFAULTS, ...(stored ?? {}) };
  // Until someone fills in the letterhead, print the company name given at setup, never "Your Company".
  if (!stored?.name?.trim() || stored.name === COMPANY_PROFILE_DEFAULTS.name) {
    const org = await getSetting<{ name?: string } | null>("org", null);
    const orgName = org?.name?.trim();
    if (orgName && orgName !== "SteelBuild Pro") profile.name = orgName;
  }
  if (sharedHosting()) profile.logoUrl = privateCompanyLogoUrl(profile.logoUrl);
  return profile;
}

/** Company letterhead used on printed documents. */
export const companyRouter = router({
  profile: protectedProcedure.query(() => loadCompanyProfile()),
  /** Upload only; saveProfile atomically persists the complete editor draft, avoiding read/merge/write races. */
  uploadLogo: adminProcedure
    .input(
      z.object({
        fileName: text(255).min(1),
        mimeType: z.enum(["image/png", "image/jpeg", "image/webp"]),
        base64: z.string().min(1).max(1_398_104),
      })
    )
    .mutation(async ({ input }) => {
      if (/\.svgz?$/i.test(input.fileName)) bad("SVG logos are not allowed");
      if (
        !/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64) ||
        input.base64.length % 4 !== 0
      )
        bad("Invalid image encoding");
      const buf = Buffer.from(input.base64, "base64");
      if (!buf.length || buf.length > 1024 * 1024)
        bad("Logo must be 1 MB or smaller");
      const png = buf
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      const jpeg =
        buf.length > 3 && buf[0] === 255 && buf[1] === 216 && buf[2] === 255;
      const webp =
        buf.length > 12 &&
        buf.toString("ascii", 0, 4) === "RIFF" &&
        buf.toString("ascii", 8, 12) === "WEBP";
      if (
        !(input.mimeType === "image/png"
          ? png
          : input.mimeType === "image/jpeg"
            ? jpeg
            : webp)
      )
        bad("File content must match PNG, JPEG or WebP; SVG is not allowed");
      const ext =
        input.mimeType === "image/png"
          ? "png"
          : input.mimeType === "image/jpeg"
            ? "jpg"
            : "webp";
      const put = await storagePut(
        `company/logo_${Date.now()}.${ext}`,
        buf,
        input.mimeType
      );
      return { logoUrl: put.url };
    }),
  saveProfile: adminProcedure
    .input(profileInput)
    .mutation(async ({ input }) => {
      await setSetting(KEY, input);
      return loadCompanyProfile();
    }),
});
