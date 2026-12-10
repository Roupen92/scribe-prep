// Whole made-up documents in the shapes doctors actually copy: fax referral, pathology table, lab report,
// imaging, US chart, Ontario chart, noisy OCR. Requirement (Roupen 2026-12-09): name, DOB, MRN, PHN and the
// like ALWAYS go; clinical dates, results and clinicians stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractIdentity, deidentify } from "../extension/deid.js";

const TODAY = new Date(2026, 11, 9);
const clean = (text) => deidentify(text, extractIdentity(text), { today: TODAY, code: "PT-TEST" }).text;

function check(name, text, leaks, keeps) {
  test(name, () => {
    const out = clean(text);
    const leaked = leaks.filter((l) => out.toLowerCase().includes(l.toLowerCase()));
    const lost = keeps.filter((k) => !out.includes(k));
    assert.deepEqual({ leaked, lost }, { leaked: [], lost: [] }, out);
  });
}

check("fax referral letter from a family doctor", `Fakewood Family Practice
123 Clinic Road, Abbotsford BC V2S 3N5  Tel 604-555-0100  Fax 604-555-0101

November 30, 2026
Dear Dr. Odabashian,
Re: Jane Fakename   DOB: 1955/07/23   PHN: 9234 567 002

Thank you for seeing Jane, a 71-year-old woman with a new pancreatic mass on CT of 2026-11-25.
Her husband Robert Fakename is her main support. CA 19-9 was 812 on 2026-11-26.
Sincerely, Dr. Karen Lee, MD`,
["Fakename", "Jane", "Robert", "1955", "9234", "567 002"],
["Dear Dr. Odabashian", "pancreatic mass on CT of 2026-11-25", "CA 19-9 was 812 on 2026-11-26", "Dr. Karen Lee", "November 30, 2026"]);

check("pathology report with each label on the line above its value", `SURGICAL PATHOLOGY REPORT
Patient Name
FAKENAME, JANE M
Date of Birth
23-Jul-1955
MRN
AB1234567
Accession #
VH26-00456
Final diagnosis: Adenocarcinoma, pancreas, ductal type. Collected 2026-11-20.`,
["FAKENAME", "JANE", "23-Jul-1955", "AB1234567"],
["VH26-00456", "Adenocarcinoma, pancreas, ductal type", "Collected 2026-11-20"]);

check("lab report header without spaces after commas", `FAKENAME,JANE  F  71Y  DOB:23/07/1955  PHN:9234567002
Collected: 2026-12-01 08:15
Hemoglobin 98 g/L (120-160)   Platelets 145 x10^9/L   Creatinine 88 umol/L`,
["FAKENAME", "JANE", "23/07/1955", "9234567002"],
["Collected: 2026-12-01 08:15", "Hemoglobin 98 g/L (120-160)", "Creatinine 88 umol/L"]);

check("imaging report with pipes", `Name: Jane Fakename | MRN: AB1234567 | DOB: Jul 23, 1955 | Exam date: 2026-11-30
CT CHEST, ABDOMEN AND PELVIS WITH CONTRAST
Impression: 3.1 cm pancreatic head mass. No liver metastases.`,
["Fakename", "Jane", "AB1234567", "Jul 23, 1955"],
["Exam date: 2026-11-30", "CT CHEST, ABDOMEN AND PELVIS WITH CONTRAST", "3.1 cm pancreatic head mass"]);

check("US chart with SSN, middle initial and phone extension", `Patient: John Q. Sample   DOB: 04/15/1950   MRN: 00123456
SSN: 123-45-6789   Phone: (555) 123-4567 ext 22   Email: jsample@example.org
John has stage IV NSCLC, EGFR exon 19 deletion, on osimertinib since 2026-03-01.`,
["Sample", "John", "04/15/1950", "00123456", "123-45-6789", "123-4567", "jsample"],
["stage IV NSCLC, EGFR exon 19 deletion", "osimertinib since 2026-03-01"]);

check("Ontario health card with version code", `Patient: FAKENAME, Jane   DOB: 1955-07-23
OHIP: 1234-567-890-AB   Health card version AB
Referred for adjuvant chemotherapy after Whipple on 2026-10-02.`,
["FAKENAME", "Jane", "1234-567-890", "1955-07-23"],
["adjuvant chemotherapy after Whipple on 2026-10-02"]);

check("noisy OCR: no spaces after labels", `Patient:FAKENAME,Jane DOB:23-Jul-1955 PHN:9234 567 002 MRN:AB1234567
Jane reports weight loss of 6 kg.`,
["FAKENAME", "Jane", "23-Jul-1955", "9234", "AB1234567"],
["weight loss of 6 kg"]);

check("names with apostrophes, hyphens and accents", `Patient Name: Siobhán O'Brien-Fakeley   DOB: 1960-01-31
Ms. O'Brien-Fakeley is a 66-year-old woman. Siobhán's daughter Zoë attends.`,
["O'Brien", "Fakeley", "Siobh", "Zoë"],
["66-year-old woman"]);

check("first name that is also a month or a word", `Patient: May Fakename   DOB: 1950-05-05
May Fakename started FOLFIRINOX in May 2026. Next scan in June. She may need a dose reduction.`,
["Fakename", "May Fakename"],
["in May 2026", "Next scan in June", "She may need a dose reduction"]);

check("ambiguous day/month date of birth is still removed", `Patient: Sam Notreal   DOB: 11/02/1961
Seen 2026-12-01 for follow-up.`,
["11/02/1961", "Notreal"], ["Seen 2026-12-01 for follow-up."]);
