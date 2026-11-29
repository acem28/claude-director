---
name: delivery-quality
description: Check a finished deliverable against its agreed definition of done and grade every item VERIFIED, PARTIAL, FAILED or UNTESTED with real evidence. Use before handing work to the owner.
---

# Delivery quality check

Check this deliverable: $ARGUMENTS

For each acceptance item, give one grade and its evidence:

| Grade | Meaning |
|---|---|
| VERIFIED | You ran or read something that shows it: the command and its result, the file and line, the report. |
| PARTIAL | Some of it is shown; say exactly what is missing. |
| FAILED | It does not meet the item; say how it fails. |
| UNTESTED | Nobody checked it; say why. |

What counts as evidence depends on the work:

- **Code**: the project's own tests, type checks, build and linters, run now. A worker's "done" is not evidence.
- **Research**: sources with dates; competing evidence; what was not checked.
- **Writing**: facts checked, the brief met, the voice right.
- **Design**: layout on small and large screens, keyboard use, text contrast.

Then list the risks and anything a person still has to approve or run. Suggest a bounded fix for each failure — no endless re-review — and stop to ask when a fix needs new permission or would change scope. Never call a draft finished or an unbuilt feature shipped.
