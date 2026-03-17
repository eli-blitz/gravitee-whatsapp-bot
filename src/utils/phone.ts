import { parsePhoneNumberFromString } from "libphonenumber-js";
import { config } from "../config.js";

export function normalizePhoneNumber(rawPhone: string): string {
  const clean = rawPhone.replace(/^whatsapp:/i, "").trim();
  const parsed =
    parsePhoneNumberFromString(clean) ??
    parsePhoneNumberFromString(clean, config.defaultCountry as never);

  if (!parsed?.isValid()) {
    throw new Error(`Invalid phone number: ${rawPhone}`);
  }

  return parsed.number;
}
