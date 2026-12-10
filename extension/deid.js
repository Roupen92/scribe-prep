import { FIRST_NAMES } from "./names.js";
import { ENGLISH_WORDS } from "./words.js";
// De-identification engine. Pure functions, no browser APIs, so it runs (and is tested) anywhere.
//
// Two layers:
// 1. The patient's own identity is read from labels the chart prints (Name:, DOB:, PHN:, MRN:, the
//    "LAST, First" banner, "X is a 65-year-old"). Every later mention of those exact values is removed
//    in every capture, even where no label is next to it.
// 2. Generic patterns catch what has a shape: phone, email, postal code, street address, valid BC PHN,
//    titled names (Mr./Mrs.), named relatives, ages over 89.
// Dates stay (Roupen 2026-12-09: test and treatment dates are clinical); only the date of birth goes.
// Clinicians' names stay (Dr. X): they are not the patient's identity and the scribe needs them.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December"];
const NAME = "\\p{Lu}[\\p{L}'’-]+";            // Siobhán, O'Brien-Fakeley, Zoë
const INITIAL = "\\p{Lu}\\.?";
const NOT_A_NAME = new Set(["he", "she", "they", "this", "that", "patient", "pt", "the", "who", "it", "our", "your",
  "client", "man", "woman", "gentleman", "lady", "mr", "mrs", "ms", "miss", "dr", "she's", "he's", "today", "here",
  "there", "which", "male", "female", "boy", "girl", "child", "baby", "infant", "resident", "veteran"]);

const TAGS = ["PATIENT", "NAME", "DOB", "PHN", "MRN", "SSN", "PHONE", "EMAIL", "ADDRESS", "POSTAL CODE", "HIDDEN"];
const SSN = /(?<!\d)\d{3}-\d{2}-\d{4}(?!\d)/g;
const SSN_LABELLED = /\b(SSN|Social Security(?: Number| No\.?| #)?)(\s*[:#]?\s*)\d{3}[ .-]?\d{2}[ .-]?\d{4}(?!\d)/gi;
const MONTH_WORDS = new Set([...MONTH_NAMES.map((m) => m.toLowerCase()), ...MONTHS]);

export function emptyIdentity() {
  return { names: [], dob: "", dobRaw: [], phn: [], mrn: [], phones: [], emails: [], addresses: [], sex: "",
    idRaw: [], extra: [], ignored: [] };
}

// ---------------------------------------------------------------- dates
export function parseDate(s) {
  s = (s || "").trim();
  let m;
  const out = (y, mo, d) => {
    const dt = new Date(Date.UTC(+y, mo - 1, +d));
    if (dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== +d) return "";
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };
  const mon = (w) => MONTHS.indexOf(w.slice(0, 3).toLowerCase()) + 1;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) return out(m[1], +m[2], m[3]);
  if ((m = s.match(/^(\d{1,2})[-/ ]([A-Za-z]{3,9})\.?[-/ ](\d{4})$/)) && mon(m[2])) return out(m[3], mon(m[2]), m[1]);
  if ((m = s.match(/^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/)) && mon(m[1])) return out(m[3], mon(m[1]), m[2]);
  if ((m = s.match(/^(\d{4})[-/ ]([A-Za-z]{3,9})[-/ ](\d{1,2})$/)) && mon(m[2])) return out(m[1], mon(m[2]), m[3]);
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) {
    const a = +m[1], b = +m[2];
    if (a > 12 && b <= 12) return out(m[3], b, a);      // day first
    if (b > 12 && a <= 12) return out(m[3], a, b);      // month first
    return "";                                            // 02/11/1961: ambiguous, don't guess
  }
  return "";
}

function dateVariants(iso) {
  const [y, mo, d] = iso.split("-").map(Number);
  const mm = String(mo).padStart(2, "0"), dd = String(d).padStart(2, "0");
  const Mon = MONTH_NAMES[mo - 1].slice(0, 3), Month = MONTH_NAMES[mo - 1];
  const days = [dd, String(d)], months = [mm, String(mo)];
  const v = new Set();
  for (const D of days) {
    for (const M of months) {
      v.add(`${y}-${M}-${D}`); v.add(`${y}/${M}/${D}`); v.add(`${D}/${M}/${y}`); v.add(`${M}/${D}/${y}`);
      v.add(`${D}-${M}-${y}`); v.add(`${M}-${D}-${y}`); v.add(`${D}.${M}.${y}`); v.add(`${y}.${M}.${D}`);
    }
    for (const N of [Mon, Month]) {
      v.add(`${D}-${N}-${y}`); v.add(`${D}/${N}/${y}`); v.add(`${D} ${N} ${y}`); v.add(`${N} ${D}, ${y}`);
      v.add(`${N} ${D} ${y}`); v.add(`${y}-${N}-${D}`); v.add(`${N}. ${D}, ${y}`);
    }
  }
  return [...v];
}

