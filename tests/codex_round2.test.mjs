// Second adversarial pass. Every person and chart below is fictional.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractIdentity, mergeIdentity, deidentify } from '../extension/deid.js';
import { decide } from '../extension/patients.js';

const TODAY = new Date(2026, 11, 9);
const clean = (input, identity = extractIdentity(input)) => deidentify(input, identity, { today: TODAY }).text;
function check(input, { gone = [], kept = [] }, identity) {
  const actual = clean(input, identity);
  for (const value of gone) assert.ok(!actual.includes(value),
    `Expected ${JSON.stringify(value)} removed. Input: ${JSON.stringify(input)} Actual: ${JSON.stringify(actual)}`);
  for (const value of kept) assert.ok(actual.includes(value),
    `Expected ${JSON.stringify(value)} kept. Input: ${JSON.stringify(input)} Actual: ${JSON.stringify(actual)}`);
}
function filing(patients, current, input, action, code = '') {
  const actual = decide(patients, current, extractIdentity(input));
  assert.equal(actual.action, action, `Input: ${JSON.stringify(input)} Actual: ${JSON.stringify(actual)}`);
  if (code) assert.equal(actual.code, code, `Input: ${JSON.stringify(input)} Actual: ${JSON.stringify(actual)}`);
}
const patient = (code, banner) => ({ code, identity: extractIdentity(banner) });

