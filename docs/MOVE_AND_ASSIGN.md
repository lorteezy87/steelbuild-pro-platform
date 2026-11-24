# Moving and assigning sequences & tasks

## Move

- **Drag the ⠿ grip** (Sequences & Tasks grid or Gantt WBS pane). Orange line above/below = place there; orange fill = drop _into_ that sequence/summary. Subtasks travel with their parent.
- **Several rows:** check them (Shift-click for a range), then drag any checked grip or use **Move to…** in the dark bulk bar.
- **Row menu (…):** Move to sequence…, Indent, Outdent, Move up/down.
- **Keyboard:** focus a row, Alt+↑/↓ move, Alt+→ indent, Alt+← outdent, Space check, Enter open.
- Drag is off while filters are active (hidden rows make the drop position ambiguous). Clear filters first.
- Moving rows under a task that has predecessor/successor links turns it into a summary. Summaries roll up from their tasks and can't carry logic, so you'll be asked to confirm removing those links.

## Assign

- Click the **Assignments** cell (grid), **Crew** column (Gantt) or the crew line on a **Board** card.
- Search people, crew roles or equipment. Click to add; click again (or ×) to remove. Set allocation % per assignment; crew roles use 100% per head (400% = 4-person crew).
- On a sequence/summary row the picker applies to **every detail task under it**. Coverage shows as n/N. Workload only counts detail tasks.
- **Bulk:** check rows → **Assign…**. **Clear all** removes every assignment from the covered tasks.

## Shift a whole sequence

- **Gantt:** drag the sequence/summary bar left or right. All child bars preview the move; release to shift by whole work days (weekends/holidays skipped).
- **Grid:** row menu → **Shift sequence dates…**, or bulk bar → **Shift dates…**, enter ±N work days.
- Automatic tasks get _Start No Earlier Than_ = current start ± N. Manual tasks shift both dates. MSO/MFO/FNLT dates shift too.
- Started or complete tasks keep their actual dates. If a predecessor outside the selection (or the job start date) still holds a task, the toast tells you which.

## Field notes

- Shifting a sequence does **not** move need-by dates on loads already entered on the Deliveries tab (the default need date is set only when a load is created). After a shift, update those need dates and let the fabricator know.
- Removing links during a move can change the critical path. Re-link the detail tasks if the erection logic still applies.
