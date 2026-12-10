// The firm's name in the app itself (emails, sign-in, portals, the team's phone link). Set NEXT_PUBLIC_BRAND_NAME
// (and optionally the others) in the hosting settings to run a copy of the app for another firm; without them it
// is 2A Construction. Documents and invoices use the details in Company settings.
export const BRAND = process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "2A Construction";
export const IS_2A = BRAND === "2A Construction";
export const BRAND_LEGAL = process.env.NEXT_PUBLIC_BRAND_LEGAL_NAME?.trim() || (IS_2A ? "2A Construction Ltd" : BRAND);
/** Short name for the phone home-screen icon. */
export const BRAND_SHORT = process.env.NEXT_PUBLIC_BRAND_SHORT?.trim() || (IS_2A ? "2A" : BRAND.split(/\s+/)[0]);
export const BRAND_AREA = process.env.NEXT_PUBLIC_BRAND_AREA?.trim() || (IS_2A ? "London & the South East" : "");
/** The website where clients sign and agree things (named in the contract). */
export const BRAND_SITE = process.env.NEXT_PUBLIC_BRAND_SITE?.trim() || (IS_2A ? "2aconstruction.co.uk" : "");
export const BRAND_LOGO = process.env.NEXT_PUBLIC_BRAND_LOGO?.trim() || "/2a_logo_dark.svg";
