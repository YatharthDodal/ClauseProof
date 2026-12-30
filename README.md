# ClauseProof

[Open the live demo](https://clauseproof-yatharth.gildedskunk2048.chatgpt.site)

ClauseProof is a first-pass review tool for a procurement analyst reading a supplier's agreement. It checks the text against a seven-rule buyer playbook, quotes the words behind each finding, offers replacement wording, and says who has to decide.

It never approves a contract and never sends anything.

## Run it

Open `docs/index.html` in a current desktop browser. There is nothing to install, no account and no key.

To serve it instead: `npx http-server docs`, or `python -m http.server --directory docs`.

Tests need Node 18 or later and no packages:

```
node tests/review.cjs        # 91 original checks
node tests/field.cjs         # 35 buyer scenario and comparison checks
```

**Try this:** load the example and choose *Review agreement*. Preview the termination change from 21 to 30 days. The renewal notice in the same paragraph stays open at 14 days. Undo, then edit any number and review again.

## Check a negotiated term

Change the example billing period from 20 to 30 days, enter 45 under **Agreed payment period**, and run the review. The 30-day policy check passes. The supplier draft still calls for payment 15 days earlier than the buyer expected. Inspect the payment evidence, then expand the proposed supplier wording or prepare an internal handoff.

The optional buyer note describes calendar days from invoice receipt. A match never cancels a required escalation. When the text is ambiguous, uses a different trigger, or involves conflicting periods, the comparison asks for clarification. The supplier draft is limited to an earlier, policy-compliant due date with comparable terms. It omits internal analysis and requires human review. Clear the form before switching agreements.

## How it works

```mermaid
flowchart TD
  A[Pasted text] --> B[split: spans with exact offsets]
  B --> C{route: local topic model}
  C -->|predicted topic| D[lookup: playbook rule]
  C -->|also check other topics| E[cues: keyword check]
  E -->|topic found| D
  E -->|nothing| O[Listed as outside the playbook]
  D --> F[extract: typed facts]
  F -->|something missing| G[one retry with the parent section]
  G --> H
  F --> H[reconcile: compare facts across the document]
  H --> I[decide: apply the rule in code]
  I -->|allowed, complete, no conflict| J[validate_patch: suggested edit]
  I -->|short payment| K[Escalate to Finance]
  I -->|anything unclear| L[Question for the owner]
  J -->|preview| M[Edit a copy, rerun everything, compare]
```

One controller in `docs/agent.js` runs this loop. It reads each tool's result and picks the next call, within a fixed step limit. The *Agent trace* at the bottom of the results shows every call from the current run.

| File | Purpose |
|---|---|
| `docs/config.js` | Playbook, 48 synthetic training sentences, synthetic example |
| `docs/router.js` | Topic model |
| `docs/tools.js` | Split, cues, lookup, extract, reconcile, decide, patch validation |
| `docs/agent.js` | Controller, authority checks, preview, handoff memo |
| `docs/ui.js`, `docs/index.html`, `docs/styles.css` | Interface |
| `tests/` | Synthetic regression tests |

## What the AI does

The model is a supervised nearest-neighbour text classifier, trained in the browser on 48 labeled sentences. It chooses which rule to check, and it abstains when the best match is weak (below 0.18) or close to the runner-up (gap below 0.04). There is no language model and no external call.

Numbers are compared in code. Replacement wording comes from the playbook. Similarity is shown as evidence of why a check was chosen, never as the chance that a result is right.

**How much the model adds.** On 16 separate test sentences the model alone routed 11 correctly and abstained on 5. The keyword cues alone routed 14 correctly, and adding the model did not raise that number. Those cues were written with the 16 sentences already in view, so the comparison favours them.

Model-only matches can capture wording such as “Outstanding balances must be settled within 12 days.” The model also has to support a proposed termination edit. None of these development checks measure accuracy on real contracts.

## When it suggests, escalates or holds

- **Suggest:** only the day count in a convenience termination clause. The text must state one complete written period, with no exception, conflict or repeat, and the model must support the check. The edited text is then read again.
- **Escalate:** any payment period below Net 30 goes to Finance, however clear the text is.
- **Hold:** everything else that is short, missing, contradictory or outside the playbook goes to a named owner with a question.

One deliberate hold is the liability cap. A six-month cap passes the playbook's twelve-month maximum. It also protects only the vendor, and the playbook has no rule on that. The tool reports that the number passes, withholds replacement wording and asks Legal about scope.

## Assumptions

- One English agreement, reviewed for the buyer.
- Owners (Procurement, Finance, Legal) are proposals for this exercise. A real customer would set its own approval matrix.
- "Liability cap must not exceed 12 months" is read literally, as a maximum.
- Restricting how a vendor may use data is a proposal, not a playbook rule.

## Known gaps

- Extraction uses patterns. Unusual wording can be missed, and is then reported as "Not found", not as a pass.
- Definitions, amendments, order of precedence and cross-references are not resolved. Conflicting terms are shown together.
- A named place such as Delaware is always sent for review. The tool does not know the vendor's home.
- "One month" is not converted to days. Periods in weeks are converted but never edited automatically.
- Input is plain text only. There is no Word or PDF import and no tracked-changes export.
- No lawyer has reviewed the wording or the test expectations.

## Verification on 30 December 2026

| Check | Result |
|---|---|
| `tests/review.cjs`, synthetic text (included here) | 91 of 91 passed |
| Additional synthetic scenarios and deal comparisons in tests/field.cjs | 35 of 35 passed |
| Prepared acceptance suite, run privately against the assignment agreement | 13 of 13 passed |
| Interactive Chrome smoke test | Review, inspect the payment comparison, open supplier wording, preview, undo, handoff, reset and reload the example |

The additional suite includes 24 purpose-built scenarios. Some success criteria require a cautious manual review. These examples were used to improve the code. They form a regression suite, not a blind evaluation.
Not tested: Firefox, Safari, screen readers and physical phones. The browser script is not part of this repository.

## Privacy

Pasted text stays in memory. The page makes no network request after loading, uses no storage and blocks outgoing connections with a content security policy. Text is written to the page as text, never as markup. The host can still log ordinary page visits, so use fictional or approved text on a public site.

## How this was built

The implementation was built with AI coding assistance from a prepared specification. Codex was used for the follow-up audit, code changes and regression tests. The local classifier builds on a pilot using synthetic training sentences. The review rules are a simplified evaluation playbook. See [DEBUG.md](DEBUG.md) for concrete failures, diagnoses and fixes.
