// What the user needs: everything that identifies the patient is gone, everything clinical stays,
// including dates of tests and treatment (Roupen 2026-12-09: "removes name, DOB... but keeps dates").
// All charts here are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractIdentity, mergeIdentity, deidentify, restore, parseDate } from "../extension/deid.js";

const TODAY = new Date(2026, 11, 9);

const CERNER_BANNER = `TESTPATIENT, Alex James   DOB: 11-Feb-1961   Age: 65 years   Sex: Male
PHN: 9123 456 798   MRN: 7000123   Home phone: (604) 555-0142
Address: 4521 Fakewood Crescent, Abbotsford BC V2S 1A1
Email: alex.testpatient@example.com`;

const CONSULT = `Re: Alex Testpatient
Mr. Testpatient is a 65-year-old man referred for metastatic gastric adenocarcinoma.
CT CAP on 2026-11-28 showed liver metastases. Biopsy AS-26-01234 on Nov 15, 2026.
He lives with his wife Maria. Daughter Jen Testpatient drives him.
Seen by Dr. Patel in clinic. Alex reports dysphagia and 8 kg weight loss.
Hb 112, CEA 45. Plan FOLFOX starting 2026-12-15.`;

function chart(...parts) { return parts.join("\n\n"); }

test("labelled identifiers are found in an EMR banner", () => {
  const id = extractIdentity(CERNER_BANNER);
  assert.equal(id.names[0].last, "TESTPATIENT");
  assert.equal(id.names[0].first, "Alex");
  assert.equal(id.dob, "1961-02-11");
  assert.deepEqual(id.phn, ["9123456798"]);
  assert.deepEqual(id.mrn, ["7000123"]);
  assert.equal(id.sex, "M");
});

test("the patient is gone everywhere, clinical facts and dates stay", () => {
  const text = chart(CERNER_BANNER, CONSULT);
  const id = extractIdentity(text);
  const out = deidentify(text, id, { today: TODAY }).text;
  for (const leak of ["Testpatient", "TESTPATIENT", "Alex", "James", "11-Feb-1961", "1961", "9123 456 798",
    "7000123", "555-0142", "4521 Fakewood", "V2S 1A1", "alex.testpatient@example.com", "Maria", "Jen"]) {
    assert.ok(!out.includes(leak), `leaked: ${leak}\n${out}`);
  }
  for (const keep of ["metastatic gastric adenocarcinoma", "CT CAP on 2026-11-28", "Nov 15, 2026",
    "AS-26-01234", "Hb 112, CEA 45", "FOLFOX starting 2026-12-15", "65-year-old", "Dr. Patel", "dysphagia"]) {
    assert.ok(out.includes(keep), `lost: ${keep}\n${out}`);
  }
  assert.match(out, /\[PATIENT\] is a 65-year-old man/);
});

test("the first line says age and sex instead of the date of birth", () => {
  const id = extractIdentity(CERNER_BANNER);
  const out = deidentify(CERNER_BANNER, id, { today: TODAY, code: "PT-4K7Q" }).text;
  assert.equal(out.split("\n")[0], "Patient PT-4K7Q, 65-year-old male.");
});

test("over 89 is written as 90+ (ages that rare identify people)", () => {
  const id = extractIdentity("DOB: 1931-03-02\nNAME: OLDPATIENT, Rose");
  const out = deidentify("OLDPATIENT, Rose is a 95-year-old woman. DOB: 1931-03-02", id, { today: TODAY }).text;
  assert.ok(!out.includes("95"), out);
  assert.match(out, /90\+/);
});

test("a surname that is also an ordinary word is only removed where it is a name", () => {
  const id = extractIdentity("Patient Name: Will Brown   DOB: 1970-05-05");
  const out = deidentify("Brown, Will has brown stool. He will return. Mr. Brown agrees.", id, { today: TODAY }).text;
  assert.ok(out.includes("brown stool") && out.includes("He will return"), out);
  assert.ok(!/Brown|Will(?! return)/.test(out.replace("He will", "")), out);
});

test("the patient's names are found in narrative styles too", () => {
  for (const [text, name] of [
    ["Ginter is an 87-year-old woman with newly diagnosed GEJ adenocarcinoma.", "Ginter"],
    ["Jane Fakename is a 54 year old woman seen today.", "Fakename"],
    ["RE: Sam Notreal\nThank you for referring this patient.", "Notreal"],
  ]) {
    const out = deidentify(text, extractIdentity(text), { today: TODAY }).text;
    assert.ok(!out.includes(name), `${name} leaked: ${out}`);
  }
});