test('Epic banner retains test date and staging while removing identity', () => {
  const input = 'Epic Results Review\nPatient Name: Priya Sandhu  DOB: 11-Feb-1961  MRN: 7432109\nPET 2026-11-27: Ann Arbor stage IIB; SUVmax 12.4.';
  check(input, { gone: ['Priya Sandhu', '11-Feb-1961', '7432109'], kept: ['PET 2026-11-27', 'Ann Arbor stage IIB', 'SUVmax 12.4'] });
});
test('Cerner banner with comma, all caps and clinical date', () => {
  const input = 'SANDHU, PRIYA   DOB: 11-Feb-1961   PHN: 9123 456 798\nCT 2026-11-27: T3 N1 M0.';
  check(input, { gone: ['SANDHU', 'PRIYA', '11-Feb-1961', '9123 456 798'], kept: ['CT 2026-11-27', 'T3 N1 M0'] });
});
test('Meditech patient label in lowercase export', () => {
  const input = 'meditech discharge\npatient name: avery marlow\ndob: 1961-02-11\nHb 112; cisplatin day 1.';
  check(input, { gone: ['avery marlow', '1961-02-11'], kept: ['Hb 112', 'cisplatin day 1'] });
});
test('fax cover sheet removes patient line and fax number', () => {
  const input = 'FAX COVER\nRe: Fatima Al-Mansouri\nFax: (604) 555-0142\nAttached: pathology 2026-11-27.';
  check(input, { gone: ['Fatima Al-Mansouri', '(604) 555-0142'], kept: ['pathology 2026-11-27'] });
});
test('pathology specimen label with initial and surname', () => {
  const input = 'PATHOLOGY\nPatient Name: J. Qureshi\nSpecimen: colon biopsy 2026-10-06\nKi-67 40%.';
  check(input, { gone: ['J. Qureshi'], kept: ['colon biopsy 2026-10-06', 'Ki-67 40%'] });
});
test('lab report three-part Punjabi name', () => {
  const input = 'Patient Name: Gurpreet Kaur Gill\nCollected 2026-10-06\nHb 112 g/L; platelets 245.';
  check(input, { gone: ['Gurpreet Kaur Gill', 'Gill'], kept: ['Collected 2026-10-06', 'Hb 112 g/L', 'platelets 245'] });
});
test('imaging report Chinese name in prose', () => {
  const input = 'Mei Chen returned after CT on 2026-10-06. Lesion 3.1 cm, T2 N0.';
  check(input, { gone: ['Mei Chen'], kept: ['CT on 2026-10-06', 'Lesion 3.1 cm', 'T2 N0'] });
});
test('all-caps prose name without age or label', () => {
  const input = 'PRIYA SANDHU was referred for breast MRI on 2026-10-06. BI-RADS 5.';
  check(input, { gone: ['PRIYA SANDHU'], kept: ['breast MRI on 2026-10-06', 'BI-RADS 5'] });
});
test('OCR lowercase surname in otherwise labelled name', () => {
  const input = 'Patient Name: Priya sandhu\nANC 1.2 on 2026-10-06.';
  check(input, { gone: ['Priya sandhu'], kept: ['ANC 1.2 on 2026-10-06'] });
});
test('curly apostrophe surname in patient header', () => {
  const input = 'Patient Name: Amina O’Brien\nMRI 2026-10-06: no metastases.';
  check(input, { gone: ['Amina O’Brien'], kept: ['MRI 2026-10-06', 'no metastases'] });
});
test('hyphenated first name and accented surname in patient header', () => {
  const input = 'Patient Name: Anne-Marie Bérard\nLDH 280 on 2026-10-06.';
  check(input, { gone: ['Anne-Marie Bérard'], kept: ['LDH 280 on 2026-10-06'] });
});
test('Arabic family name with hyphen in prose', () => {
  const input = 'Fatima Al-Mansouri completed cycle 3 on 2026-10-06. CA-125 31.';
  check(input, { gone: ['Fatima Al-Mansouri'], kept: ['cycle 3 on 2026-10-06', 'CA-125 31'] });
});
test('DOB with dots in pathology requisition', () => {
  const input = 'Patient Name: Avery Marlow\nDate of Birth: 1961.02.11\nBiopsy: 2026-10-06; ER 95%.';
  check(input, { gone: ['Avery Marlow', '1961.02.11'], kept: ['Biopsy: 2026-10-06', 'ER 95%'] });
});
test('DOB OCR O for zero', () => {
  const input = 'DOB: 1961-O2-11\nCT 2026-10-06: stable disease.';
  check(input, { gone: ['1961-O2-11'], kept: ['CT 2026-10-06', 'stable disease'] });
});
test('MRN containing internal letters', () => {
  const input = 'MRN: A12B3456\nCreatinine 89 umol/L on 2026-10-06.';
  check(input, { gone: ['A12B3456'], kept: ['Creatinine 89 umol/L', '2026-10-06'] });
});
test('OHIP number with OCR O inside digits', () => {
  const input = 'Ontario Health Card: 1234 56O 890 AB\nHbA1c 6.7%.';
  check(input, { gone: ['1234 56O 890 AB'], kept: ['HbA1c 6.7%'] });
});
test('Alberta ULI with OCR I for leading one', () => {
  const input = 'ULI: I234567890\nSodium 138 mmol/L.';
  check(input, { gone: ['I234567890'], kept: ['Sodium 138 mmol/L'] });
});
test('local seven-digit phone on fax cover', () => {
  const input = 'Patient phone: 555-0142\nFax cover: CBC 2026-10-06.';
  check(input, { gone: ['555-0142'], kept: ['CBC 2026-10-06'] });
});
test('email in angle brackets after patient name', () => {
  const input = 'Patient: Amina Qureshi <amina.qureshi@example.test>\nCEA 45 ng/mL.';
  check(input, { gone: ['Amina Qureshi', 'amina.qureshi@example.test'], kept: ['CEA 45 ng/mL'] });
});
test('unlabelled PO Box address', () => {
  const input = 'Mail results to PO Box 314, Vancouver BC V5K 1A1. CT 2026-10-06.';
  check(input, { gone: ['PO Box 314', 'V5K 1A1'], kept: ['CT 2026-10-06'] });
});
test('lab accession is retained beside patient MRN', () => {
  const input = 'MRN: 7000456\nAccession 2123456780\nTroponin 18 ng/L.';
  check(input, { gone: ['7000456'], kept: ['Accession 2123456780', 'Troponin 18 ng/L'] });
});
test('Jackson Pratt drain remains clinical language', () => {
  const input = 'Jackson Pratt drain output 25 mL on 2026-10-06.';
  check(input, { kept: ['Jackson Pratt drain', '25 mL', '2026-10-06'] });
});
test('Thomas splint remains clinical language', () => {
  const input = 'Thomas Splint applied after femoral fracture; alignment improved.';
  check(input, { kept: ['Thomas Splint', 'femoral fracture'] });
});
test('patient surname Wilson must not erase Wilson disease', () => {
  const input = 'Patient Name: Avery Wilson\nWilson disease was excluded; ceruloplasmin 0.25 g/L.';
  check(input, { gone: ['Avery Wilson'], kept: ['Wilson disease', 'ceruloplasmin 0.25 g/L'] });
});
test('specimen name is anatomy, not a patient name', () => {
  const input = 'Specimen Name: Left Breast\nInvasive ductal carcinoma, grade 2; ER 95%.';
  check(input, { kept: ['Left Breast', 'Invasive ductal carcinoma', 'ER 95%'] });
});
test('address field must not consume a lab result on the same line', () => {
  const input = 'Address: 12 Oak Street, Vancouver BC V5K 1A1; Hb 112 g/L.';
  check(input, { gone: ['12 Oak Street', 'V5K 1A1'], kept: ['Hb 112 g/L'] });
});
test('drug names and title-case report headings remain', () => {
  const input = 'Medication History\nTamoxifen 20 mg daily; Wilson disease; Ann Arbor stage IIIA.\nDr. Nadia Vale signed.';
  check(input, { kept: ['Medication History', 'Tamoxifen 20 mg', 'Wilson disease', 'Ann Arbor stage IIIA', 'Dr. Nadia Vale'] });
});
test('new labelled patient name without identifiers must not file under current patient', () => {
  const a = patient('PT-AAAA', 'Patient Name: Avery Marlow');
  filing([a], a.code, 'Patient Name: Priya Sandhu\nHb 112.', 'new');
});
test('different patient DOB must not override matching stored PHN', () => {
  const a = patient('PT-AAAA', 'Patient Name: Avery Marlow  DOB: 1961-02-11  PHN: 9123456798');
  const b = patient('PT-BBBB', 'Patient Name: Priya Sandhu  DOB: 1970-03-14  PHN: 9234567890');
  filing([a, b], a.code, 'Patient Name: Priya Sandhu  DOB: 1988-04-15  PHN: 9234567890\nHb 112.', 'new');
});
test('name and DOB matching another stored patient should switch without strong ID', () => {
  const a = patient('PT-AAAA', 'Patient Name: Avery Marlow  DOB: 1961-02-11');
  const b = patient('PT-BBBB', 'Patient Name: Priya Sandhu  DOB: 1970-03-14');
  filing([a, b], a.code, 'Patient Name: Priya Sandhu  DOB: 1970-03-14\nHb 112.', 'switch', b.code);
});
test('merged identity removes a second email and address but keeps pathology', () => {
  const id = mergeIdentity(extractIdentity('Patient Name: Amina Qureshi\nEmail: amina.one@example.test'),
    extractIdentity('Address: 12 Oak Street\nEmail: amina.two@example.test'));
  const input = 'Amina Qureshi\namina.two@example.test\n12 Oak Street\nPathology 2026-10-06: Ki-67 40%.';
  check(input, { gone: ['Amina Qureshi', 'amina.two@example.test', '12 Oak Street'], kept: ['Pathology 2026-10-06', 'Ki-67 40%'] }, id);
});