function ageOn(iso, today) {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d)) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

// ---------------------------------------------------------------- identifiers
export function phnIsValid(phn) {
  if (!/^9\d{9}$/.test(phn || "")) return false;
  const w = [2, 4, 8, 5, 10, 9, 7, 3];
  let total = 0;
  for (let i = 0; i < 8; i++) total += (Number(phn[i + 1]) * w[i]) % 11;
  const check = 11 - (total % 11);
  return check < 10 && check === Number(phn[9]);
}

const VALUE_END = "(?=\\s{2,}|\\s*\\||\\s*$|\\s*\\n)";
const LABEL = {
  dob: new RegExp(String.raw`(?:\bDOB\b|\bD\.O\.B\.?|\bDate of birth\b|\bBirth ?date\b|\bBorn\b)\s*[:#]?\s*` +
    String.raw`(\d{4}[-/.][A-Za-z0-9]{1,9}[-/.]\d{1,2}|\d{1,2}[-/ .][A-Za-z0-9]{1,9}\.?[-/ .](?:\d{4}|\d{2}(?!\d))|[A-Za-z]{3,9}\.? \d{1,2},? \d{4})`, "gi"),
  // OCR reads 0 as O and 1 as l/I: accept those inside the number. OHIP adds a 2-letter version code.
  phn: /\b(?:PHN|Personal Health (?:Number|No\.?)|Health ?Card(?: (?:Number|No\.?|#))?|HCN|MSP(?: (?:Number|No\.?|#))?|OHIP|ULI|Medicare(?: (?:Number|No\.?|#))?)\b\.?\s*[:#]*\s*(?=(?:[^\d\n]{0,3}\d){6})([\dOlI][\dOolI| -]{6,14}[\dOolI](?:[ -]?[A-Z]{2}\b(?![ \t]*\d))?)/gi,
  mrn: /\b(?:MRN|Cerner MRN|Chart\s*(?:#|No\.?|Number)|Hosp(?:ital)?\s*(?:#|No\.?|Number)|FIN|Encounter\s*(?:#|No\.?|Number)|Account\s*(?:#|No\.?|Number)|Medical Record (?:Number|No\.?|#))\s*[:#]*\s*(?=(?:[A-Z-]*\d){4})([A-Z0-9][A-Z0-9-]{2,16}[A-Z0-9])\b/gi,
  phone: /\b(?:(?:Home |Cell |Mobile |Work |Patient )?Phone|Ph|Tel|Telephone|Cell|Mobile)\b\.?\s*[:#]?\s*((?:\+?1?[ .-]?\(?\d{3}\)?[ .-]?)?\d{3}[ .-]?\d{4}(?:\s*(?:ext\.?|x|extension)\s*\d{1,6})?)/gi,
  sex: /\b(?:Sex|Gender)\s*[:#]?\s*(Male|Female|M|F|X|Non[- ]?binary)\b/i,
  address: new RegExp(String.raw`\b(?:Home |Mailing |Street )?Address\s*[:#]\s*([^\n|;]+?(?:\b[A-Z]\d[A-Z][ -]?\d[A-Z]\d\b|(?=\s*;)|${VALUE_END}))`, "gi"),
  email: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
};
const PHONE = /(?<![\d-])(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]\d{4}(?:\s*(?:ext\.?|x|extension)\s*\d{1,6})?(?![\d-])/gi;
const POSTAL = /\b[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z][ -]?\d[ABCEGHJ-NPRSTV-Z]\d\b/gi;
const STREET = new RegExp(String.raw`(?:\b(?:Unit|Apt|Apartment|Suite|Ste|#)\.?[ \t]*\w{1,5},?[ \t]+|\b\w{1,5}-)?\b\d{1,6}[ \t]+(?:[A-Za-z][A-Za-z]+[ \t]+){1,3}(?:Street|St|Avenue|Ave|Road|Rd|Drive|Dr|` +
  String.raw`Boulevard|Blvd|Way|Crescent|Cres|Court|Ct|Place|Pl|Lane|Ln|Highway|Hwy|Terrace|Close|Trail|Parkway|Pkwy)\b\.?`, "gi");
const CLINICIAN_BEFORE = /\b(?:Attending|Physician|Provider|Referring|Requesting|Ordering|Admitting|Consultant|MRP|GP|PCP|Doctor|Dr|Author|Signed by|Cc|Copy to|Surgeon|Oncologist|Radiologist|Pathologist)\b[^\n]{0,15}$/i;
const BARE_PHN = /(?<!\d)9\d{3}[ -]?\d{3}[ -]?\d{3}(?!\d)/g;

const NAME_SOURCES = [
  // Labelled: "Patient Name: Will Brown", "NAME: OLDPATIENT, Rose", "Re: Alex Testpatient". Not "Dr Name:".
  new RegExp(String.raw`(?<!(?:Dr|Doctor|Physician|Provider|Referring|Clinician|Contact|Kin|Family|Emergency|Requesting|` +
    String.raw`Specimen|Test|Drug|Medication|Procedure|Product|Study|Facility|Hospital|Clinic|User|Location|Site|File|` +
    String.raw`Document|Program|Practice|Lab|Ordering|Attending|Device|Protocol|Regimen|Form|Report)\.?\s{0,3})` +
    String.raw`\b(?:Patient(?:'s)?[ \t]*Name|Pt\.?[ \t]*Name|Name|Patient|RE|Re)[ \t]*(?:[:#>|]+|\t)[ \t]*` +
    String.raw`((?:${INITIAL}[ \t]+)?${NAME}(?:,[ \t]*${NAME}(?:[ \t]+(?:${NAME}|${INITIAL}))?|(?:[ \t]+(?:${NAME}|${INITIAL})){1,3}))`, "gu"),
  // "patient name: avery marlow", "Patient Name: Priya sandhu": exports and OCR that lose capitals.
  new RegExp(String.raw`(?<![\p{L}])(?:patient(?:'s)?[ \t]*name|pt\.?[ \t]*name)[ \t]*[:#|][ \t]*` +
    String.raw`((?!(?:DOB|PHN|MRN|Sex|Gender|Age|Born)\b)[\p{L}'’.-]{2,}(?:,?[ \t](?!(?:DOB|PHN|MRN|Sex|Gender|Age|Born)\b)[\p{L}'’.-]{2,}){1,3})`, "giu"),
  // Label alone on a line, name on the next line (pathology and lab tables).
  new RegExp(String.raw`^[ \t]*(?:Patient(?:'s)?[ \t]*Name|Pt\.?[ \t]*Name|Patient|Name)[ \t]*[:#>]*[ \t]*\n[ \t]*` +
    String.raw`(${NAME}(?:,[ \t]*${NAME}(?:[ \t]+(?:${NAME}|${INITIAL}))?|(?:[ \t]+(?:${NAME}|${INITIAL})){1,3}))[ \t]*$`, "gmu"),
  // EMR banner: "TESTPATIENT, Alex James" on a line that also shows DOB/PHN/MRN/Sex/Age.
  new RegExp(String.raw`(?<![\p{L}])(\p{Lu}[\p{Lu}'’-]{1,},[ \t]*\p{Lu}[\p{L}'’-]+(?:[ \t]+(?:\p{Lu}[\p{L}'’-]*\.?))?)(?=[^\n]*\b(?:DOB|PHN|MRN|Sex|Gender|Age|Born|D\.O\.B)\b)`, "gu"),
  // Narrative: "Ginter is an 87-year-old", "Jane Fakename is a 54 year old".
  new RegExp(String.raw`(?<![\p{L}])(\p{Lu}[\p{Ll}'’-]+(?:[ \t]+\p{Lu}[\p{Ll}'’-]+)?)[ \t]+is[ \t]+an?[ \t]+\d{1,3}[ -]?(?:year|yr|y\/?o)`, "gu"),
  new RegExp(String.raw`(?<![\p{L}])(\p{Lu}[\p{Lu}'’-]+(?:[ \t]+\p{Lu}[\p{Lu}'’-]+)?)[ \t]+IS[ \t]+AN?[ \t]+\d{1,3}[ -]?(?:YEAR|YR|Y\/?O)`, "gu"),
  // Banner without a comma, at the start of a line: "MARLOW Avery   DOB: ..."
  new RegExp(String.raw`^[ \t]*(\p{Lu}[\p{Lu}'’-]{1,}[ \t]+\p{Lu}[\p{Ll}'’-]+(?:[ \t]+\p{Lu}[\p{L}'’-]*\.?)?)(?=[ \t]{2,}|[ \t]*\|)(?=[^\n]*\b(?:DOB|PHN|MRN|Sex|Gender|Age|Born|D\.O\.B)\b)`, "gmu"),
];

// Words that label the next field, never part of a name ("QUINTERO, Marisol DOB: ..." after OCR).
const FIELD_WORD = /[ ,]+(?:DOB|D\.O\.B|PHN|MRN|HCN|ULI|OHIP|SSN|Sex|Gender|Age|Born|Phone|Tel|Address|Email)\b.*$/i;

function splitName(raw) {
  const clean = raw.replace(/\s+/g, " ").trim().replace(FIELD_WORD, "").replace(/[.,]$/, "");
  if (clean.includes(",")) {
    const [last, rest] = clean.split(",").map((x) => x.trim());
    const [first = "", ...mid] = rest.split(" ");
    return { first, middle: mid.join(" "), last };
  }
  const parts = clean.split(" ");
  if (parts.length === 1) return { first: "", middle: "", last: parts[0] };
  return { first: parts[0], middle: parts.slice(1, -1).join(" "), last: parts[parts.length - 1] };
}

function nameKey(n) { return `${n.first.toLowerCase()}|${n.last.toLowerCase()}`; }

function addName(list, n) {
  if (NOT_A_NAME.has(n.last.toLowerCase()) || NOT_A_NAME.has(n.first.toLowerCase())) return;
  const same = list.find((x) => nameKey(x) === nameKey(n) ||
    (x.last.toLowerCase() === n.last.toLowerCase() && (!x.first || !n.first)));
  if (!same) list.push(n);
  else {
    if (!same.first && n.first) same.first = n.first;
    if (!same.middle && n.middle) same.middle = n.middle;      // keep the fullest version of the name
  }
}

const uniq = (a) => [...new Set(a.filter(Boolean))];
const ocrDigits = (s) => s.replace(/\s*[A-Z]{2}$/i, "").replace(/[Oo]/g, "0").replace(/[lI|]/g, "1").replace(/\D/g, "");

export function extractIdentity(text) {
  const id = emptyIdentity();
  text = text || "";
  for (const re of NAME_SOURCES) {
    for (const m of text.matchAll(re)) {
      const at = m.index + m[0].indexOf(m[1]);
      if (CLINICIAN_BEFORE.test(text.slice(Math.max(0, at - 40), at))) continue;    // "Attending: VALE, Tessa"
      addName(id.names, splitName(m[1]));
    }
  }
  for (const m of text.matchAll(LABEL.dob)) {
    const iso = parseDate(m[1]);
    id.dobRaw.push(m[1]);                       // removed even when 11/02/1961 can't be read as a date
    if (iso) id.dob = id.dob || iso;
  }
  for (const m of text.matchAll(LABEL.phn)) { id.phn.push(ocrDigits(m[1])); id.idRaw.push(m[1]); }
  for (const m of text.matchAll(BARE_PHN)) {
    const d = m[0].replace(/\D/g, "");
    if (phnIsValid(d)) id.phn.push(d);
  }
  for (const m of text.matchAll(LABEL.mrn)) id.mrn.push(m[1]);
  for (const m of text.matchAll(LABEL.phone)) id.phones.push(m[1].replace(/\D/g, "").slice(-10));
  for (const m of text.matchAll(LABEL.address)) id.addresses.push(m[1].trim());
  for (const m of text.matchAll(LABEL.email)) id.emails.push(m[0]);
  for (const m of text.matchAll(PHONE)) id.phones.push(m[0].replace(/\D/g, "").slice(-10));
  const sex = text.match(LABEL.sex);
  if (sex) id.sex = { m: "M", male: "M", f: "F", female: "F" }[sex[1].toLowerCase()] || "X";
  else {
    const n = text.match(/\b\d{1,3}[ -]?(?:year|yr)s?[ -]?old[ \t]+(man|male|gentleman|woman|female|lady)\b/i);
    if (n) id.sex = /^(man|male|gentleman)$/i.test(n[1]) ? "M" : "F";
  }
  for (const k of ["dobRaw", "phn", "mrn", "addresses", "emails", "phones", "idRaw"]) id[k] = uniq(id[k]);
  return id;
}

export function mergeIdentity(a, b) {
  const out = { ...emptyIdentity(), ...a };
  out.names = [...(a.names || [])];
  for (const n of b.names || []) addName(out.names, n);
  out.dob = a.dob || b.dob || "";
  out.sex = a.sex || b.sex || "";
  for (const k of ["dobRaw", "phn", "mrn", "phones", "emails", "addresses", "idRaw", "extra", "ignored"]) {
    out[k] = uniq([...(a[k] || []), ...(b[k] || [])]);
  }
  return out;
}


// A name in prose with no label: a known first name followed by a capitalised surname.
// First names that are everyday words, and words that follow a name in eponyms and places, are left alone.
const COMMON_WORD_NAMES = new Set(("May Will Mark Gene Grace Hope Ray Chase Bill Art Joy Faith Dawn Summer April June " +
  "August Pat Sue Rich Lane Sage Iris Major Page Frank Guy Grant Drew Miles Hunter Cash Chance Rose Ruby Amber Crystal " +
  "Precious Patience Mercy Trinity Charity Unity Royal Sterling King Prince Duke Earl Dean Bishop Sky Rain Storm River " +
  "Ocean Forest Lake Glen Dale Heather Holly Ivy Lily Daisy Violet Olive Pearl Jade Ginger Candy Honey Sunny Rusty Buddy " +
  "Ace Cliff Rod Lance Pierce Wade Bud Gay Harmony Melody Destiny Justice Liberty Haven Eden Genesis Nova Star Hazel " +
  "Basil Sorrel Sterling Carter Mason Cooper Taylor Baker Parker Archer Porter Marshal Marshall Ward Wells Young Price " +
  "Stone Rock Brook Brooke Bay Cole Lynn Fern Clay Reed Rowan Jordan Lincoln Washington Austin Dallas Houston Phoenix " +
  "Paris Florence Victoria Georgia Carolina Virginia Indiana Montana Dakota Cleveland Chester Kent Devon York Sydney " +
  "Alma Sharon Hope Ebony Precious Benign Normal Patient Doctor Nurse Neil Tony").split(" "));
const AFTER_NAME_STOP = new Set(("Disease Syndrome Sarcoma Lymphoma Leukemia Leukaemia Tumor Tumour Cell Cells Score Scale " +
  "Criteria Classification Staging Stage Grade Level Model Sign Test Index Protocol Trial Study Regimen Panel Algorithm " +
  "Hospital Hospitals Health Cancer Centre Center Clinic Medical General Regional Memorial University College Institute " +
  "Foundation Society Street Road Avenue Drive Lake River Park County City Valley Island Mountain Bay Arbor Esophagus " +
  "Oesophagus Node Nodes Pharmacy Lab Laboratory Imaging Radiology Pathology Oncology Agency Care Home House Lodge Manor " +
  "Unit Ward Wing Building Tower Hall Insurance Plan Program Programme Group Associates Inc Ltd Labs Diagnostics Effect " +
  "Phenomenon Reaction Formula Equation Method Technique Procedure Operation Repair Fracture Palsy Anomaly Malformation " +
  "Ulcer Lesion Body Bodies Nodule Pouch Canal Duct Gland Line Catheter Regression Exact Curve Rule Questionnaire " +
  "Bundle Block Phenomenon Tear Triad Maneuver Manoeuvre Position Reflex Murmur Rash Nodes Fever Virus Hepatitis " +
  "Splint Drain Tube Stent Shunt Pump Port Valve Needle Forceps Clamp Mask Bag Frame Collar Brace Cast Boot Retractor " +
  "Dressing Graft Flap Incision Approach Classification Hernia Fistula Cyst Spot Spots Nerve Artery Vein Space Area " +
  "Law Rule Sequence Variant Mutation Gene Antigen Antibody Agar Stain Staining Cells Granules Inclusions").split(" "));
const AFTER_NAME_STOP_LC = new Set([...AFTER_NAME_STOP].map((w) => w.toLowerCase()));
const EPONYM_PAIRS = new Set(["Mallory Weiss", "Stevens Johnson", "Ann Arbor", "Jackson Pratt"]);   // two-surname eponyms that start with a first name
const CREDENTIAL_AFTER = /^[ \t]*,?[ \t]*\(?(?:MD|M\.D\.|DO|NP|RN|LPN|PA|PA-C|PhD|MBBS|MBChB|FRCPC|FRCSC|CCFP|RD|PharmD|MSW|SW|OT|PT|RT|Pharmacist|Physician|Resident|Fellow|Nurse|Surgeon|Oncologist)\b/;
// The surname sits in a lookahead so each word gets its turn as a first name: in "Met Sarah Mitchell",
// "Met Sarah" must not use up "Sarah" before "Sarah Mitchell" is tried.
const PROSE_NAME = new RegExp(String.raw`(?<![\p{L}'’.-])(\p{Lu}\p{Ll}{2,})(?=([ \t]+)(\p{Lu}[\p{Ll}'’]+(?:-\p{Lu}[\p{Ll}'’]+)?)(?![\p{L}-]))`, "gu");

const PROSE_NAME_CAPS = new RegExp(String.raw`(?<![\p{L}'’.-])(\p{Lu}{3,})(?=([ \t]+)(\p{Lu}[\p{Lu}'’]+(?:-\p{Lu}[\p{Lu}'’]+)?)(?![\p{L}-]))`, "gu");
const title = (w) => w.split("-").map((x) => x[0] + x.slice(1).toLowerCase()).join("-");

// Two capitalised words that are not English words, before a person verb: "Zenyra Vexwell returned".
const UNKNOWN_NAME = () => new RegExp(String.raw`(?<![\p{L}'’.-])(\p{Lu}\p{Ll}{1,})[ \t]+(\p{Lu}[\p{Ll}'’]+(?:-\p{Lu}[\p{Ll}'’]+)?)(?=[ \t]+${PERSON_VERB})`, "gu");

function replaceProseNames(text, ignored) {
  text = text.replace(UNKNOWN_NAME(), (m, first, last, off, all) => {
    if ([first, last].some((w) => ENGLISH_WORDS.has(w.toLowerCase()) || ignored.has(w.toLowerCase()))) return m;
    if (AFTER_NAME_STOP.has(last) || COMMON_WORD_NAMES.has(first)) return m;
    const before = all.slice(Math.max(0, off - 40), off);
    return CLINICIAN_BEFORE.test(before) || /\b(?:Dr|Doctor|Prof)\.?\s*$/.test(before) ? m : "[NAME]";
  });
  text = replacePairs(text, PROSE_NAME_CAPS, (first, last, m, off, all) => proseNameAt(title(first), title(last), m, off, all, ignored));
  return replacePairs(text, PROSE_NAME, (first, last, m, off, all) => proseNameAt(first, last, m, off, all, ignored));
}

// Replace every "first last" pair the test accepts with [NAME]. Pairs may overlap while scanning;
// once one is taken, a pair that starts inside it is skipped.
function replacePairs(text, re, accept) {
  let out = "", at = 0;
  for (const mt of text.matchAll(re)) {
    const [, first, gap, last] = mt, off = mt.index, end = off + first.length + gap.length + last.length;
    if (off < at) continue;
    const m = text.slice(off, end);
    if (!accept(first, last, m, off, text)) continue;
    out += text.slice(at, off) + "[NAME]";
    at = end;
  }
  return out + text.slice(at);
}

// Is "first last" at this spot a person who is not a clinician, and not an eponym or everyday phrase?
function proseNameAt(first, last, m, off, all, ignored) {
  if (!FIRST_NAMES.has(first) || COMMON_WORD_NAMES.has(first) || AFTER_NAME_STOP.has(last)) return false;
  if (EPONYM_PAIRS.has(`${first} ${last}`)) return false;
  if (ignored.has(first.toLowerCase()) || ignored.has(last.toLowerCase())) return false;
  const before = all.slice(Math.max(0, off - 40), off);
  if (CLINICIAN_BEFORE.test(before) || /\b(?:Dr|Doctor|Prof)\.?\s*$/.test(before)) return false;
  return !CREDENTIAL_AFTER.test(all.slice(off + m.length, off + m.length + 14));
}

// ---------------------------------------------------------------- redaction
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const flexDigits = (d) => new RegExp(`(?<!\\d)${d.split("").map(esc).join("[ ().-]*")}(?!\\d)`, "g");
const flexWords = (s) => esc(s.trim()).replace(/\s+/g, "\\s+");
// Never match inside a tag we already wrote: "[POSTAL CODE]" stays even for a patient named Code.
const NOT_IN_TAG = String.raw`(?<!\[[A-Z ]*)`, NOT_IN_TAG_END = String.raw`(?![A-Z ]*\])`;
const PERSON_VERB = String.raw`(?:is|was|has|had|reports?|reported|returns?|returned|presents?|presented|denies|denied|` +
  String.raw`states?|stated|complains?|complained|underwent|receives?|received|completes?|completed|tolerates?|tolerated|` +
  String.raw`attends?|attended|came|comes|notes|noted|feels|felt|describes|described|agrees|agreed|declines?|declined|` +
  String.raw`wishes|wished|wants|wanted|lives|lived|works|worked|smokes|smoked|drinks|continues|continued|starts|started|` +
  String.raw`says|said|asks|asked|calls|called|arrives|arrived|consents|consented|refuses|refused|understands|understood|` +
  String.raw`remains|remained|developed|will|would|should|can|did|does)\b`;

function replaceCapitalised(text, token, tag) {
  // "Brown" and "BROWN" are the name; "brown stool" is not. A name that is also a month ("May") is kept
  // where it is clearly the month: "in May 2026", "since May".
  const month = MONTH_WORDS.has(token.toLowerCase());
  return text.replace(new RegExp(`${NOT_IN_TAG}(?<![\\p{L}'’-])${esc(token)}(?![\\p{L}-])(?!['’]\\p{L}{2,})${NOT_IN_TAG_END}`, "giu"),
    (m, off, all) => {
      // Lowercase is an ordinary word ("brown stool") unless a person verb follows ("brown returned").
      // An ordinary English word ("will", "brown") only counts at the start of a sentence ("brown returned today").
      if (m === m.toLowerCase()) {
        const verb = new RegExp(`^[ \\t]+${PERSON_VERB}`).test(all.slice(off + m.length, off + m.length + 20));
        const start = /(?:^|[.!?\n][ \t]*)$/.test(all.slice(Math.max(0, off - 3), off)) || off === 0;
        return verb && (start || !ENGLISH_WORDS.has(m)) ? tag : m;
      }
      if (/\b(?:Dr|Doctor|Prof)\.?\s+$/.test(all.slice(Math.max(0, off - 8), off))) return m;   // "Dr. Rowan" is a clinician
      const next = all.slice(off + m.length, off + m.length + 30).match(/^(?:['’]s)?[ \t]+(\p{L}+)/u);
      if (next && AFTER_NAME_STOP_LC.has(next[1].toLowerCase())) return m;                     // "Wilson disease"
      if (month && (/^\s*\d/.test(all.slice(off + m.length, off + m.length + 3)) ||
        /\b(?:in|on|since|by|until|from|of|early|late|mid|since|before|after|during|last|next|this)\s+$/i.test(all.slice(Math.max(0, off - 12), off)))) return m;
      return tag;
    });
}

export function deidentify(text, identity, { today = new Date(), code = "" } = {}) {
  let t = text || "";
  if (!t.trim()) return { text: "", counts: {} };
  const id = { ...emptyIdentity(), ...identity };
  const ignored = new Set((id.ignored || []).map((s) => s.toLowerCase()));

  for (const s of [...id.extra].sort((a, b) => b.length - a.length)) {
    if (s.trim()) t = t.replace(new RegExp(NOT_IN_TAG + flexWords(s) + NOT_IN_TAG_END, "gi"), "[HIDDEN]");
  }
  t = t.replace(LABEL.email, "[EMAIL]");
  t = t.replace(LABEL.address, (m, v) => m.replace(v, "[ADDRESS]"));
  for (const a of id.addresses) t = t.replace(new RegExp(flexWords(a), "gi"), "[ADDRESS]");
  t = t.replace(STREET, "[ADDRESS]");
  t = t.replace(/\b(?:P\.?[ \t]?O\.?[ \t]?Box|Post Office Box|RR|Rural Route)[ \t]*#?[ \t]*\d{1,6}\b/gi, "[ADDRESS]");
  t = t.replace(POSTAL, "[POSTAL CODE]");

  const dobs = uniq([...id.dobRaw, ...(id.dob ? dateVariants(id.dob) : [])]).sort((a, b) => b.length - a.length);
  for (const d of dobs) t = t.replace(new RegExp(`(?<![\\w])${flexWords(d)}(?![\\w])`, "gi"), "[DOB]");

  t = t.replace(LABEL.phn, (m, v) => m.replace(v, "[PHN]"));
  for (const r of id.idRaw || []) t = t.replace(new RegExp(flexWords(r), "gi"), "[PHN]");
  for (const p of id.phn) t = t.replace(flexDigits(p), "[PHN]");
  t = t.replace(BARE_PHN, (m) => (phnIsValid(m.replace(/\D/g, "")) ? "[PHN]" : m));
  t = t.replace(LABEL.mrn, (m, v) => m.replace(v, "[MRN]"));
  for (const r of id.mrn) t = t.replace(new RegExp(`(?<![A-Za-z0-9])${esc(r)}(?![A-Za-z0-9])`, "g"), "[MRN]");
  t = t.replace(SSN_LABELLED, "$1$2[SSN]");
  t = t.replace(SSN, "[SSN]");
  t = t.replace(LABEL.phone, (m, v) => m.replace(v, "[PHONE]"));
  t = t.replace(PHONE, "[PHONE]");

  // The patient's names: whole combinations first, then each part on its own.
  const combos = [], tokens = [];
  for (const n of id.names) {
    const parts = [n.first, n.middle, n.last].filter(Boolean);
    if (parts.every((x) => ignored.has(x.toLowerCase()))) continue;        // "Not a name" for the whole name
    if (n.first && n.last) {
      combos.push(`${n.last}, ${n.first}${n.middle ? " " + n.middle : ""}`, `${n.last}, ${n.first}`,
        parts.join(" "), `${n.first} ${n.last}`);
      if (n.middle) combos.push(`${n.first} ${n.middle[0]}. ${n.last}`, `${n.first} ${n.middle[0]} ${n.last}`);
    }
    for (const p of [n.first, n.last, ...n.middle.split(" "), ...n.last.split("-"), ...n.first.split("-")]) {
      if (p && p.replace(/\./g, "").length >= 2 && !ignored.has(p.toLowerCase())) tokens.push(p);
    }
  }
  for (const c of uniq(combos).sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(`${NOT_IN_TAG}(?<![\\p{L}])${flexWords(c).replace(",", ",\\s*")}(?![\\p{L}])${NOT_IN_TAG_END}`, "giu"), "[PATIENT]");
  }
  for (const tok of uniq(tokens).sort((a, b) => b.length - a.length)) t = replaceCapitalised(t, tok, "[PATIENT]");

  t = replaceProseNames(t, ignored);

  // Other people who are not clinicians: titled names and named relatives.
  t = t.replace(new RegExp(String.raw`\b(Mr|Mrs|Ms|Miss|Mx)(\.?[ \t]+)${NAME}(?:[ \t]+${NAME})?`, "gu"), "$1$2[NAME]");
  t = t.replace(new RegExp(String.raw`\b([Ww]ife|[Hh]usband|[Dd]aughter|[Ss]on|[Mm]other|[Ff]ather|[Ss]ister|[Bb]rother|` +
    String.raw`[Pp]artner|[Ss]pouse|[Nn]iece|[Nn]ephew|[Gg]randson|[Gg]randdaughter|[Ff]riend|[Cc]aregiver|[Nn]eighbou?r)` +
    String.raw`(,?[ \t]+(?:named[ \t]+|is[ \t]+)?)(${NAME})(?:[ \t]+(?!is\b)${NAME})?`, "gu"),
  (m, rel, sep, first) => (NOT_A_NAME.has(first.toLowerCase()) ? m : `${rel}${sep}[NAME]`));

  // Ages over 89 identify people: write 90+.
  t = t.replace(/\b(9\d|1[01]\d)(?=[ -]?(?:years?|yrs?|y\/?o|yo)\b)/g, "90+");
  t = t.replace(/\b(Age\s*[:#]?\s*)(9\d|1[01]\d)\b(?!\+)/gi, "$190+");

  t = t.replace(/\[PATIENT\](?:,?\s+\[PATIENT\])+/g, "[PATIENT]");

  if (code) {
    const age = ageOn(id.dob, today);
    const who = [age === null ? "" : `${age >= 90 ? "90+" : age}-year-old`,
      { M: "male", F: "female" }[id.sex] || ""].filter(Boolean).join(" ");
    t = `Patient ${code}${who ? ", " + who : ""}.\n\n${t}`;
  }
  const counts = {};
  for (const tag of TAGS) {
    const n = (t.match(new RegExp(`\\[${esc(tag)}\\]`, "g")) || []).length;
    if (n) counts[tag] = n;
  }
  return { text: t, counts };
}

// Put the real values back into the scribe's note, on this computer only.
export function restore(note, identity) {
  const id = { ...emptyIdentity(), ...identity };
  const n = id.names[0];
  const full = n ? [n.first, n.middle, n.last].filter(Boolean).join(" ") : "";
  const map = { PATIENT: full, DOB: id.dob, PHN: id.phn[0], MRN: id.mrn[0], PHONE: id.phones[0],
    EMAIL: id.emails[0], ADDRESS: id.addresses[0] };
  return (note || "").replace(/\[(PATIENT|DOB|PHN|MRN|PHONE|EMAIL|ADDRESS)\]/g, (m, k) => map[k] || m);
}
