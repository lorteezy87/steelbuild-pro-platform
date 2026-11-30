# Multi-flight stair sets

The Model tab's Auto builder can build every switchback stair on a job in one pass, from the
current stair sheets. It works from a **stair layout profile**: job data that names each stair's
sheets, levels and riser counts. Nothing about any particular job is in the source code.

## What a profile is

A JSON file, stored with the job's model settings (`model_jobs.data.stairProfiles`).

| Field                                             | Meaning                                                                                                       |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `ns`                                              | 2–16 lower-case letters/digits. Prefixes every component identity. Never change it after pieces are verified. |
| `title`                                           | Name on screen and in verification groups (`<title> <stair name>`).                                           |
| `marker` (optional)                               | A word that must appear in a sheet's text for it to count as this job's sheet.                                |
| `profiles[].number`, `name`                       | Stair number (1–12) and name.                                                                                 |
| `prefix`, `sheetCount`                            | The stair's sheets are `<prefix>01` … `<prefix>NN`.                                                           |
| `extraSheets`                                     | Sheets that belong to the stair but do not follow the prefix.                                                 |
| `plan`, `elevation`                               | Both must be present, with at least three matching elevations, or the stair is not built.                     |
| `levels`, `risers`                                | Walking-surface elevations in feet, bottom to top; one riser count per flight.                                |
| `width`, `separation`, `landingDepth`, `envelope` | Feet. Lane width, lane spacing, landing depth, run footprint.                                                 |
| `envelopes` (optional)                            | Per-flight footprint where it differs; `null` keeps the default.                                              |
| `notes` (optional)                                | Cautions shown on that stair every time it is built.                                                          |

Model tab → Auto builder → **Multi-flight stair assemblies**: Import profile, Replace profile,
Download profile, Download blank template.

## What it is not

The profile gives bounded reconstruction priors. Placement, flight association, landing
footprints, supports and rails are estimates, shown in orange and listed per component. It is not
verified coordinates and not a general drawing recognizer.

## Identity rules

- Component identities are `<ns>-<stair>-flight-<n>` and `<ns>-<stair>-landing-<n>`; verification
  and erection records are keyed `<ns>:<piece>`.
- Replacing a profile is refused if its `ns` differs from the job's saved stairs, because that
  would detach verified and erected pieces from their records.
- Migration 0029 moved drafts saved by the earlier single-job builder to the generic key and kept
  their old key as `ns`. Their identities and fingerprints are unchanged.
