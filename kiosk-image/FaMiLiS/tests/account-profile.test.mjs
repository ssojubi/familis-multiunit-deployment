import test from "node:test";
import assert from "node:assert/strict";
import {
  isValidEmail,
  normalizeEmail,
  parseProfileInput,
  usernameFromEmail,
  USERNAME_MAX_LENGTH,
} from "../server/accountProfile.js";

test("usernameFromEmail uses the part before @, lowercased", () => {
  assert.equal(usernameFromEmail("Alex.Cruz@Company.com"), "alex.cruz");
  assert.equal(usernameFromEmail("  tester01@familis.com "), "tester01");
  assert.equal(usernameFromEmail("a".repeat(80) + "@x.io").length, USERNAME_MAX_LENGTH);
});

test("normalizeEmail and isValidEmail accept placeholder demo addresses", () => {
  assert.equal(normalizeEmail(" Taster05@Familis.COM "), "taster05@familis.com");
  assert.equal(isValidEmail("taster05@familis.com"), true);
  assert.equal(isValidEmail("not-an-email"), false);
  assert.equal(isValidEmail("a@b"), false);
});

test("parseProfileInput leaves absent fields out and clears empty ones", () => {
  assert.deepEqual(parseProfileInput({}), { ok: true, profile: {} });
  assert.deepEqual(parseProfileInput({ age: "", gender: "", dietaryRestrictions: "  " }), {
    ok: true,
    profile: { age: null, gender: null, dietaryRestrictions: null },
  });
  assert.deepEqual(parseProfileInput({ age: "24", gender: "Female", dietaryRestrictions: " Allergies: peanuts " }), {
    ok: true,
    profile: { age: 24, gender: "female", dietaryRestrictions: "Allergies: peanuts" },
  });
});

test("parseProfileInput rejects invalid age and gender", () => {
  assert.equal(parseProfileInput({ age: "121" }).ok, false);
  assert.equal(parseProfileInput({ age: "12.5" }).ok, false);
  assert.equal(parseProfileInput({ age: "abc" }).ok, false);
  assert.equal(parseProfileInput({ gender: "unknown" }).ok, false);
  assert.equal(parseProfileInput({ dietaryRestrictions: "x".repeat(2001) }).ok, false);
});