test("unlabelled identifiers are still caught", () => {
  const text = "Call 778.555.0199 or 1-604-555-0100. PHN 9123456798 on the old letter. Lives at 12 Oak Street.";
  const out = deidentify(text, extractIdentity(text), { today: TODAY }).text;
  for (const leak of ["555.0199", "555-0100", "9123456798", "12 Oak Street"]) assert.ok(!out.includes(leak), out);
});

test("numbers that are clinical are not mistaken for identifiers", () => {
  const text = "PSA 212. Accession 9123456790 is not a valid PHN. Dose 1000 mg/m2. Platelets 150-450.";
  const out = deidentify(text, extractIdentity(text), { today: TODAY }).text;
  assert.equal(out, text);
});

test("words the user marks are hidden, and a wrongly flagged name can be kept", () => {
  let id = extractIdentity(CERNER_BANNER);
  id = mergeIdentity(id, { extra: ["Fakewood Golf Club"], ignored: ["James"] });
  const out = deidentify("He works at Fakewood Golf Club. James Bay hospital.", id, { today: TODAY }).text;
  assert.ok(!out.includes("Fakewood Golf Club") && out.includes("James Bay"), out);
});

test("identities from several captures merge into one patient", () => {
  const a = extractIdentity("PHN: 9123456798");
  const b = extractIdentity("Patient: TESTPATIENT, Alex   DOB: 1961-02-11");
  const id = mergeIdentity(a, b);
  assert.deepEqual(id.phn, ["9123456798"]);
  assert.equal(id.dob, "1961-02-11");
  assert.equal(id.names.length, 1);
});

test("the scribe's note can be put back with the real name, only on this computer", () => {
  const id = extractIdentity(CERNER_BANNER);
  const note = "[PATIENT] is a 65-year-old male. PHN [PHN].";
  assert.equal(restore(note, id), "Alex James TESTPATIENT is a 65-year-old male. PHN 9123456798.");
});

test("date parsing handles the common chart formats", () => {
  for (const s of ["1961-02-11", "1961/02/11", "11-Feb-1961", "11/Feb/1961", "11 Feb 1961", "Feb 11, 1961",
    "February 11, 1961", "1961-Feb-11"]) {
    assert.equal(parseDate(s), "1961-02-11", s);
  }
  assert.equal(parseDate("31/12/1961"), "1961-12-31");
  assert.equal(parseDate("not a date"), "");
});

test("empty text gives empty output", () => {
  assert.equal(deidentify("", extractIdentity(""), { today: TODAY }).text, "");
});

// Codex adversarial review 2026-12-09: a name with no label anywhere was left in.
test("a first and last name in plain prose is removed with no label around it", () => {
  const out = deidentify("Avery Marlow returned for chemotherapy. Gurpreet Sandhu has neuropathy. Sarah Jones called. Hb 112.",
    extractIdentity(""), { today: TODAY }).text;
  assert.ok(!out.includes("Marlow") && !out.includes("Avery"), out);
  assert.ok(!out.includes("Gurpreet") && !out.includes("Sandhu") && !out.includes("Sarah Jones"), out);
  assert.ok(out.includes("returned for chemotherapy") && out.includes("Hb 112"), out);
});

// 2026-12-10: a capitalised word just before the name ("Met", "Today") used to hide it.
test("a prose name is removed even right after another capitalised word", () => {
  const out = deidentify("Met Sarah Mitchell in clinic. Today Avery Marlow in clinic. Called Gurpreet Sandhu re results. " +
    "Today Zenyra Vexwell returned. SEEN AVERY MARLOW TODAY.", extractIdentity(""), { today: TODAY }).text;
  for (const leak of ["Sarah", "Mitchell", "Avery", "Marlow", "Gurpreet", "Sandhu", "Zenyra", "Vexwell", "AVERY", "MARLOW"]) {
    assert.ok(!out.includes(leak), `${leak} | ${out}`);
  }
  for (const keep of ["Met [NAME] in clinic", "Today [NAME] in clinic", "Called [NAME] re results", "Today [NAME] returned"]) {
    assert.ok(out.includes(keep), `${keep} | ${out}`);
  }
});

// 2026-12-10: common nicknames and short given names were not on the list ("Saw Jake Peterson" stayed).
test("a nickname or short given name with a surname is removed with no label", () => {
  const out = deidentify("Saw Jake Peterson in clinic. Spoke with Mike Donovan. Mary Kowalski called back. " +
    "Met Bobby Tran today. Peter Novak in room 4.", extractIdentity(""), { today: TODAY }).text;
  for (const leak of ["Jake", "Peterson", "Mike", "Donovan", "Mary", "Kowalski", "Bobby", "Tran", "Peter", "Novak"]) {
    assert.ok(!out.includes(leak), `${leak} | ${out}`);
  }
  assert.ok(out.includes("in clinic") && out.includes("in room 4"), out);
});

