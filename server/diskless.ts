import { fileStoreConfig } from "./fileStore";

/**
 * DISKLESS=true says this server has no disk that outlives a restart or is shared between processes
 * (no mounted volume). That is what running more than one process needs: anything written to the
 * local disk is seen by one process only and is gone at the next deploy.
 *
 * With it on:
 * - uploaded files are read from the bucket only (no fallback to a disk copy that another process
 *   would not have);
 * - backups build each archive in a temporary folder and remove it afterwards;
 * - the key that opens company settings must come from CONTROL_SECRET_KEY;
 * - the server refuses to start if any of that is not in place, rather than starting and losing data.
 */
export const diskless = (env: NodeJS.ProcessEnv = process.env) =>
  env.DISKLESS?.trim() === "true";

/** What is missing for DISKLESS to be safe. Empty when it is. Names settings only, never values. */
export function disklessProblems(
  env: NodeJS.ProcessEnv = process.env
): string[] {
  const problems: string[] = [];
  if (!env.CONTROL_DATABASE_URL?.trim())
    problems.push("CONTROL_DATABASE_URL is not set (the company registry)");
  if (!env.CONTROL_SECRET_KEY?.trim())
    problems.push(
      "CONTROL_SECRET_KEY is not set (the key that opens company settings)"
    );
  try {
    if (!fileStoreConfig(env))
      problems.push("FILES_S3_* is not set (uploaded files need the bucket)");
  } catch (error) {
    problems.push(
      error instanceof Error ? error.message : "FILES_S3_* is incomplete"
    );
  }
  return problems;
}

/** Stops the start-up when DISKLESS is on and something would still need the disk. */
export function assertDisklessReady(env: NodeJS.ProcessEnv = process.env) {
  if (!diskless(env)) return;
  const problems = disklessProblems(env);
  if (problems.length)
    throw new Error(
      `DISKLESS is on but this server still needs a disk: ${problems.join("; ")}`
    );
}
