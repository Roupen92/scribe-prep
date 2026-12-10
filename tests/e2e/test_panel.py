"""The side panel as the doctor uses it. Captures are injected through the test hook (headless Chromium
has no system clipboard); tests/e2e/test_real_clipboard.py covers the real clipboard and OCR."""
import re

from playwright.sync_api import expect

BANNER = ("TESTPATIENT, Alex James   DOB: 11-Feb-1961   Sex: Male\n"
          "PHN: 9123 456 798   MRN: 7000123   Home phone: (604) 555-0142")
NOTE = ("Mr. Testpatient is a 65-year-old man with metastatic gastric adenocarcinoma. "
        "CT CAP on 2026-11-28 showed liver metastases. He works at Fakewood Golf Club.")
OTHER = "OTHERPERSON, Sam   DOB: 02-Mar-1970   PHN: 9234 567 002\nPSA 212, Gleason 9."


def add(sw, text, kind="text"):
    sw.evaluate("([k, t]) => __scribePrepTest.add(k, t)", [kind, text])


def test_captures_become_one_coded_patient_and_copy_hides_identity(ext):
    page, sw = ext
    expect(page.get_by_text("No patients yet.")).to_be_visible()
    add(sw, BANNER)
    add(sw, NOTE)
    heading = page.get_by_role("heading", name=re.compile(r"^Patient PT-[2-9A-Z]{4}$"))
    expect(heading).to_be_visible()
    code = heading.inner_text().split()[-1]
    preview = page.get_by_label("What the scribe will see")
    expect(preview).to_contain_text("[PATIENT] is a 65-year-old man")
    expect(preview).to_contain_text("CT CAP on 2026-11-28")
    expect(preview).not_to_contain_text("Testpatient")
    expect(page.get_by_text("Alex James TESTPATIENT · 1961-02-11")).to_be_visible()   # shown only to the user
    expect(page.get_by_text(re.compile(r"^Removed: .*patient name"))).to_be_visible()

    page.get_by_role("button", name="Copy for AI scribe").click()
    expect(page.get_by_role("button", name="Copied")).to_be_visible()
    copied = page.evaluate("navigator.clipboard.readText()")
    assert copied.startswith(f"Patient {code}, 65-year-old male.")
    for leak in ("Testpatient", "TESTPATIENT", "Alex", "9123", "7000123", "555-0142", "1961"):
        assert leak not in copied
    assert "metastatic gastric adenocarcinoma" in copied


def test_a_line_that_mentions_a_birthday_is_flagged_for_checking(ext):
    page, sw = ext
    add(sw, BANNER)
    add(sw, "Port placed 2025-02-11, on his birthday. Tolerated well.")
    expect(page.get_by_text(re.compile(r"^Check: 1 line mentions a birthday"))).to_be_visible()
    preview = page.get_by_label("What the scribe will see")
    expect(preview.locator("mark.flag", has_text="birthday")).to_be_visible()
    expect(preview).to_contain_text("Port placed 2025-02-11")     # the procedure date itself is kept


def test_no_birthday_flag_when_nothing_mentions_one(ext):
    page, sw = ext
    add(sw, BANNER)
    add(sw, NOTE)
    expect(page.get_by_label("What the scribe will see")).to_contain_text("CT CAP")
    expect(page.get_by_text(re.compile(r"^Check: .*birthday"))).to_be_hidden()


def test_a_different_phn_starts_a_new_patient_and_the_first_can_be_reopened(ext):
    page, sw = ext
    add(sw, BANNER)
    first = page.get_by_role("heading", name=re.compile("^Patient PT-"))
    expect(first).to_be_visible()
    code1 = first.inner_text().split()[-1]
    add(sw, OTHER)
    expect(page.get_by_role("status")).to_contain_text("started (different PHN)")
    expect(page.get_by_label("What the scribe will see")).to_contain_text("PSA 212")
    expect(page.get_by_role("heading", name=f"Patient {code1}")).to_be_hidden()

    page.get_by_role("button", name=re.compile(f"^{code1} · Alex James TESTPATIENT")).click()
    expect(page.get_by_role("heading", name=f"Patient {code1}")).to_be_visible()
    expect(page.get_by_label("What the scribe will see")).not_to_contain_text("PSA 212")


