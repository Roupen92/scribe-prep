import { test } from "node:test";
import assert from "node:assert/strict";
import { birthdayLines } from "../extension/flags.js";

test("a line that mentions a birthday is flagged, so a procedure date there can't give the birth day away", () => {
  const text = "Port placed 2025-03-14, on his birthday.\nCT 2025-04-02 clear.";
  assert.deepEqual(birthdayLines(text), ["Port placed 2025-03-14, on his birthday."]);
});

test("common ways of writing it are all caught", () => {
  for (const line of ["Seen on her bday", "Admitted on his b-day", "Turned 60 on his Birthday", "Born on the same day as the scan",
    "BIRTHDAY today, chemo held", "Celebrated her 70th birthday last week"]) {
    assert.equal(birthdayLines(line).length, 1, line);
  }
});

test("lines that only look similar are not flagged", () => {
  const text = "DOB: [DOB]\nBorn: [DOB]\nBirthweight 3.2 kg\nDate of birth confirmed with patient\nBorne well, no toxicity";
  assert.deepEqual(birthdayLines(text), []);
});

test("each flagged line is listed once, trimmed", () => {
  assert.deepEqual(birthdayLines("  birthday party  \n\nbirthday party"), ["birthday party"]);
});

test("empty or missing text gives no flags", () => {
  assert.deepEqual(birthdayLines(""), []);
  assert.deepEqual(birthdayLines(undefined), []);
});
