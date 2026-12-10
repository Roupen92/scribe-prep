import { BIRTHDAY, birthdayLines } from "./flags.js";

const $ = (s) => document.querySelector(s);
const send = (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const TAG = /\[(PATIENT|NAME|DOB|PHN|MRN|SSN|PHONE|EMAIL|ADDRESS|POSTAL CODE|HIDDEN)\]/g;
const WORD = { PATIENT: "patient name", NAME: "other name", DOB: "date of birth", PHN: "PHN", MRN: "MRN", SSN: "SSN",
  PHONE: "phone", EMAIL: "email", ADDRESS: "address", "POSTAL CODE": "postal code", HIDDEN: "hidden by you" };
let S = null;
const armed = new Set();     // patients whose Delete was clicked once

function flash(btn, label) { const was = btn.textContent; btn.textContent = label; setTimeout(() => (btn.textContent = was), 1200); }

async function copy(text, btn) {
  await send("ignore-next", { text });          // our own copy must not come back as a capture
  await navigator.clipboard.writeText(text);
  flash(btn, "Copied");
}

function render() {
  const cap = $("#capture");
  cap.textContent = S.capturing ? "Stop capture" : "Start capture";
  cap.className = (S.capturing ? "rec" : "primary") + " wide";
  $("#hint").innerHTML = S.reading ? '<span class="dot"></span>Reading screenshot…'
    : S.capturing ? '<span class="dot"></span>Capturing. Copy text or screenshot to clipboard.'
    : "Then copy (⌘C) or screenshot to clipboard (⌘⌃⇧4) anything from the chart.";
  $("#notice").textContent = S.notice || "";
  const c = S.current;
  $("#patient").hidden = !c;
  $("#empty").hidden = !!c;
  if (c) {
    $("#code").textContent = `Patient ${c.code}`;
    $("#who").textContent = [c.name || "Name not found yet", c.dob].filter(Boolean).join(" · ");
    $("#preview").innerHTML = esc(c.text).replace(TAG, (m) => `<mark>${m}</mark>`)
      .replace(BIRTHDAY, (m) => `<mark class="flag" title="Check this line: next to a date, it can give the birth date away">${m}</mark>`);
    const bday = birthdayLines(c.text).length;
    $("#flags").textContent = bday ? `Check: ${bday} line${bday === 1 ? "" : "s"} mention${bday === 1 ? "s" : ""} a birthday. `
      + "Next to a date, that gives the birth day away. Select it and press Hide if needed." : "";
    const PLURAL = { PATIENT: "patient names", NAME: "other names", DOB: "dates of birth", PHN: "PHNs", MRN: "MRNs", SSN: "SSNs",
      PHONE: "phones", EMAIL: "emails", ADDRESS: "addresses", "POSTAL CODE": "postal codes", HIDDEN: "hidden by you" };
    const plural = (k, n) => (n === 1 ? WORD[k] : PLURAL[k]);
    const parts = Object.entries(c.counts).map(([k, n]) => `${n} ${plural(k, n)}`);
    $("#removed").textContent = parts.length ? "Removed: " + parts.join(", ") : "Nothing identifying found yet. Check before pasting.";
    $("#found").innerHTML = c.found.map((f, i) => `<li><span class="k">${esc(f.kind)}</span><span class="v">${esc(f.value)}</span>${
      f.kind === "Name" ? `<button class="small" data-keep="${i}" aria-label="Keep ${esc(f.value)} in the text" title="Applies from the next capture: earlier text is already cleaned">Not a name</button>`
      : f.removable ? `<button class="small" data-undo="${i}" aria-label="Undo ${esc(f.value)}">Undo</button>` : ""}</li>`).join("")
      || '<li class="muted">None yet.</li>';
    $("#items").innerHTML = c.items.map((i) => `<li>
      <div class="t"><b>${i.kind === "image" ? `Screenshot ${i.n}` : "Copied text"}</b> ${esc(i.preview)}</div>
      <button class="small" data-item="${i.id}" aria-label="Remove capture ${i.n}">×</button></li>`).join("");
  }
  $("#patients").innerHTML = S.patients.map((p) => `<li>
      <button class="open${c && c.code === p.code ? " cur" : ""}" data-open="${p.code}">${esc(p.code)} · ${esc(p.name || "no name yet")} · ${p.count} capture${p.count === 1 ? "" : "s"}</button>
      <button class="small" data-del="${p.code}" aria-label="Delete ${p.code}">${armed.has(p.code) ? "Confirm delete" : "Delete"}</button></li>`).join("")
    || '<li class="muted">No patients yet.</li>';
  $("#keep").textContent = "Nothing is saved to disk: only cleaned text, held in memory. " +
    `Everything is gone when Chrome closes, or ${S.keepDays} days after a patient's last capture.`;
}

async function refresh() { S = await send("get-state"); render(); }

// The first state may not have arrived yet when the panel has just opened: ask before acting.
$("#capture").onclick = async () => {
  if (!S) S = await send("get-state");
  await send(S.capturing ? "stop" : "start");
  await refresh();
};
$("#new").onclick = () => send("new-patient");
$("#copy").onclick = () => copy(S.current.text, $("#copy"));
$("#hide").onclick = () => {
  const text = $("#hide-text").value.trim() || String(getSelection()).trim();
  if (text) send("hide-text", { code: S.current.code, text });
  $("#hide-text").value = "";
};
$("#restore").onclick = async () => { $("#restored").value = await send("restore", { code: S.current.code, note: $("#note").value }); };
$("#copy-restored").onclick = () => copy($("#restored").value, $("#copy-restored"));

document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset, c = S && S.current;
  if (d.open) send("select-patient", { code: d.open });
  if (d.item) send("delete-item", { code: c.code, id: d.item });
  if (d.keep) send("keep-text", { code: c.code, texts: c.found[+d.keep].value.split(" ").filter(Boolean) });
  if (d.undo) {
    const f = c.found[+d.undo];
    send(f.kind === "Hidden by you" ? "unhide-text" : "unkeep-text", { code: c.code, text: f.value });
  }
  if (d.del) {
    if (armed.has(d.del)) { armed.delete(d.del); send("delete-patient", { code: d.del }); }
    else { armed.add(d.del); render(); setTimeout(() => { armed.delete(d.del); render(); }, 4000); }
  }
});

chrome.runtime.onMessage.addListener((msg) => { if (msg.type === "changed") refresh(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
refresh();
