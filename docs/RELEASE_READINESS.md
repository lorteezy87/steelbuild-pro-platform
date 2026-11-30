# Release readiness (job tab: Readiness)

A go/no-go checklist for each sequence before a crew starts on it. One checklist per sequence.
Nothing on it is filled in from the rest of the job: each gate is set by hand by the person
releasing the work. The app then counts the open gates, works out the result and checks the record.

It is separate from schedule readiness (the gates on the Schedule tab), which holds a task's start
date until a drawing, material, fabrication or site record is complete.

## What is entered

- **Nine gates**, each Ready, Not ready or Not required: Approved drawings, Survey / embeds, Steel on
  site, Access / laydown, Crane pad / ground, Crane & rigging, Lift / safety plan, Crew & tools,
  EOR / RFI direction. A new checklist starts with every gate Not ready.
- **Review date** and a free-text **reference** (pre-task meeting, JHA number).
- **Clearing a blocker:** blocker owner, next action, action due.

## What is worked out

- **Open gates:** how many are Not ready. Not required does not hold a release.
- **Result:** Released once signed off; otherwise Blocked while any gate is open, or Ready for
  release when none is.
- **Record check:** blocked with no next action; action past due (against the company's current
  day); the sequence no longer exists. Two more are kept for records that predate the rules below:
  released with gates open, and released with no name or date.

## Rules the app enforces

- A sequence cannot be released while a gate is Not ready.
- The name and date on a release are the signed-in person and the company's current day. They are
  not typed.
- Gates are locked while a sequence is released. Withdraw the release to change one; that clears the
  name and date.
- A checklist belongs to a sequence of the same job. It cannot point at a task or at another job.
- Seeing the tab needs access to the job. Changing, releasing, withdrawing or removing needs the
  right to edit the job's tasks.
- Deleting a sequence or a job deletes its checklists.

Rules and wording live in `shared/release.ts`; the server side is `server/routers/release.ts`; the
table is `sequence_releases`.
