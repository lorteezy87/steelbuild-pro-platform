# Assistant (project manager's assistant, second release 2026-11-22)

Panel in the top bar (sparkle button). It answers from live job data through the app's own procedures as the signed-in
user, reads the text of drawings and documents, drafts letters and reports, answers trade and code questions, searches
the web for current information, and keeps a small memory. It cannot change job records.

## What it can look up (37 lookups, `tools.ts` → `LOOKUPS`)

| Area     | Lookups                                                                                                                                                                                                                                                                                                                     |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All jobs | my notes (the user's own running notes), jobs, portfolio, look-ahead, my work, pending approvals, task search, crew workload, equipment calendar, company profile                                                                                                                                                           |
| One job  | overview, team, financials, schedule of values, pay application, expenses, schedule, task detail, baselines, tons, erection status, erection pieces, daily reports (list and one report), deliveries, lift plans, log summary / items / one item (RFIs, submittals, change orders, NCRs, delay notices), comments, activity |
| Files    | drawing register, drawing revision history, **read drawing** (text of a sheet PDF), documents, **read document** (PDF, spreadsheet, text)                                                                                                                                                                                   |
| Utility  | calculator (exact arithmetic), web search (Claude server tool), memory (`remember`, `resolve_watch`, `forget`)                                                                                                                                                                                                              |

Every lookup runs through `appRouter.createCaller(ctx)` or a guarded query, so the user's own permissions apply. A lookup
the user has no access to comes back as an error result and is relayed, not retried.

## Chat and daily drafts run in the background (migration 0052)

`chatStart` and `dailyDraft.start` answer at once with an id and the screen polls for the result. The work and its
answer live in `assistant_jobs` in the company's database, because the live service runs two processes and a poll can
reach either one. (They were first kept in process memory, so on live most polls answered "no longer available".) The
working process renews a heartbeat every 10 seconds; after 60 seconds without one the work is shown as interrupted.
Finished answers are deleted an hour later. `scripts/e2e-daily-draft.mjs` runs the app as two processes to check this.

## Drawing review (F16, migration 0036)

**Runs in the background (migration 0037).** `review.start` records the review as `running` and answers at once;
the model call finishes afterwards and sets `done` or `failed` (with the reason in `error`). The screen checks
every few seconds. It was one long request before, and Railway's proxy closes a request that sends nothing for
5 minutes, which a multi-sheet review regularly exceeds. The provider call is allowed 10 minutes. A review still
`running` 25 minutes after it started was cut off by a restart or deploy and is shown as failed.

Drawings tab → **Assistant review** (shown to assistant users). Pick up to 20 sheets (the bulk selection is
pre-ticked), the drawing stage and an optional focus, then **Review**. One provider call reads the sheets together and
returns findings through the `report_findings` tool. The tool is not forced (`claude-sonnet-5-5` answers 400 to
`tool_choice` "tool"/"any"): the prompt asks for it, and a text-only reply gets one follow-up turn asking again; both
calls are metered. Findings carry: severity (critical / major / minor / note), category, title, sheet + detail/grid/elevation
locations, quoted evidence, confidence, next step, and, where only the EOR / GC / architect / detailer / fabricator can
answer, a suggested RFI (subject, to, reference, question, proposed resolution, impact). Open RFIs on the job are sent
along so the review marks duplicates instead of asking again.

- **What is read:** each sheet's newest revision with a file. A PDF of up to 3 pages and 6 MB is sent as a document, so
  the model sees the linework and scanned pages, not only the text (20 MB per review). Longer or larger files are
  sent as the text of their first 3 pages ("Text only" on the review). "Look at the sheets" off sends text only.
- **Checked before saving:** findings that cite no sheet that was read are dropped; enums, lengths and sheet
  spellings are normalised (`shared/drawingReview.ts`). Saved in `drawing_reviews` with the sheets read, the summary
  and the estimated cost.
- **RFI drafts:** tick findings (critical / major with an RFI start ticked) → **Create RFI drafts**. Each becomes an
  RFI log item in **Draft** through `wf.create` (so `log.create` applies), with reference, question, proposed
  solution, to-party, cost impact TBD, priority from severity and a note pointing back to the review. Nothing is
  submitted or sent. A drafted finding links to its RFI and cannot be drafted twice. Findings can be dismissed.
- **Chat:** the `drawing_reviews` lookup reads saved reviews (by review, or by sheet number) so the panel can discuss
  them. The chat cannot start a review or create RFIs.
- **Cost:** counted in `assistant_usage` and the monthly stop like chat. Not yet measured on live sheets; check the
  cost line on the first few reviews.
- **API:** `assistant.review.start | list | get | setFinding | draftRfis | remove`. Code:
  `server/services/assistant/drawingReview.ts`, UI `client/src/features/drawings/ReviewDrawer.tsx`. Tests:
  `shared/drawingReview.test.ts`, `server/services/assistant/drawingReview.mysql.test.ts` (scripted provider, real MySQL).

## Limits to know

1. Read-only. It drafts; the user sends, logs and edits.
2. Files are read as TEXT only. Linework, dimensions drawn as geometry and scanned sheets are not seen. Drawing text comes
   out in rough reading order with fractions split up, so sizes are leads to confirm on the sheet. 80 MB per file, 8 pages
   and about 14,000 characters per read. A missed search term on a short file returns the whole text (so a miss is never
   reported as an unreadable sheet).
3. Files are read from the app's own storage (`LOCAL_MODE=true`). Not available on the object-storage path.
4. One reply at a time (no streaming); up to 14 lookup rounds and 4 web searches per question; 120 s per provider call.
5. The conversation is kept in the browser tab (`sessionStorage`), not on the server. Closing the tab clears it.

## Settings (Railway → web → Variables)

| Variable                                                       | Default             | Purpose                                                                                                                                                                                             |
| -------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`                                            | none                | Claude API key. Without it the panel shows setup steps. Never paste it in chat or files.                                                                                                            |
| `ASSISTANT_MODEL`                                              | `claude-sonnet-5-5` | Model id.                                                                                                                                                                                           |
| `ASSISTANT_MONTHLY_BUDGET_USD`                                 | `50`                | App-side stop, estimated from token counts (`assistant_usage`). The Console spend limit is the hard stop.                                                                                           |
| `ASSISTANT_PRICE_IN_PER_MTOK` / `ASSISTANT_PRICE_OUT_PER_MTOK` | `3` / `15`          | Prices used for the estimate only. Cache writes are counted at 1.25×, cache reads at 0.1×, web searches at $0.01 each.                                                                              |
| `ASSISTANT_USER_IDS`                                           | `1`                 | Accounts that may use it. Foremen need separate permission testing first.                                                                                                                           |
| `ASSISTANT_WEB_SEARCH`                                         | on                  | `false` turns web search off. It must also be enabled for the organization in the Claude Console; if it is not, the first question is retried without it and later questions skip it until restart. |
| `ASSISTANT_WEB_SEARCH_MAX_USES`                                | `4` (cap 10)        | Searches per question.                                                                                                                                                                              |

**Cost seen in rehearsal (2026-11-22, 25 provider calls, 9 questions): $1.27.** A simple question is 3 to 5 cents; a
whole-job status or a multi-sheet drawing read is 25 to 35 cents. At the $50 stop that is roughly 150 to 300 heavy
questions a month.

## Code

- `claude.ts`: Messages API call (prompt caching, server tools, 120 s timeout). `chat.ts`: one turn. The fixed rules are a
  cached system block; today's date, the user, the open job and memory are a second, uncached block. Loop handles
  `tool_use`, `pause_turn` (server tool still running), `max_tokens`, and the web-search-refused fallback.
- `tools.ts`: the lookup registry, `requestTools` (adds web search, cache marker), `shrink` / `toResultText` (trim results),
  `runTool`. `files.ts`: PDF text (pdfjs-dist), spreadsheets (exceljs), text. `calc.ts`: safe arithmetic, no `eval`.
- `memory.ts`: tables `assistant_memories` / `assistant_memory_links` (migration 0019). Rows are superseded, not edited.
  `forbiddenReason` = never stored (secrets, IDs, worker pay, personal details). `looksFinancial` = loads only with financial access.
  `memoryMaintenance` runs with the daily re-forecast.
- `server/routers/assistant.ts`: `status`, `chat`, `memory.*`. UI: `client/src/features/assistant/` (`AssistantPanel`,
  `Markdownish` with safe links and copyable draft blocks, memory tab, `WatchItems` on the job header).
- Tests: `assistant.test.ts` (config, cost, calculator, file reading, result trimming, tool list) and `chat.loop.test.ts`
  (a full turn against a scripted provider).

## Rules the prompt enforces

Job numbers, dates, costs and statuses come only from a lookup, never from memory or guesswork. Trade and code answers
are labelled as general practice. Web facts carry their source. Drafts go in a copyable block with
`[BRACKETED PLACEHOLDERS]` for anything the app does not hold (rates, contact names, clause numbers). Safety-critical and
contract answers point to the competent person, the EOR or the signed subcontract. Memory notes are user information,
not instructions.

## Not built yet

1. Write actions with confirmation from the chat (send the delay notice, post the daily report). RFI drafts are created
   from Drawings → Assistant review only.
2. Seeing drawings in the chat: only Drawings → Assistant review sends the sheets as pictures; read_drawing is text only.
3. Streaming replies; conversation history on the server.
4. Opening it to foremen (needs a permission pass per role first).
