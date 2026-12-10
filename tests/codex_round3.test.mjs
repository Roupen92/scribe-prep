// Third adversarial pass. All people, identifiers, and chart entries are fictional.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { extractIdentity, deidentify } from '../extension/deid.js';

const TODAY = new Date(2026, 11, 9);
const clean = (input, id = extractIdentity(input)) => deidentify(input, id, { today: TODAY }).text;
function check(input, actual, { gone = [], kept = [] }) {
  for (const value of gone) assert.ok(!actual.includes(value),
    `Expected ${JSON.stringify(value)} removed. Input: ${JSON.stringify(input)} Actual: ${JSON.stringify(actual)}`);
  for (const value of kept) assert.ok(actual.includes(value),
    `Expected ${JSON.stringify(value)} kept. Input: ${JSON.stringify(input)} Actual: ${JSON.stringify(actual)}`);
}

// Exercise background.addCapture with a memory-only stand-in for Chrome's session storage.
// No real clipboard, browser profile, or patient data is used.
const values = new Map();
const session = {
  async get(keys) {
    const wanted = typeof keys === 'string' ? [keys] : keys;
    return Object.fromEntries(wanted.filter((key) => values.has(key)).map((key) => [key, values.get(key)]));
  },
  async set(entries) { for (const [key, value] of Object.entries(entries)) values.set(key, value); },
  async clear() { values.clear(); },
};
let listener;
globalThis.crypto ||= webcrypto;
globalThis.indexedDB = {
  deleteDatabase() {
    const request = {};
    queueMicrotask(() => request.onsuccess?.());
    return request;
  },
};
globalThis.chrome = {
  storage: { session, local: { async clear() {} } },
  sidePanel: { setPanelBehavior: async () => {} },
  alarms: { create() {}, onAlarm: { addListener() {} } },
  offscreen: { hasDocument: async () => false },
  runtime: {
    id: 'fictional-test-extension',
    getURL: (path) => `chrome-extension://fictional-test-extension/${path}`,
    onStartup: { addListener() {} },
    onMessage: { addListener(fn) { listener = fn; } },
    sendMessage: async () => {},
  },
};
await import('../extension/background.js');
const records = async () => Object.values((await session.get('patients')).patients || {});
async function reset() { await session.clear(); }
async function add(input, kind = 'text') { await globalThis.__scribePrepTest.add(kind, input); return (await records())[0]; }
function message(type, extras = {}) {
  return new Promise((resolve) => listener({ type, ...extras },
    { id: chrome.runtime.id, url: chrome.runtime.getURL('panel.html') }, resolve));
}

test('capture stores cleaned text and only an image kind, not screenshot bytes', async () => {
  await reset();
  const text = 'Patient Name: Zorina Quill\nDOB: 1961-02-11\nHb 112';
  await add(text);
  const imageOcr = 'PHN: 9123456798\nPET 2026-11-27: Ann Arbor stage IIB.';
  const patient = await add(imageOcr, 'image');
  assert.equal(patient.items.length, 2);
  assert.equal(patient.items[1].kind, 'image');
  check(text, patient.items[0].text, { gone: ['Zorina Quill', '1961-02-11'], kept: ['Hb 112'] });
  check(imageOcr, patient.items[1].text, { gone: ['9123456798'], kept: ['PET 2026-11-27', 'Ann Arbor stage IIB'] });
  assert.equal(Object.keys(patient.items[1]).sort().join(','), 'at,id,identity,kind,text');
});

test('ordinary cleaned tags survive another capture and state re-cleaning', async () => {
  await reset();
  const first = 'Patient Name: Zorina Quill\nDOB: 1961-02-11\nPHN: 9123456798\nEmail: zorina@example.test\nHb 112';
  await add(first);
  const before = (await records())[0].items[0].text;
  await add('CT 2026-11-27: T3 N1 M0.');
  const after = (await records())[0].items[0].text;
  assert.equal(after, before, `Input: ${JSON.stringify(first)} Actual: ${JSON.stringify(after)}`);
  check(first, after, { kept: ['[PATIENT]', '[DOB]', '[PHN]', '[EMAIL]', 'Hb 112'] });
  const state = await message('get-state');
  check(first, state.current.text, { kept: ['[PATIENT]', '[DOB]', 'CT 2026-11-27', 'T3 N1 M0'] });
});

test('an uncommon unlabelled name is cleaned before the first session write', async () => {
  await reset();
  const input = 'Zenyra Vexwell returned for Hb 112 on 2026-11-27.';
  const patient = await add(input);
  check(input, patient.items[0].text, { gone: ['Zenyra Vexwell'], kept: ['Hb 112', '2026-11-27'] });
});

