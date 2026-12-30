# Debug log

Problems observed while building on 30 December 2026, in order. Times are local (IST).
The first five entries are from the original AI-assisted build log. The release audit below records additional failures reproduced against that build. All examples are synthetic.

## 1. The finding was right and its evidence was wrong

| | |
|---|---|
| Seen | 16:52, on the first full run. The prepared acceptance suite reported **13 of 13 passed**. Reading the printed findings showed the indemnity item quoting a heading. |
| Reproducer | `4. Indemnification. Customer shall indemnify Vendor against third-party claims. Vendor has no indemnification obligations to Customer.` |
| Expected quote | `Customer shall indemnify Vendor against third-party claims.` |
| Observed quote | `Indemnification.` |

Trace before the fix:

```
c1  kind=text  "Indemnification."                                    <- first wrong value
3   route                 INDEM · nearest INDEM 0.509, gap 0.509     check INDEM
6   extract               direction: duty · missing party            retry once with parent section
7   extract_with_context  still missing party                        leave open for a person
17  decide                deviation · Customer only                  review · Legal
```

**First thought:** the model had misrouted a heading. The trace ruled that out. Routing the word "Indemnification" to INDEM is reasonable. The splitter should never have sent it.

**Cause:** `headingLike` rejects text containing a verb, and its verb list had `indemnif\w+`. That pattern also matches the noun "Indemnification", so the heading became an obligation with no named party, and it was first in line as evidence.

**Why the tests missed it:** they checked that a quote exists at its stated position. A heading passes that check. They did not check that the quote states the obligation. The sample agreement also hid the bug, because its heading is "Defense".

**Fix:** match only the verb forms, `indemnif(?:y|ies|ied)`. A related case, `Indemnification obligations survive expiry.`, failed the same way, so a passage that names no party no longer leads when another passage does name one.

**Result:** new tests failed before the fix (75 passed, 4 failed at 16:53:38) and passed after it (79 passed, 0 failed at 16:53:51). One test now renames every heading in the sample and requires identical outcomes.

## 2. Party names after a title line were not recognised

**Reproducer:** `SERVICES AGREEMENT`, a line break, then `Cedar Works ("Supplier") and Maple Group ("Buyer")`, followed by `data ... shall be owned by Cedar`.
**Expected:** Cedar is the vendor, so ownership differs from the rule. **Observed:** owner unclear.
**First wrong value:** `readParties` returned no vendor names. With the title `MASTER TERMS` it returned `master` as a vendor name.
**Cause:** the name pattern allowed any whitespace between words, so it ran across the line break and took the first word of the title.
**Fix:** allow only spaces and tabs inside a name. Fixed in the same run as item 1.

## 3. A double negative was read as a pass

**Reproducer:** `Cancellation is not without penalty.`
**Expected:** a penalty, so the item stays open. **Observed:** `RENEW/penalty met · Penalty-free`.
This was the most serious result found, because it was a false assurance. It appeared in a probe of 49 lines written after the main tests passed.
**Cause:** the pattern matched `without penalty` and ignored the `not` before it.
**Fix:** the match is refused when `not` comes directly before it.

The same probe found five more gaps. Each has a test that failed first (79 passed, 7 failed at 16:54:35) and now passes:

| Text | Before | After |
|---|---|---|
| `on 7 days' written notice or 45 days' email notice` | Suggested an edit | Held for review, because the clause has a second period |
| `shall not be the law of Vendor's home state` | Vendor's home by default | Unknown |
| `hold Vendor and its affiliates harmless` | Not found | Customer-only indemnity |
| `retains all right, title and interest in and to Customer Data` | Owner unclear | Buyer owns data |
| `payable quarterly in advance` | Outside the playbook | Open question for Finance |

The seventh case, an indemnity described as "not mutual" that was read as mutual, was found by reasoning about the double-negative bug.

## 4. Two paraphrases reached the right check and were then dropped

**Reproducers:** `Settle outstanding balances within 12 days of delivery.` and `The law of the state where the seller is headquartered applies.`
**Observed:** the model could choose the right rule, but the extractor found no fact, so the item was listed as not found. That is safe but not useful.
**Fix:** two extractor patterns were widened. `comply with the laws of India` was added as a counter-test, so that a compliance duty is not read as a choice of law. 89 passed, 2 failed before the fix, and 91 passed after it.

## 5. Interface defects found in screenshots

The browser tests passed while the screenshots showed a page heading pressed against the header (a CSS specificity error), an empty gap in the tablet layout, a preview highlight split into two boxes, and a liability quote that left out "Vendor's", the word that decides its scope. All four were fixed and the browser run was repeated.

## 6. Release audit with Codex

Run `node tests/field.cjs` for the regression checks. The following failures were observed on the incoming version.

- **A label overrode the duty.** “Under this mutual indemnity, Customer alone must indemnify Vendor and Vendor owes no equivalent duty.” The app marked the duty mutual. The extractor selected the noun and treated the adjective as decisive. It now prefers the operative verb and the party giving the indemnity. The same example yields a Customer-only deviation for Legal.
- **An incentive became a due date.** A 2% discount for payment in ten days with an otherwise mandatory 45-day deadline produced two conflicting terms and a Finance escalation. The extractor now separates the optional period before parsing the obligation, maintaining the original offsets. An unclear discount goes to a person.
- **A cross-reference lacked a useful action.** The original review asked when payment was due even though the supplier identified Order Form 4. The question now asks for the named document. No schedule is fetched.
- **An uncapped exception swallowed a general cap.** A six-month ceiling with a carve-out was reported as entirely uncapped. Both parts now stay together for Legal.
- **A fee hid behind a penalty-free phrase.** A sentence claiming a free exit but adding a cancellation charge passed. It now produces a request to clarify the inconsistency.

The 35 additional checks passed after these changes. Original tests and the separate agreement acceptance checks still pass.

## Still open

See "Known gaps" in the README.