def test_hide_extra_text_and_undo(ext):
    page, sw = ext
    add(sw, BANNER)
    add(sw, NOTE)
    preview = page.get_by_label("What the scribe will see")
    expect(preview).to_contain_text("Fakewood Golf Club")
    page.get_by_label("Text to hide").fill("Fakewood Golf Club")
    page.get_by_role("button", name="Hide", exact=True).click()
    expect(preview).not_to_contain_text("Fakewood Golf Club")
    expect(preview).to_contain_text("[HIDDEN]")
    page.get_by_role("button", name="Undo Fakewood Golf Club").click()
    expect(preview).to_contain_text("Fakewood Golf Club")


def test_put_names_back_into_the_scribe_note(ext):
    page, sw = ext
    add(sw, BANNER)
    page.get_by_text("Put names back into the scribe's note").click()
    page.get_by_label("Scribe note").fill("Assessment: [PATIENT], PHN [PHN], is stable.")
    page.get_by_role("button", name="Put names back").click()
    expect(page.get_by_label("Note with names")).to_have_value(
        "Assessment: Alex James TESTPATIENT, PHN 9123456798, is stable.")


def test_delete_needs_a_second_click_then_the_patient_is_gone(ext):
    page, sw = ext
    add(sw, BANNER)
    code = page.get_by_role("heading", name=re.compile("^Patient PT-")).inner_text().split()[-1]
    page.get_by_role("button", name=f"Delete {code}").click()
    expect(page.get_by_role("button", name=f"Delete {code}")).to_have_text("Confirm delete")
    page.get_by_role("button", name=f"Delete {code}").click()
    expect(page.get_by_text("No patients yet.")).to_be_visible()
    expect(page.get_by_text("Next capture starts a new patient.")).to_be_visible()


def test_new_patient_button_separates_a_patient_without_identifiers(ext):
    page, sw = ext
    add(sw, BANNER)
    expect(page.get_by_role("heading", name=re.compile("^Patient PT-"))).to_be_visible()
    page.get_by_role("button", name="New patient").click()
    expect(page.get_by_text("Next capture starts a new patient.")).to_be_visible()
    add(sw, "Referral letter: 70-year-old woman with a breast mass.")
    expect(page.get_by_label("What the scribe will see")).to_contain_text("breast mass")
    expect(page.get_by_role("listitem").filter(has_text="capture")).to_have_count(2)


# Codex review 2026-12-09: only the offscreen clipboard reader may add captures.
def test_a_capture_message_from_another_extension_page_is_ignored(ext):
    page, sw = ext
    page.evaluate("chrome.runtime.sendMessage({type: 'clip', kind: 'text', text: 'Patient Name: Forged Person'})")
    add(sw, "Referral letter: 70-year-old woman with a breast mass.")
    expect(page.get_by_label("What the scribe will see")).to_contain_text("breast mass")
    expect(page.get_by_role("button", name=re.compile(r"· 1 capture$"))).to_be_visible()
    expect(page.get_by_text("Forged Person")).to_have_count(0)


# Codex review 2026-12-09: old patients were only purged when the panel was opened.
def test_patients_older_than_14_days_are_purged_on_a_timer(ext):
    page, sw = ext
    add(sw, BANNER)
    expect(page.get_by_role("heading", name=re.compile("^Patient PT-"))).to_be_visible()
    assert sw.evaluate("chrome.alarms.get('purge').then((a) => !!a)")
    sw.evaluate("__scribePrepTest.age(15)")          # every patient last touched 15 days ago
    sw.evaluate("__scribePrepTest.alarm('purge')")
    expect(page.get_by_text("No patients yet.")).to_be_visible()


def test_capture_previews_in_the_panel_are_de_identified(ext):
    page, sw = ext
    add(sw, BANNER)
    page.get_by_text("Captures", exact=True).click()
    item = page.get_by_role("listitem").filter(has_text="Copied text")
    expect(item).to_contain_text("[PATIENT]")
    expect(item).not_to_contain_text("TESTPATIENT")


