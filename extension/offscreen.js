// Hidden page that watches the clipboard while capture is on, and reads screenshots' text on this
// computer (bundled Tesseract; no network). Polls by pasting into a hidden box twice a second.
const box = document.getElementById("t");
let last = null;          // fingerprint of what the clipboard held at the previous poll; null until the first poll
let ocr = null;

function send(msg) { return chrome.runtime.sendMessage(msg).catch(() => {}); }

async function reader() {
  if (!ocr) {
    const base = chrome.runtime.getURL("vendor/tesseract/");
    ocr = Tesseract.createWorker("eng", 1, {
      workerPath: base + "worker.min.js", corePath: base, langPath: base + "lang",
      workerBlobURL: false, gzip: true, cacheMethod: "none",
    });
  }
  return ocr;
}

async function digest(bytes) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...h.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Only a fingerprint of the last copy is kept here, not the text itself.
async function textKey(text) { return "txt:" + (await digest(new TextEncoder().encode(text))); }

async function onImage(file) {
  const key = "img:" + (await digest(await file.arrayBuffer()));
  if (key === last) return;
  const first = last === null;
  last = key;
  if (first) return;                         // what was already copied before Start is not captured
  await send({ type: "clip-reading", delta: 1 });
  try {
    const { data } = await (await reader()).recognize(file);
    await send({ type: "clip", kind: "image", text: data.text || "" });   // the image itself is not kept
  } finally {
    await send({ type: "clip-reading", delta: -1 });
  }
}

box.addEventListener("paste", (e) => {
  e.preventDefault();
  const image = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
  if (image) { onImage(image); return; }
  const text = e.clipboardData.getData("text/plain");
  textKey(text).then((key) => {
    if (key === last) return;
    const first = last === null;
    last = key;
    if (!first && text.trim()) send({ type: "clip", kind: "text", text });
  });
});

chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  if (msg.target !== "offscreen") return false;
  if (msg.type === "ignore") textKey(msg.text).then((k) => { last = k; });
  reply(true);
  return false;
});

setInterval(() => { box.focus(); document.execCommand("paste"); }, 500);
