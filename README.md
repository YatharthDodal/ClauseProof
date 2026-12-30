# ClauseProof

ClauseProof is a first-pass review tool for a procurement analyst reading a supplier's agreement. It checks the text against a seven-rule buyer playbook, quotes the words behind each finding, drafts the smallest change, and says who has to decide.

It never approves a contract and never sends anything to a supplier or a colleague.

**Live site: https://yatharthdodal.github.io/ClauseProof/** (local review only)

**Status of this version**

| Part | Status on 30 December 2026 |
|---|---|
| Local review, working copy, handoff outputs | Working locally, tested in Chrome |
| Gemini reviewer | Built and tested with a scripted model and with the real SDK against a local stand-in. **Not yet run against live Gemini**, because no key was available |
| Page on GitHub Pages | Live and tested in Chrome. Pages cannot run a server, so the Gemini option is off there |
| Node server with Gemini | Runs locally. Not deployed |

The [earlier live demo](https://clauseproof-yatharth.gildedskunk2048.chatgpt.site) is a separate static build of the previous version. Pushing to this repository updates the GitHub Pages site and not that one.

## Run it

Needs Node 22.9 or later.

```
npm ci
npm start
```

Open http://localhost:4173. Without a key everything works except the Gemini option.

`docs/index.html` also opens directly in a browser with nothing installed. That copy blocks every network connection.

### Turn on Gemini

1. Copy `.env.example` to `.env.local`. Git ignores `.env.local`.
2. Put your key from [Google AI Studio](https://aistudio.google.com/apikey) after `GEMINI_API_KEY=` in that file. Do not paste it into a chat, an issue or a commit.
3. Run `npm run smoke:gemini`. It sends only a built-in example and prints the model, the tools it chose, the time and the result.
4. Restart with `npm start`.

`gemini-helium` is the suggested model because Google lists it as stable, fast and able to call functions. It has not been tested here yet.

### Tests

```
npm test                 # 91 + 35 original checks, then the Gemini loop, server and SDK checks. No network
npm run smoke:gemini     # opt-in, calls live Gemini. Exits with SKIPPED if there is no key
```

## Try this

1. **Unusual wording.** Load it and run a local review. Payment shows "no due date found" and the renewal clause is outside the checks. With Gemini on, the reviewer can propose both. Code then converts "a fortnight" to 14 days, confirms that it governs payment, and escalates the 16-day shortfall. The clause giving a fortnight to raise a billing query is not a payment term.
2. **Net 30, agreed 45.** The policy check passes, and cash still leaves 15 days earlier than the buyer agreed. Preview 30 to 45, apply it to the working copy, and the gap clears.
3. **Standard example.** Change 21 to 30 days in the termination right. The 14-day renewal notice in the same section stays open. Undo restores the exact original.

## How it works

```mermaid
flowchart TD
  A[Agreement text] --> B[Local review in the browser]
  B --> C[Findings shown at once]
  A -->|only if the buyer chooses it| S[Node server repeats the local review]
  S --> G{Gemini picks a tool}
  G -->|read_evidence| T1[Exact passages]
  G -->|lookup_playbook| T2[The buyer's rule]
  G -->|check_facts| T3[Code tests the reading]
  T1 & T2 & T3 -->|result goes back| G
  G -->|submit_review| M[Browser runs the same check again]
  M --> C
  C --> D[Preview, apply, undo on a copy]
  C --> E[Internal memo, supplier request]
```

**Local review.** A small nearest-neighbour text model, trained in the browser on 48 synthetic sentences, chooses which rule to check. Keyword cues catch what it misses. Patterns extract the facts and code applies the playbook.

**Gemini reviewer.** One model with four tools and a limit of five turns, twelve calls and 45 seconds. It chooses each call from the last result. A submission is accepted only if it refers to a fact that code checked in an earlier turn. The model's own numbers, quotes and conclusions are never accepted as they come. It cannot edit, approve or send.

**Who decides.** Playbook code sets every result. If Gemini and the local review disagree, the stricter action stays, edits are blocked and both readings are shown. Similarity scores only choose which check to run.

| File | Purpose |
|---|---|
| `docs/agent.js`, `tools.js`, `router.js`, `config.js` | Local engine and playbook |
| `docs/facts.js` | Checks a proposed reading against the text, and builds the smallest redline |
| `docs/merge.js` | Adds Gemini's proposals as a separate layer after checking them again |
| `docs/workcopy.js`, `docs/outputs.js` | Working copy, memo and supplier request |
| `docs/ui.js`, `index.html`, `styles.css` | Interface |
| `server/reviewer.js`, `tools.js`, `gemini.js` | Bounded tool loop, the four tools, the SDK |
| `server/index.js` | Static files, `GET /api/status`, `POST /api/review` |

## When it suggests, escalates or holds

- **Suggest:** only the day count in a clear convenience termination clause. A person applies it to a copy.
- **Escalate:** any payment period below 30 days goes to Finance, however clear the text is and even if it matches the buyer's own note.
- **Hold:** anything short, missing, contradictory or confirmed only by context goes to a named owner with a question.

A six-month liability cap is a deliberate hold. The number meets the twelve-month maximum. It also protects only the vendor, and the playbook has no rule on that, so replacement wording is withheld and Legal gets the question.

Wording reaches the supplier request only after a person ticks that they have read it. Escalated items also need a record that the owner cleared the request. Placeholders and internal terms block it.

## Privacy

| Mode | What leaves the browser |
|---|---|
| Local | Nothing |
| Gemini-assisted | The agreement text, to this server and then to Google's Gemini API. Payment notes, decisions and drafts stay in the browser |

- Requests ask Google not to store the interaction (`store: false`). On unpaid keys, [Google's terms](https://ai.google.dev/gemini-api/terms) still allow it to use the text to improve products and let people read it. Use synthetic or approved text only.
- The key stays on the server. It is not in any page, URL, log or reply.
- The server does not log or save agreement text. A hosting company can still log ordinary visits.
- The server listens only on your own computer unless `HOST` is changed. In that case Gemini reads only the built-in examples and refuses other text. There are limits on size, rate, parallel reviews and reviews per day.

## Deploy

**Page only.** GitHub Pages serves `docs/` from `main`, so a push to `main` updates the live site.

**Page and Gemini.** `render.yaml` describes one Node service for the page and the API. Create a Blueprint from this repository on Render, then set `GEMINI_API_KEY` as a secret in its dashboard. Check the address with `/api/status` and one assisted run of a built-in example before calling it live. The configuration has not been deployed yet.

## Known gaps

- Live Gemini behaviour, speed and cost have not been measured. The scripted tests show what the loop does with a given reply, not what a model will say.
- Code confirms only the duration words it knows (days, weeks, fortnights). Other expressions stay "Needs confirmation".
- Local patterns can miss unusual wording. A rule without a match is shown as "Not found in the text", not as a pass.
- Definitions, amendments, order of precedence and schedules are not resolved.
- A named place such as Delaware always goes to review. The tool does not know the supplier's home.
- Plain text only. No Word or PDF import and no tracked changes.
- Rate limits are per server process and reset when it restarts.
- Owners, limits and wording are assumptions for this exercise. No lawyer has reviewed them.
- Not tested: Firefox, Safari, screen readers, physical phones.

## Checks on 30 December 2026

| Check | Result |
|---|---|
| `tests/review.cjs` and `tests/field.cjs`, unchanged from the earlier release | 91 of 91, 35 of 35 |
| `tests/assist.cjs`, scripted model | 24 of 24 |
| `tests/server.cjs`, real HTTP | 9 of 9 |
| `tests/sdk.cjs`, real SDK against a local stand-in | 7 of 7 |
| Chrome run at 1366×768, 1024×768 and 390×844 with a scripted model, script not in this repository | 24 of 24 |
| Live Gemini | Not run |

These examples were used to build the code. They are regression checks and do not measure accuracy on real contracts.

## How this was built

Built with AI coding assistance from a written specification. [DEBUG.md](DEBUG.md) records concrete failures, including mistakes by the assistant and the tests that caught them.
