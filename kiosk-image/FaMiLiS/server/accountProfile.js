// Pure helpers for account identity and taster profile fields.
// Kept free of Express/MySQL so they can be unit tested directly.

export const USERNAME_MAX_LENGTH = 50;
export const DIETARY_MAX_LENGTH = 2000;
export const ALLOWED_GENDERS = ["male", "female", "other"];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Accounts are identified by email; stored lowercase and trimmed. */
export function normalizeEmail(raw) {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function isValidEmail(email) {
  return EMAIL_PATTERN.test(email) && email.length <= 255;
}

/**
 * The internal username is the part of the email before "@" (e.g. "alex" for alex@company.com).
 * It is not unique and not used to sign in; the email is the account's identifier.
 */
export function usernameFromEmail(email) {
  const local = normalizeEmail(email).split("@")[0] ?? "";
  return local.slice(0, USERNAME_MAX_LENGTH);
}

/**
 * Reads optional taster profile fields from a request body.
 * Keys that are absent from the body stay absent in `profile` (meaning "leave unchanged");
 * an empty value clears the field. Returns { ok: false, error } for invalid input.
 */
export function parseProfileInput(body) {
  const profile = {};
  const source = body ?? {};
  if (Object.prototype.hasOwnProperty.call(source, "age")) {
    const raw = source.age;
    if (raw === null || raw === undefined || String(raw).trim() === "") {
      profile.age = null;
    } else {
      const age = Number(raw);
      if (!Number.isInteger(age) || age < 0 || age > 120) {
        return { ok: false, error: "Age must be a whole number between 0 and 120." };
      }
      profile.age = age;
    }
  }
  if (Object.prototype.hasOwnProperty.call(source, "gender")) {
    const raw = source.gender;
    const gender = raw === null || raw === undefined ? "" : String(raw).trim().toLowerCase();
    if (gender && !ALLOWED_GENDERS.includes(gender)) {
      return { ok: false, error: "Gender must be male, female, or other." };
    }
    profile.gender = gender || null;
  }
  if (Object.prototype.hasOwnProperty.call(source, "dietaryRestrictions")) {
    const raw = source.dietaryRestrictions;
    const text = raw === null || raw === undefined ? "" : String(raw).trim();
    if (text.length > DIETARY_MAX_LENGTH) {
      return { ok: false, error: `Dietary information must be ${DIETARY_MAX_LENGTH} characters or fewer.` };
    }
    profile.dietaryRestrictions = text || null;
  }
  return { ok: true, profile };
}
