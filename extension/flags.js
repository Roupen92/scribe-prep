// Things the cleaner keeps on purpose but the doctor should look at before pasting.
// A procedure date is kept (the scribe needs it), but "on his birthday" next to it gives the birth
// day and month away. The cleaner can't know which date the word points to, so it flags the line.

export const BIRTHDAY = /\b(?:birthdays?|b-?days?|born on)\b/giu;

export function birthdayLines(text) {
  const out = [];
  for (const raw of String(text ?? "").split("\n")) {
    const line = raw.trim();
    BIRTHDAY.lastIndex = 0;
    if (line && BIRTHDAY.test(line) && !out.includes(line)) out.push(line);
  }
  return out;
}
