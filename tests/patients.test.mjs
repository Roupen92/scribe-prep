// Captures must land under the right patient: mixing two patients' charts would send one patient's
// details to the scribe under another's code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, newCode } from "../extension/patients.js";
import { extractIdentity } from "../extension/deid.js";

const A = { code: "PT-AAAA", identity: extractIdentity("Patient: TESTPATIENT, Alex  DOB: 1961-02-11  PHN: 9123456798") };
const B = { code: "PT-BBBB", identity: extractIdentity("Patient: OTHERPERSON, Sam  DOB: 1970-01-01  MRN: 7100200") };

test("a capture with no identifiers stays with the current patient", () => {
  assert.deepEqual(decide([A, B], "PT-AAAA", extractIdentity("CT CAP: liver metastases.")),
    { action: "current", code: "PT-AAAA", reason: "" });
});

test("a capture showing the current patient's PHN stays", () => {
  assert.equal(decide([A, B], "PT-AAAA", extractIdentity("PHN 9123 456 798 lab results")).action, "current");
});

test("a different PHN starts a new patient instead of mixing charts", () => {
  const d = decide([A, B], "PT-AAAA", extractIdentity("PHN: 9234567002 Hb 98"));
  assert.equal(d.action, "new");
  assert.match(d.reason, /different PHN/);
});

test("a capture belonging to an earlier patient goes back to that patient", () => {
  // The current patient has no MRN on file, so nothing contradicts; the MRN still belongs to B.
  const d = decide([A, B], "PT-AAAA", extractIdentity("MRN: 7100200 pathology"));
  assert.equal(d.action, "switch");
  assert.equal(d.code, "PT-BBBB");
});

test("a different date of birth also separates patients", () => {
  assert.equal(decide([A], "PT-AAAA", extractIdentity("DOB: 1980-05-05")).action, "new");
});

test("with no current patient, a known patient is reopened, otherwise a new one starts", () => {
  assert.equal(decide([A, B], "", extractIdentity("PHN 9123456798")).code, "PT-AAAA");
  assert.equal(decide([A, B], "", extractIdentity("Some text")).action, "new");
});

test("codes are unique and easy to read aloud", () => {
  const taken = new Set(["PT-2222"]);
  let i = 0;
  const seq = [0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5];      // first try collides with PT-2222
  const code = newCode(taken, () => seq[i++ % seq.length]);
  assert.match(code, /^PT-[2-9A-HJKMNP-Z]{4}$/);
  assert.notEqual(code, "PT-2222");
});

test("with no current patient, a matching PHN but a different DOB starts a new patient", () => {
  const b = { code: "PT-BBBB", identity: extractIdentity("Patient Name: Priya Sandhu  DOB: 1970-03-14  PHN: 9234567890") };
  const d = decide([b], "", extractIdentity("Patient Name: Priya Sandhu  DOB: 1988-04-15  PHN: 9234567890"));
  assert.equal(d.action, "new");
});
