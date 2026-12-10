# Scribe Prep (working name)

Chrome extension. Press **Start capture**, then copy (⌘C) or screenshot to clipboard (⌘⌃⇧4) anything
from the chart. Each capture is read on this computer (screenshots by a bundled OCR engine), filed under a
patient code like `PT-4NQA`, and shown with the patient's identifiers removed. **Copy for AI scribe** puts
the clean text on the clipboard for Heidi or any scribe. **Put names back** fills the scribe's note back in.

Nothing leaves the computer and nothing is saved to disk. Each capture is cleaned the moment it is
copied and only the cleaned text is kept (no screenshots), in Chrome's in-memory storage. The patient's
identifiers are held in memory too, only so later captures can be cleaned and "Put names back" works.
Everything is gone when Chrome closes, or 14 days after a patient's last capture (checked hourly).
Earlier versions stored captures on disk; that database is deleted on update. Only the extension's own
clipboard reader can add captures, and only while capture is on.

## Install (developer mode)
1. Chrome → `chrome://extensions` → turn on **Developer mode** (top right).
2. **Load unpacked** → choose the `extension` folder.
3. Pin the extension, click its icon: the side panel opens.

## What is removed
- From labels the chart prints: patient name (incl. "LAST, First" banners, "Re:", "X is a 65-year-old"),
  date of birth, PHN / health card numbers, MRN / chart / encounter numbers, address, email, phone.
  Once known, every later mention of these values is removed in every capture.
- By shape: phone numbers (with extensions), emails, postal codes, street and unit addresses, valid BC
  PHNs, "Mr./Mrs. X", named relatives ("wife Maria"), ages over 89 (written 90+).
- Names in plain prose with no label: a first name from a public list of ~20,000 names followed by a
  capitalised surname ("Avery Marlow returned"). Eponyms (Wilson Disease, Ann Arbor), everyday-word names
  (May, Will, Grace) and clinicians (Dr X, Attending: X, X, NP) are left alone.
  Rebuild the list with `python3 scripts/build-names.py` from `data/first-names.txt`.
- Unknown names before a person verb: two capitalised words that are not English words, followed by
  "returned", "reports", "is"... ("Zenyra Vexwell returned"). English words come from the public-domain
  Webster's list in `data/english-words.txt` (`python3 scripts/build-words.py`).
- A name that is not on the list, not labelled and not before such a verb can still be missed: check the
  preview before pasting.
- OCR slips in labelled numbers (O for 0, l for 1) and Ontario version codes are handled.
- A date equal to the date of birth is removed everywhere, even on a clinical line.
- A line that mentions a birthday ("port placed 14-Mar-2025, on his birthday") is flagged in amber:
  the date is kept for the scribe, but next to that word it gives the birth day away. Hide it if needed.
- Kept on purpose: test and treatment dates, clinical numbers, clinicians' names (Dr. X).
- The user can hide anything else (**Hide**). **Not a name** keeps a word from the next capture on:
  text already captured was cleaned when copied and the original is not kept.

## Tests
    npm test                                    # engine and patient filing (node:test)
    .venv/bin/python -m pytest tests/e2e         # side panel in headless Chromium
    REAL_CLIPBOARD=1 .venv/bin/python -m pytest tests/e2e/test_real_clipboard.py   # real clipboard + OCR, opens a window

Setup: `npm install && ./scripts/vendor.sh` (copies the OCR engine into `extension/vendor`),
`python3.12 -m venv .venv && .venv/bin/pip install playwright pytest pillow`.