test("nicknames that are everyday words do not eat clinical phrases", () => {
  const text = "Mark Site before biopsy. Grace Period for refill. Ray Therapy planned. Frank Hematuria noted. " +
    "Rose Bengal stain. Art Line placed. Gray Matter changes. Will Start FOLFOX. Gene Fusion detected. Gene Panel sent.";
  assert.equal(deidentify(text, extractIdentity(""), { today: TODAY }).text, text);
});

test("eponyms, staging systems and clinicians in prose stay", () => {
  const text = "Wilson Disease excluded. Barrett Esophagus on scope. Ann Arbor stage IIA. Ewing Sarcoma family. " +
    "Mallory Weiss tear. Gail Model risk 2%. Lauren Classification intestinal. Will Start FOLFOX. " +
    "Stevens Johnson reaction. Discussed with Dr. Sarah Jones. Attending: Michael Chen. Note by Priya Shah, NP.";
  const out = deidentify(text, extractIdentity(""), { today: TODAY }).text;
  assert.equal(out, text);
});

test("a prose name the user marked 'Not a name' stays", () => {
  const id = { ...extractIdentity(""), ignored: ["avery", "marlow"] };
  const out = deidentify("Avery Marlow returned.", id, { today: TODAY }).text;
  assert.equal(out, "Avery Marlow returned.");
});

// Option B (2026-12-09): stored text is already cleaned and gets cleaned again as new captures arrive.
test("cleaning already-cleaned text changes nothing", () => {
  const id = mergeIdentity(extractIdentity(CERNER_BANNER), extractIdentity(CONSULT));
  const text = CERNER_BANNER + "\n" + CONSULT + "\nAge: 93. She is a 91-year-old. PO Box 314. Avery Marlow, wife Maria.";
  const once = deidentify(text, id, { today: TODAY }).text;
  assert.equal(deidentify(once, id, { today: TODAY }).text, once);
});

// Codex round 3, 2026-12-09.
test("an unknown name before a person verb is removed; clinical phrases before verbs stay", () => {
  const out = deidentify("Zenyra Vexwell returned for Hb 112. Bone Marrow was hypercellular. Final Diagnosis is pending. " +
    "Guardant Health reported KRAS G12C. Ann Arbor stage IIB was confirmed.", extractIdentity(""), { today: TODAY }).text;
  assert.ok(!out.includes("Zenyra") && !out.includes("Vexwell"), out);
  for (const k of ["Bone Marrow was hypercellular", "Final Diagnosis is pending", "Guardant Health reported", "Ann Arbor stage IIB"]) {
    assert.ok(out.includes(k), `${k} | ${out}`);
  }
});

test("a known surname written lowercase is removed before a person verb, not elsewhere", () => {
  const id = extractIdentity("Patient Name: Zorina Brown");
  const out = deidentify("brown returned today. brown stool noted.", id, { today: TODAY }).text;
  assert.equal(out, "[PATIENT] returned today. brown stool noted.");
});

test("tags are never rewritten, even when the patient's name is a tag word", () => {
  const id = extractIdentity("Patient Name: Avery Code\nEmail: a@example.test");
  const once = deidentify("Avery Code lives at V2S 1A1. Email a@example.test", id, { today: TODAY }).text;
  assert.equal(once, "[PATIENT] lives at [POSTAL CODE]. Email [EMAIL]");
});

// Found in the demo video build 2026-12-09: "Re: Marisol Quintero, DOB 14-Mar-1962" made "DOB" a name.
test("a label word after a name is not part of the name", () => {
  // OCR collapses the spaces of a banner: "QUINTERO, Marisol DOB: ..." on one line.
  const id = mergeIdentity(extractIdentity("Re: Marisol Quintero, DOB 14-Mar-1962, PHN 9123 456 798"),
    extractIdentity("Patient: QUINTERO, Marisol DOB: 14-Mar-1962 PHN: 9123 456 798"));
  assert.deepEqual(id.names.map((n) => [n.first, n.middle, n.last]), [["Marisol", "", "Quintero"]]);
  const out = deidentify("Patient: QUINTERO, Marisol DOB: 14-Mar-1962 PHN: 9123 456 798", id, { today: TODAY }).text;
  assert.equal(out, "Patient: [PATIENT] DOB: [DOB] PHN: [PHN]");
});
