# Financial summary repair

## Changed behavior

The financial summary no longer derives erected tons from planned tons multiplied by schedule percent complete. It queries daily-report progress belonging to the current job, joins a report belonging to the same job, and requires both approved report status and posted progress. Recorded tons are summed once per progress row. Productivity ratios use that unrounded recorded sum, not schedule progress or planned quantities. The UI explicitly labels the basis as recorded, approved, posted production.

No posted progress records means unknown production, not an invented zero. A posted row with pieces above zero and no positive tonnage is treated as incomplete weight data: known tons remain available as a subtotal, but actual total tons and productivity ratios are null. Explicit zero tons with zero pieces remains a recorded zero and produces no divide-by-zero ratio. The existing non-null, zero-default weight field cannot establish whether every piece has been weighed or whether all work has been reported. Positive weights can also be partial; this repair cannot detect that without new provenance inputs.

Missing projected final cost now remains null. Margin, margin percentage, and estimated remaining cost also remain null, and the UI uses neutral styling and explains that an estimate is required. An explicitly stored zero remains zero. No project state or 100% progress is treated as proof of final accounting closeout. A stored estimate below recorded actual costs produces a negative remaining estimate and a review warning rather than hiding the inconsistency by clamping it.

## Meaning and limits of the values

- Actual cost retains existing policy: submitted, approved, or invoiced labor; approved or invoiced costable expenses; and equipment on approved daily reports. Submitted labor is therefore provisional. This is the application's recorded cost basis, not a certified general-ledger balance.
- Final cost uses the stored project estimate. Existing Reforecast calculates cost divided by progress, or budget before progress starts. It does not model activity-specific remaining work, crew productivity, future rates, procurement, or outstanding obligations. The UI discloses this limitation.
- Remaining cost is stored final estimate minus current recorded actual cost. It is not a separately estimated remaining-work budget. Forecasts may be stale until reforecast runs.
- Commitments are unavailable (`null`), not zero: no purchase-order or subcontract commitment ledger is present. Equipment assignments, budgets, pending change orders, and outstanding backcharges are not substituted for commitments.
- Lump-sum earned revenue still follows schedule percent complete; T&M/unit-price revenue still follows existing billable amounts. This repair changes the physical-production basis, not revenue recognition policy.
- Change-order and backcharge classification still depends on workflow state display names (`Approved`, `Billed`, `Recovered`, `Withdrawn`). The current workflow schema has only names and broad start/active/end categories, not stable financial-role identifiers. Renaming or localizing these states can change financial classification. Safely fixing that requires an explicit financial-role model, data migration, admin configuration, and tests; no role is guessed from terminal status because rejected and approved outcomes are both terminal.

## Validation

`node_modules/.bin/vitest.cmd run server/routers/financials.test.ts server/services/financialMetrics.test.ts` passes 9 tests. Helper tests were added and observed failing before implementation. Coverage includes unavailable forecast, explicit zero estimate, below-actual estimate, actual-ton productivity, missing weight subtotal, no records, recorded zero, and the router's approved + posted + same-project SQL predicates. Tests use an in-memory query double and inspect Drizzle-generated SQL; no production database was accessed. They do not replace a database integration test or final live posting acceptance checks.

The only direct consumer of the financial summary's forecast and production fields was `client/src/pages/job/Financials.tsx`, updated to handle null without arithmetic coercion or green success styling. Existing formatters already render null as an em dash. Project-level Overview reads the separate project estimate, which was already nullable and safely formatted.
