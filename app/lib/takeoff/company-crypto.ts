import "server-only";
// The company's sensitive details (bank account, sort code, company & VAT numbers, insurance policy, signatures) are
// stored encrypted (AES-256-GCM). They are decrypted only on the server, when a document or the Company settings page
// needs them. Key: COMPANY_DATA_KEY (any long random text, set in Vercel). Until it is set, a key is derived from the
// cron / backup secret so the details are still never stored in plain text.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { CompanyProfile } from "./company";

/** Fields kept encrypted in the database. */
export const SENSITIVE_FIELDS = ["bankName", "accountName", "sortCode", "accountNumber", "companyNo", "vatNo", "policyNo", "wasteCarrier"] as const;
const PREFIX = "enc:v1:";

const derive = (base: string) => createHash("sha256").update(`2a-company-data:${base}`).digest();
/** Keys to try: COMPANY_DATA_KEY first (used to encrypt), then the fallbacks – so details saved before the own key
 *  was set still open after it is added (and are re-encrypted with it on the next save). */
function keys(): Buffer[] {
  const own = process.env.COMPANY_DATA_KEY;
  const list = [own && own.length >= 16 ? own : "", process.env.BACKUP_SECRET, process.env.TAKEOFF_CRON_SECRET, process.env.CRON_SECRET].filter((s): s is string => !!s && s.length >= 16);
  return [...new Set(list)].map(derive);
}
const key = (): Buffer | null => keys()[0] ?? null;
export const encryptionReady = () => !!key();
export const usingOwnKey = () => !!process.env.COMPANY_DATA_KEY && process.env.COMPANY_DATA_KEY.length >= 16;

export function encryptText(plain: string): string {
  const k = key();
  if (!plain || !k || plain.startsWith(PREFIX)) return plain;
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", k, iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}
/** Plain text back; anything not encrypted is returned as it is. Undecryptable text (key changed) comes back empty. */
export function decryptText(value: string): string {
  if (typeof value !== "string" || !value.startsWith(PREFIX)) return value;
  const raw = Buffer.from(value.slice(PREFIX.length), "base64");
  for (const k of keys()) {
    try {
      const d = createDecipheriv("aes-256-gcm", k, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
    } catch { /* try the next key */ }
  }
  return "";
}

type Sealable = Partial<Record<(typeof SENSITIVE_FIELDS)[number], string>> & { signatories?: { signatureUrl?: string }[] };
/** Encrypt the sensitive fields (and signature image links) of company details before saving. */
export function sealCompany<T extends Sealable>(c: T): T {
  const out: T = { ...c };
  for (const f of SENSITIVE_FIELDS) if (typeof out[f] === "string") (out as Record<string, unknown>)[f] = encryptText(out[f] as string);
  if (Array.isArray(out.signatories)) out.signatories = out.signatories.map(s => ({ ...s, signatureUrl: encryptText(s.signatureUrl ?? "") }));
  return out;
}
/** Decrypt saved company details for use on the server. */
export function openCompany(c: CompanyProfile): CompanyProfile {
  const out = { ...c } as CompanyProfile & Record<string, unknown>;
  for (const f of SENSITIVE_FIELDS) if (typeof out[f] === "string") out[f] = decryptText(out[f] as string);
  out.signatories = (c.signatories ?? []).map(s => ({ ...s, signatureUrl: decryptText(s.signatureUrl) }));
  return out;
}
/** Raw saved company object (before the profile defaults are applied) with its sensitive fields decrypted. */
export function openRawCompany(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const c = { ...(raw as Record<string, unknown>) };
  for (const f of SENSITIVE_FIELDS) if (typeof c[f] === "string") c[f] = decryptText(c[f] as string);
  if (Array.isArray(c.signatories)) c.signatories = (c.signatories as Record<string, unknown>[]).map(s => ({ ...s, signatureUrl: typeof s?.signatureUrl === "string" ? decryptText(s.signatureUrl) : s?.signatureUrl }));
  return c;
}
