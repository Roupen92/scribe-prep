// Which patient a new capture belongs to. Pure logic, tested on its own.
// Rule: a capture stays with the current patient unless it shows a PHN/MRN, a date of birth or a full
// name that contradicts the current patient. Then it goes to the stored patient it matches, or a new one.

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";   // no 0/O, 1/I/L: easy to read aloud

export function newCode(taken = new Set(), random = Math.random) {
  for (;;) {
    let s = "PT-";
    for (let i = 0; i < 4; i++) s += ALPHABET[Math.floor(random() * ALPHABET.length)];
    if (!taken.has(s)) return s;
  }
}

function ids(id, kind) { return new Set((id && id[kind]) || []); }
const overlaps = (a, b) => [...a].some((x) => b.has(x));

function conflicts(patientId, clipId) {
  for (const kind of ["phn", "mrn"]) {
    const a = ids(patientId, kind), b = ids(clipId, kind);
    if (a.size && b.size && !overlaps(a, b)) return `different ${kind.toUpperCase()}`;
  }
  if (patientId.dob && clipId.dob && patientId.dob !== clipId.dob) return "different date of birth";
  if (differentName(patientId, clipId)) return "different name";
  return "";
}

function sameName(a, b) {
  const key = (n) => `${(n.first || "").toLowerCase()}|${n.last.toLowerCase()}`;
  return (a.names || []).some((x) => x.first && (b.names || []).some((y) => key(x) === key(y)));
}

// Both have a full name and they share neither the first nor the last name.
function differentName(a, b) {
  const full = (id) => (id.names || []).filter((n) => n.first && n.last && n.first.replace(/\./g, "").length > 1);
  const A = full(a), B = full(b);
  if (!A.length || !B.length) return false;
  const low = (s) => s.toLowerCase();
  return !A.some((x) => B.some((y) => low(x.first) === low(y.first) || low(x.last) === low(y.last)));
}

function matches(patientId, clipId) {
  for (const kind of ["phn", "mrn"]) if (overlaps(ids(patientId, kind), ids(clipId, kind))) return true;
  return !!(patientId.dob && patientId.dob === clipId.dob && sameName(patientId, clipId));
}

// patients: [{code, identity}], current: code or "". Returns {action: "current"|"switch"|"new", code, reason}.
export function decide(patients, current, clipId) {
  const strong = (pt) => ["phn", "mrn"].some((k) => overlaps(ids(pt.identity, k), ids(clipId, k)));
  // Strong IDs of two different stored patients in one capture: never merge it into either.
  const owners = patients.filter(strong);
  if (owners.length > 1) return { action: "new", code: "", reason: "shows IDs of two patients" };

  const cur = patients.find((p) => p.code === current);
  if (cur) {
    // Shows another stored patient's PHN/MRN and none of the current one's: it is that patient's.
    const owner = owners.find((p) => p.code !== cur.code);
    if (owner && !strong(cur)) {
      const clash = conflicts(owner.identity, clipId);
      if (clash) return { action: "new", code: "", reason: `${owner.code}'s ID but ${clash}` };
      return { action: "switch", code: owner.code, reason: "matches an earlier patient" };
    }
    // No PHN/MRN/DOB, only a full name: that names another stored patient, not this one.
    const weak = !clipId.dob && !ids(clipId, "phn").size && !ids(clipId, "mrn").size;
    if (weak && !sameName(cur.identity, clipId)) {
      const named = patients.find((p) => p.code !== cur.code && sameName(p.identity, clipId));
      if (named) return { action: "switch", code: named.code, reason: "names an earlier patient" };
    }
    const why = conflicts(cur.identity, clipId);
    if (!why) return { action: "current", code: cur.code, reason: "" };
    // Same full name and DOB: a new MRN is another hospital's number, not another person.
    const sameDob = cur.identity.dob && cur.identity.dob === clipId.dob;
    const phnClash = ids(cur.identity, "phn").size && ids(clipId, "phn").size && !overlaps(ids(cur.identity, "phn"), ids(clipId, "phn"));
    if (sameDob && sameName(cur.identity, clipId) && !phnClash) return { action: "current", code: cur.code, reason: "" };
    const other = patients.find((p) => p.code !== cur.code && matches(p.identity, clipId));
    return other ? { action: "switch", code: other.code, reason: why } : { action: "new", code: "", reason: why };
  }
  const other = patients.find((p) => matches(p.identity, clipId));
  if (!other) return { action: "new", code: "", reason: "" };
  const clash = conflicts(other.identity, clipId);
  return clash ? { action: "new", code: "", reason: `${other.code}'s ID but ${clash}` } : { action: "switch", code: other.code, reason: "" };
}
