import { cache } from "react";
import { getDB } from "./db";
import { getSessionFromCookie } from "./session";

export const auth = cache(async () => {
  const session = await getSessionFromCookie();
  if (!session) return { user: null };

  const db = getDB();
  const row = await db
    .prepare(
      "SELECT s.user_id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?"
    )
    .bind(session.sid, new Date().toISOString())
    .first();

  if (!row) return { user: null };
  return { user: { id: row.user_id, email: row.email ?? null } };
});