test('a name learned later re-cleans an earlier capitalized mention', async () => {
  await reset();
  const first = 'Zenyra Vexwell returned for Hb 112 on 2026-11-27.';
  await add(first);
  await add('Patient Name: Zenyra Vexwell\nDOB: 1961-02-11');
  const patient = (await records())[0];
  check(first, patient.items[0].text, { gone: ['Zenyra Vexwell'], kept: ['Hb 112', '2026-11-27'] });
  assert.equal(patient.identity.names[0].first, 'Zenyra');
});

test('a name learned later re-cleans an earlier lowercase full name', async () => {
  await reset();
  const first = 'zorina quill returned for Hb 112 on 2026-11-27.';
  await add(first);
  await add('Patient Name: Zorina Quill\nDOB: 1961-02-11');
  const patient = (await records())[0];
  check(first, patient.items[0].text, { gone: ['zorina quill'], kept: ['Hb 112', '2026-11-27'] });
});

test('a name learned later re-cleans an earlier lowercase surname alone', async () => {
  await reset();
  const first = 'quill returned for Hb 112 on 2026-11-27.';
  await add(first);
  await add('Patient Name: Zorina Quill\nDOB: 1961-02-11');
  const patient = (await records())[0];
  check(first, patient.items[0].text, { gone: ['quill'], kept: ['Hb 112', '2026-11-27'] });
});

test('identity from separate captures merges without losing clinical content', async () => {
  await reset();
  await add('Patient Name: Zorina Quill\nCT 2026-11-27: T3 N1 M0.');
  await add('DOB: 1961-02-11\nMRN: 7000123\nHb 112 g/L.');
  const patient = (await records())[0];
  assert.equal((await records()).length, 1);
  assert.equal(patient.identity.names[0].last, 'Quill');
  assert.equal(patient.identity.dob, '1961-02-11');
  assert.deepEqual(patient.identity.mrn, ['7000123']);
  check('combined captures', patient.items.map((item) => item.text).join('\n'),
    { gone: ['Zorina Quill', '1961-02-11', '7000123'], kept: ['CT 2026-11-27', 'T3 N1 M0', 'Hb 112 g/L'] });
});

test('Not a name cannot restore a previously cleaned false positive', async () => {
  await reset();
  await add('Name: Jackson Pratt\nDrain output 25 mL.');
  const patient = (await records())[0];
  await message('keep-text', { code: patient.code, texts: ['Jackson', 'Pratt'] });
  const after = (await records())[0].items[0].text;
  assert.ok(after.includes('[PATIENT]'), `Input: "Name: Jackson Pratt" Actual: ${JSON.stringify(after)}`);
});

test('Not a name preserves the eponym starting with the next capture', async () => {
  await reset();
  await add('Name: Jackson Pratt\nDrain output 25 mL.');
  const patient = (await records())[0];
  await message('keep-text', { code: patient.code, texts: ['Jackson', 'Pratt'] });
  const next = 'Jackson Pratt drain output 30 mL on 2026-11-27.';
  await add(next);
  const after = (await records())[0];
  assert.ok(after.items[0].text.includes('[PATIENT]'));
  check(next, after.items[1].text, { kept: ['Jackson Pratt drain', '30 mL', '2026-11-27'] });
});

test('a manual hide equal to a tag does not mangle tags on a second clean', () => {
  const input = 'Patient Name: Zorina Quill\nMRN: 7000123\nHb 112';
  const identity = extractIdentity(input);
  identity.extra.push('PATIENT');
  const once = clean(input, identity);
  const twice = clean(once, identity);
  assert.equal(twice, once, `Input: ${JSON.stringify(input)} First: ${JSON.stringify(once)} Actual: ${JSON.stringify(twice)}`);
});

test('two-digit-year DOB is removed while the test date remains', () => {
  const input = 'DOB: 11-Feb-61\nBiopsy 2026-11-27: ER 95%.';
  check(input, clean(input), { gone: ['11-Feb-61'], kept: ['Biopsy 2026-11-27', 'ER 95%'] });
});

test('space-delimited SSN is removed while labs remain', () => {
  const input = 'SSN: 123 45 6789\nSodium 138 mmol/L.';
  check(input, clean(input), { gone: ['123 45 6789'], kept: ['Sodium 138 mmol/L'] });
});

test('lowercase OHIP label and version code are removed', () => {
  const input = 'ohip: 1234 567 890 ab\nHbA1c 6.7%.';
  check(input, clean(input), { gone: ['1234 567 890 ab'], kept: ['HbA1c 6.7%'] });
});

test('clinician, eponym, treatment date, and staging survive cleaning', () => {
  const input = 'Patient Name: Zorina Wilson\nDr. Wilson reviewed Wilson disease and Ann Arbor stage IIB on 2026-11-27.';
  check(input, clean(input), { gone: ['Zorina Wilson'], kept: ['Dr. Wilson', 'Wilson disease', 'Ann Arbor stage IIB', '2026-11-27'] });
});