# Codex review round 2, 2026-12-09.
def test_removing_the_last_capture_forgets_its_identifiers(ext):
    page, sw = ext
    add(sw, BANNER)
    found = page.get_by_role("list", name="Identifiers found")
    expect(found).to_contain_text("9123456798")
    page.get_by_text("Captures", exact=True).click()
    page.get_by_role("button", name="Remove capture 1").click()
    expect(found).not_to_contain_text("9123456798")
    expect(found).not_to_contain_text("TESTPATIENT")


def test_an_expired_patient_is_not_revived_by_a_new_capture(ext):
    page, sw = ext
    add(sw, BANNER)
    code = page.get_by_role("heading", name=re.compile("^Patient PT-")).inner_text().split()[-1]
    sw.evaluate("__scribePrepTest.age(15)")
    add(sw, BANNER)
    expect(page.get_by_role("heading", name=re.compile("^Patient PT-"))).not_to_have_text(f"Patient {code}")
    expect(page.get_by_role("button", name=re.compile(f"^{code} "))).to_have_count(0)


def test_a_clip_that_arrives_after_stop_is_dropped(ext):
    page, sw = ext
    sw.evaluate("__scribePrepTest.clip('Patient Name: Late Arrival')")     # capture is off
    add(sw, "Referral letter: 70-year-old woman with a breast mass.")
    expect(page.get_by_label("What the scribe will see")).to_contain_text("breast mass")
    expect(page.get_by_text("Late Arrival")).to_have_count(0)


# Roupen 2026-12-09: "I don't want any information to be saved on the device." Option B: cleaned text only,
# in memory only.
def test_nothing_is_written_to_disk_and_only_cleaned_text_is_kept(ext):
    page, sw = ext
    add(sw, BANNER)
    add(sw, NOTE)
    expect(page.get_by_label("What the scribe will see")).to_contain_text("gastric adenocarcinoma")
    on_disk = sw.evaluate("""async () => ({
        idb: (await indexedDB.databases()).map((d) => d.name),
        local: await chrome.storage.local.get(null) })""")
    assert on_disk == {"idb": [], "local": {}}, on_disk
    kept = sw.evaluate("""async () => {
        const { patients = {} } = await chrome.storage.session.get('patients');
        return Object.values(patients).flatMap((p) => p.items.map((i) => (i.thumb || '') + i.text)).join('\\n'); }""")
    assert "gastric adenocarcinoma" in kept
    for leak in ("TESTPATIENT", "Testpatient", "Alex", "9123", "7000123", "555-0142", "11-Feb-1961", "data:image"):
        assert leak not in kept, leak


def test_a_name_learned_later_is_removed_from_an_earlier_capture(ext):
    page, sw = ext
    add(sw, "Testpatient reports dysphagia. CT CAP on 2026-11-28.")
    add(sw, BANNER)
    preview = page.get_by_label("What the scribe will see")
    expect(preview).to_contain_text("[PATIENT] reports dysphagia")
    expect(preview).not_to_contain_text("Testpatient")


# Codex round 3: a capture that does not fit in memory storage vanished silently.
def test_a_capture_too_big_to_keep_says_so(ext):
    page, sw = ext
    sw.evaluate("__scribePrepTest.add('text', 'CT 2026-11-28 stable. ' + 'x'.repeat(11 * 1024 * 1024))")
    expect(page.get_by_role("status")).to_contain_text("could not be kept")


# Flaky real-clipboard run 2026-12-09: Start clicked before the panel had its first state did nothing.
def test_start_works_even_when_clicked_the_moment_the_panel_opens(ext):
    page, sw = ext
    for _ in range(5):
        page.reload(wait_until="commit")
        page.get_by_role("button", name=re.compile("^(Start|Stop) capture$")).click()
        expect(page.get_by_role("button", name="Stop capture")).to_be_visible()
        page.get_by_role("button", name="Stop capture").click()
        expect(page.get_by_role("button", name="Start capture")).to_be_visible()
