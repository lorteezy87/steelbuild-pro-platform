# Schedule, equipment and safety rules added in phase 3

Five rules and two agents, all switchable and mutable like every other rule (see `AGENT_RULES.md`).

| Agent     | Rule            | Raises when                                                                                                                | Window setting (default)      | High severity when               | Approve does                           |
| --------- | --------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------- | -------------------------------------- |
| Schedule  | `blocked`       | A not-started task starts inside the window and a finish-to-start predecessor is not done and will not be by then          | `BLOCKED_WINDOW_DAYS` (7)     | 3 days or less, or critical path | Notifies both tasks' people and the PM |
| Schedule  | `unassigned`    | A not-started sequence starts inside the window with no person, crew, crew role or company on it or under it               | `UNASSIGNED_WINDOW_DAYS` (10) | 5 days or less                   | Notifies the PM                        |
| Equipment | `unbooked`      | A task starting inside the window has equipment on it and no live booking on that job covers every day of it               | `EQUIPMENT_WINDOW_DAYS` (14)  | 5 days or less, or critical path | Notifies the PM                        |
| Equipment | `overlap`       | One piece of equipment has two live bookings on the same days inside the window                                            | `EQUIPMENT_OVERLAP_DAYS` (21) | 7 days or less                   | Notifies both jobs' PMs                |
| Safety    | `cert_expiring` | Someone on this week's or a later roster for an active job holds a certification that expired or expires inside the window | `CERT_WINDOW_DAYS` (30)       | Any card already expired         | Notifies the person and the PM         |

How each is judged:

- **blocked.** A predecessor holds work up when it is not done and has no finish date, is already past its finish, or finishes too late for the successor's start. Lag is counted as the scheduler counts it: signed, in working days on the job's calendar, so a successor may start on working day finish + lag + 1 at the earliest. Only finish-to-start links are read. One finding per successor, naming every predecessor that holds it.
- **unassigned.** Equipment alone does not count as someone doing the work. Assignments on tasks directly under the sequence count for the sequence.
- **unbooked.** Several bookings back to back cover a task; a gap of one day does not. Cancelled and released bookings hold nothing. One finding per task and machine.
- **overlap.** Uses the equipment calendar's own definition of a conflict (`shared/equipmentCal.ts`). One finding per pair of bookings, placed on an active job; the other job's PM is told by the reminder.
- **cert_expiring.** One finding per person per job, listing every card. Seen and decided only by people with `time.approve` on the job, the same people who keep certifications. The job's PM is the card's owner, so the raise notification and reminders reach someone who can see it. Cards with no expiry date are ignored.

Not built yet from the blueprint's list of nine: schedule-of-values lines with no task, idle bookings, lift plans, missing safety forms, and the equipment stage in the linked-risk chain. None of the five new rules is replayed under Tune and replay.

## Tests

- `server/services/agents/cardControls.test.ts`: the predecessor and booking-cover logic.
- `server/services/agents/agents6.mysql.test.ts`: each rule raising and clearing, who sees certification findings, thresholds, mutes.
- `server/services/agents/agents.mysql.test.ts`: two counts updated, because its seed has a sequence two days out with nobody assigned.
