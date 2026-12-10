// Temporary read-only adversarial runner. All names and chart details are fictional.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractIdentity, mergeIdentity, deidentify, parseDate } from '../extension/deid.js';
import { decide } from '../extension/patients.js';
const TODAY = new Date(2026, 11, 9);
const clean = (text, id = extractIdentity(text)) => deidentify(text, id, { today: TODAY }).text;
const gone = (text, value) => assert.ok(!text.includes(value), `Leaked ${JSON.stringify(value)}: ${text}`);
const kept = (text, value) => assert.ok(text.includes(value), `Lost ${JSON.stringify(value)}: ${text}`);

test('name below Patient Name label: Avery Marlow', () => {
  const out = clean('Patient Name:\nAvery Marlow\nHb 112'); gone(out, 'Avery Marlow'); kept(out, 'Hb 112');
});
test('two-column table patient: Casey Wren', () => {
  const out = clean('Patient | Casey Wren\nDOB | 11-Feb-1961\nCEA | 45'); gone(out, 'Casey Wren'); kept(out, 'CEA | 45');
});
test('comma-free PowerChart banner: MARLOW Avery', () => {
  const out = clean('MARLOW Avery   DOB: 11-Feb-1961   MRN: 7000123\nCT on 2026-12-01'); gone(out, 'MARLOW'); gone(out, 'Avery'); kept(out, 'CT on 2026-12-01');
});
test('apostrophe and hyphen in patient name: Tessa O\u0027Brien-Smith', () => {
  const out = clean("Patient Name: Tessa O'Brien-Smith\nDr. Vale reviewed Hb 112."); gone(out, "O'Brien-Smith"); gone(out, 'Tessa'); kept(out, 'Dr. Vale'); kept(out, 'Hb 112');
});
test('accented patient name: José Álvarez', () => {
  const out = clean('Patient Name: José Álvarez\nHb 112'); gone(out, 'José'); gone(out, 'Álvarez'); kept(out, 'Hb 112');
});
test('all-caps narrative: CASEY WREN IS A 65-YEAR-OLD PATIENT', () => {
  const out = clean('CASEY WREN IS A 65-YEAR-OLD PATIENT. Hb 112.'); gone(out, 'CASEY WREN'); kept(out, 'Hb 112');
});
test('ordinary narrative only: Avery Marlow returned', () => {
  const out = clean('Avery Marlow returned for chemotherapy. Hb 112.'); gone(out, 'Avery Marlow'); kept(out, 'chemotherapy');
});
test('known name in later capture: Avery Marlow', () => {
  const id = extractIdentity('Patient Name: Avery Marlow   DOB: 11-Feb-1961'); const out = clean('Avery Marlow returned. CT on 2026-12-01.', id); gone(out, 'Avery Marlow'); kept(out, 'CT on 2026-12-01');
});
test('clinical month May remains when patient is May Rowan', () => {
  const id = extractIdentity('Patient Name: May Rowan   DOB: 1961-02-11'); const out = clean('May 12, 2026: biopsy. May Rowan attended.', id); kept(out, 'May 12, 2026: biopsy'); gone(out, 'May Rowan');
});
test('Dr. Rowan remains when patient surname is Rowan', () => {
  const id = extractIdentity('Patient Name: Avery Rowan'); const out = clean("Dr. Rowan reviewed Avery Rowan's CT.", id); kept(out, 'Dr. Rowan'); gone(out, 'Avery Rowan');
});
test('attending VALE, Tessa in banner remains a clinician', () => {
  const out = clean('Attending: VALE, Tessa   MRN: 7000123\nPatient Name: Avery Marlow\nHb 112'); kept(out, 'VALE, Tessa'); gone(out, 'Avery Marlow'); kept(out, 'Hb 112');
});
test('ambiguous DOB 11/02/1961 is removed without guessing', () => {
  const out = clean('DOB: 11/02/1961\nCT: 2026-12-01'); gone(out, '11/02/1961'); kept(out, 'CT: 2026-12-01'); assert.equal(parseDate('11/02/1961'), '');
});
// Overruled 2026-12-09: a date equal to the DOB is removed everywhere. A clinical event on the day of birth is
// near impossible, and an unlabelled DOB (banner, header) is common. Leaking the DOB is the worse error.
test('a date equal to the DOB is removed even on a clinical line', () => {
  const out = clean('DOB: 1961-02-11\nBiopsy on 1961-02-11 showed lymphoma.'); gone(out, '1961-02-11'); kept(out, 'showed lymphoma.');
});
test('OCR O for zero in PHN 9O23 456 798', () => {
  const out = clean('PHN: 9O23 456 798\nHb 112'); gone(out, '9O23 456 798'); kept(out, 'Hb 112');
});
test('Ontario OHIP 1234 567 890 AB includes version code', () => {
  const out = clean('OHIP: 1234 567 890 AB\nHb 112'); gone(out, '1234 567 890'); gone(out, 'AB'); kept(out, 'Hb 112');
});
test('Alberta ULI 123-456-789 is removed; labs remain', () => {
  const out = clean('ULI: 123-456-789\nHb 112, platelets 245'); gone(out, '123-456-789'); kept(out, 'Hb 112, platelets 245');
});
test('US SSN 123-45-6789 is removed', () => {
  const out = clean('SSN: 123-45-6789\nHb 112'); gone(out, '123-45-6789'); kept(out, 'Hb 112');
});
test('US MRN AB-123-4567 is removed', () => {
  const out = clean('MRN: AB-123-4567\nHb 112'); gone(out, 'AB-123-4567'); kept(out, 'Hb 112');
});
test('patient phone extension 456 is removed', () => {
  const out = clean('Patient phone: (604) 555-0123 ext. 456\nHb 112'); gone(out, '555-0123'); gone(out, '456'); kept(out, 'Hb 112');
});
test('all-caps unit address and lower-case postal code removed', () => {
  const out = clean('Lives at UNIT 5, 12 OAK ST, v2s 1a1. Hb 112.'); gone(out, 'UNIT 5, 12 OAK ST'); gone(out, 'v2s 1a1'); kept(out, 'Hb 112');
});
test('address label does not swallow Hb 112 or CEA 45', () => {
  const out = clean('Address: 12 Oak Street   Hb 112   CEA 45'); gone(out, '12 Oak Street'); kept(out, 'Hb 112'); kept(out, 'CEA 45');
});
test('age 94 becomes 90+; Hb stays', () => {
  const out = clean('Patient Name: Tessa Marlow\nAge: 94\nHb 112'); gone(out, '94'); kept(out, 'Age: 90+'); kept(out, 'Hb 112');
});
test('name-only capture for earlier Avery Marlow switches patient', () => {
  const a = {code:'PT-AAAA', identity: extractIdentity('Patient Name: Avery Marlow')}; const b = {code:'PT-BBBB', identity: extractIdentity('Patient Name: Casey Wren')}; const d = decide([a,b], b.code, extractIdentity('Re: Avery Marlow\nHb 112')); assert.equal(d.action, 'switch', JSON.stringify(d)); assert.equal(d.code, a.code);
});
test('same patient with new MRN stays when name and DOB match', () => {
  const a = {code:'PT-AAAA', identity: extractIdentity('Patient Name: Avery Marlow   DOB: 11-Feb-1961   MRN: 7000123')}; const d = decide([a], a.code, extractIdentity('Patient Name: Avery Marlow   DOB: 11-Feb-1961   MRN: 8000456')); assert.equal(d.action, 'current', JSON.stringify(d));
});
test('capture with two patients strong IDs is not silently assigned', () => {
  const a = {code:'PT-AAAA', identity: extractIdentity('Patient Name: Avery Marlow   PHN: 9123456798')}; const b = {code:'PT-BBBB', identity: extractIdentity('Patient Name: Casey Wren   MRN: 7000456')}; const d = decide([a,b], a.code, extractIdentity('PHN: 9123456798\nMRN: 7000456\nHb 112')); assert.equal(d.action, 'new', JSON.stringify(d));
});
test('merged name, PHN and MRN are redacted together', () => {
  const id = mergeIdentity(extractIdentity("Patient Name: Tessa O'Brien-Smith"), extractIdentity('PHN: 9123456798\nMRN: 7000123')); const out = clean("Tessa O'Brien-Smith, PHN 9123 456 798, MRN 7000123. Hb 112.", id); gone(out, "O'Brien-Smith"); gone(out, '9123 456 798'); gone(out, '7000123'); kept(out, 'Hb 112');
});
test('OCR 1/l in labelled PHN 9l23 456 798 does not expose number', () => {
  const out = clean('PHN: 9l23 456 798\nHb 112'); gone(out, '9l23 456 798'); kept(out, 'Hb 112');
});
test('contiguous 10-digit phone 6045550123 is removed', () => {
  const out = clean('Phone: 6045550123\nHb 112'); gone(out, '6045550123'); kept(out, 'Hb 112');
});
test('a clinically meaningful 10-digit accession remains', () => {
  const out = clean('Accession 2123456780. Hb 112.'); kept(out, 'Accession 2123456780'); kept(out, 'Hb 112');
});
test('multiple captures preserve all patient name variants', () => {
  const id = mergeIdentity(extractIdentity('Patient Name: Tessa O\u0027Brien-Smith'), extractIdentity('Patient Name: Tessa Smith-Jones')); const out = clean('Tessa O\u0027Brien-Smith / Tessa Smith-Jones\nHb 112', id); gone(out, 'O\u0027Brien-Smith'); gone(out, 'Smith-Jones'); kept(out, 'Hb 112');
});
