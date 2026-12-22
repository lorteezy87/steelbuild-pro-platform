# Expense reports

An expense report groups one person's expenses for a trip or a period, sends them for approval together,
exports as a PDF and records the reimbursement. Screens: `/expenses?tab=reports`, `/expenses/reports/:id`,
and Approvals > Expenses > Reports to reimburse.

- **The expense holds the money.** `expense_reports` keeps the title, dates, purpose, cash advance and payment
  record. Amounts, approvals and job cost stay on `expenses`, so posting and invoicing work as before.
- **State is worked out, not stored** (`shared/expenseReports.ts`): draft, submitted, returned, approved, paid.
  A report can be changed only while it is a draft or returned.
- **Approval is per job.** Each expense is decided by an approver of its job. A reviewer sees only the lines on
  jobs they review. Marking a report reimbursed needs financial access on all of its jobs, and nobody but an
  admin can do it for their own report. It records the payment and sends no money.
- **Miles and days.** Admin > Codes sets how a code is entered and its rate. A saved line keeps the rate it was
  entered at. The Mileage rate must be updated when the IRS changes it.
- **Due to employee** = total, less lines on the company card, less the cash advance.
- **Checks** (missing receipt from $75 or for lodging, over 60 days old, outside the dates, possible duplicate)
  are notes for the approver. They do not stop a report.
- **The PDF** is built in the browser with pdf-lib (`client/src/features/expenses/reportPdf.ts`). Receipts are
  added as numbered pages; one that cannot be read is named on the report and in a message.
