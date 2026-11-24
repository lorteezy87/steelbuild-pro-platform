import { and, eq } from "drizzle-orm";
import { notifications, users } from "../../drizzle/schema";
import { getSetting, setSetting } from "../bootstrap";
import { db } from "../db";

const MARKER = "backup_failure_alerted_on";

/**
 * In-app notice to every active administrator when the off-site backup fails. At most one per UTC day, so an
 * outage that lasts all day (the check runs hourly) does not bury the inbox. Written directly rather than
 * through notification preferences: a missing backup is not something to opt out of.
 */
export async function alertBackupFailure(
  message: string,
  today = new Date().toISOString().slice(0, 10)
): Promise<number> {
  if ((await getSetting<string | null>(MARKER, null)) === today) return 0;
  const d = await db();
  const admins = await d
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.isActive, true)));
  if (!admins.length) return 0;
  await d.insert(notifications).values(
    admins.map(({ id }) => ({
      userId: id,
      title: "Off-site backup failed",
      body: `The scheduled backup did not complete: ${message.slice(0, 300)}. It retries every hour. Until one succeeds, recent work is not protected off-site.`,
      link: null,
    }))
  );
  await setSetting(MARKER, today);
  return admins.length;
}
