"use server";
import { createHash, randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { headers, cookies } from "next/headers";
import { auth } from "./auth";
import { getDB, isUniqueViolation } from "./db";
import { hashPassword, verifyPassword } from "./password";
import {
  createSession,
  getSessionFromCookie,
  clearSessionCookie,
  revokeSession,
  revokeAllUserSessions,
} from "./session";
import { sendVerificationEmail, sendPasswordResetEmail } from "./email";
import { refreshData } from "./cache";
import { updateMyProfile } from "./profiles";
import { PW_RECOVERY_COOKIE } from "./auth-cookies";

const MIN_PASSWORD = 8;
const DEFAULT_NEXT = "/searchMovies";
const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

function safeNext(value) {
  if (typeof value !== "string") return DEFAULT_NEXT;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return DEFAULT_NEXT;
  }
  return value;
}

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function getOrigin() {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "");
  if (siteUrl) return siteUrl;
  const h = await headers();
  return h.get("origin") || "https://vcinema.site";
}

export async function signInWithCredentials({ email, password, next }) {
  const { user } = await auth();
  if (user) redirect(safeNext(next));

  const normalizedEmail =
    typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!normalizedEmail || typeof password !== "string" || !password) {
    return { error: "Invalid email or password." };
  }

  const db = getDB();
  const row = await db
    .prepare(
      "SELECT id, email, email_verified, password_hash FROM users WHERE email = ? COLLATE NOCASE"
    )
    .bind(normalizedEmail)
    .first();

  if (!row) {
    return { error: "Invalid email or password." };
  }

  if (row.password_hash === null) {
    return {
      error:
        'This account does not have a password set. Use "Forgot password" to set a new password, or sign in with Google.',
    };
  }

  const valid = await verifyPassword(password, row.password_hash);
  if (!valid) {
    return { error: "Invalid email or password." };
  }

  if (!row.email_verified) {
    return {
      error:
        "Please verify your email before signing in. Check your inbox for the confirmation link.",
    };
  }

  await createSession(row.id, row.email);
  redirect(safeNext(next));
}

export async function signUpWithCredentials({ name, email, password, next }) {
  const { user } = await auth();
  if (user) redirect(safeNext(next));

  if (!password || password.length < MIN_PASSWORD) {
    return { error: `Password must be at least ${MIN_PASSWORD} characters.` };
  }

  const normalizedEmail =
    typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!normalizedEmail) {
    return { error: "Email is required." };
  }

  const db = getDB();
  const origin = await getOrigin();
  const safe = safeNext(next);

  const existing = await db
    .prepare(
      "SELECT id, email, email_verified FROM users WHERE email = ? COLLATE NOCASE"
    )
    .bind(normalizedEmail)
    .first();

  if (existing) {
    if (!existing.email_verified) {
      const rawToken = randomBytes(32).toString("hex");
      const tokenHash = sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + VERIFY_TOKEN_TTL_MS).toISOString();
      await db.batch([
        db
          .prepare(
            "DELETE FROM auth_tokens WHERE user_id = ? AND type = 'email_verify'"
          )
          .bind(existing.id),
        db
          .prepare(
            "INSERT INTO auth_tokens (token_hash, user_id, type, next_path, expires_at) VALUES (?, ?, 'email_verify', ?, ?)"
          )
          .bind(tokenHash, existing.id, safe, expiresAt),
      ]);
      const verifyUrl = `${origin}/auth/callback?token=${rawToken}&type=email_verify&next=${encodeURIComponent(safe)}`;
      await sendVerificationEmail(existing.email, verifyUrl);
    }
    return { ok: true, message: "Check your email to confirm your account." };
  }

  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(password);
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + VERIFY_TOKEN_TTL_MS).toISOString();

  try {
    await db.batch([
      db
        .prepare(
          "INSERT INTO users (id, email, email_verified, password_hash) VALUES (?, ?, 0, ?)"
        )
        .bind(userId, normalizedEmail, passwordHash),
      db
        .prepare("INSERT INTO profiles (id, name) VALUES (?, ?)")
        .bind(userId, name?.trim() || null),
      db
        .prepare(
          "INSERT INTO auth_tokens (token_hash, user_id, type, next_path, expires_at) VALUES (?, ?, 'email_verify', ?, ?)"
        )
        .bind(tokenHash, userId, safe, expiresAt),
    ]);
  } catch (err) {
    if (isUniqueViolation(err)) {
      return { ok: true, message: "Check your email to confirm your account." };
    }
    throw err;
  }

  const verifyUrl = `${origin}/auth/callback?token=${rawToken}&type=email_verify&next=${encodeURIComponent(safe)}`;
  await sendVerificationEmail(normalizedEmail, verifyUrl);

  return { ok: true, message: "Check your email to confirm your account." };
}

export async function signOutAction() {
  const session = await getSessionFromCookie();
  if (session?.sid) {
    await revokeSession(session.sid);
  }
  await clearSessionCookie();
  const cookieStore = await cookies();
  cookieStore.delete(PW_RECOVERY_COOKIE);
  redirect("/signin");
}

export async function requestPasswordReset({ email }) {
  const normalizedEmail =
    typeof email === "string" ? email.trim().toLowerCase() : "";

  if (normalizedEmail) {
    const db = getDB();
    const row = await db
      .prepare("SELECT id, email FROM users WHERE email = ? COLLATE NOCASE")
      .bind(normalizedEmail)
      .first();

    if (row) {
      const origin = await getOrigin();
      const rawToken = randomBytes(32).toString("hex");
      const tokenHash = sha256Hex(rawToken);
      const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS).toISOString();

      await db.batch([
        db
          .prepare(
            "DELETE FROM auth_tokens WHERE user_id = ? AND type = 'password_reset'"
          )
          .bind(row.id),
        db
          .prepare(
            "INSERT INTO auth_tokens (token_hash, user_id, type, next_path, expires_at) VALUES (?, ?, 'password_reset', '/reset-password', ?)"
          )
          .bind(tokenHash, row.id, expiresAt),
      ]);

      const resetUrl = `${origin}/auth/callback?token=${rawToken}&type=password_reset&next=/reset-password`;
      await sendPasswordResetEmail(row.email, resetUrl);
    }
  }

  return {
    ok: true,
    message: "If that email exists, a reset link is on its way.",
  };
}

export async function setNewPassword({ password, currentPassword }) {
  if (!password || password.length < MIN_PASSWORD) {
    return { error: `Password must be at least ${MIN_PASSWORD} characters.` };
  }

  const { user } = await auth();
  if (!user) return { error: "Not authenticated." };

  const db = getDB();
  const cookieStore = await cookies();
  const isRecovery = cookieStore.get(PW_RECOVERY_COOKIE)?.value === "1";

  if (!isRecovery) {
    if (!currentPassword) {
      return { error: "Enter your current password to confirm the change." };
    }
    const row = await db
      .prepare("SELECT password_hash FROM users WHERE id = ?")
      .bind(user.id)
      .first();
    if (!row?.password_hash) {
      return { error: "Current password is incorrect." };
    }
    const valid = await verifyPassword(currentPassword, row.password_hash);
    if (!valid) {
      return { error: "Current password is incorrect." };
    }
  }

  const newHash = await hashPassword(password);
  const now = new Date().toISOString();
  await db
    .prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
    .bind(newHash, now, user.id)
    .run();

  await revokeAllUserSessions(user.id);
  await createSession(user.id, user.email);

  if (isRecovery) {
    cookieStore.delete(PW_RECOVERY_COOKIE);
  }
  redirect("/searchMovies");
}

export async function updateProfileSettings(values) {
  const { user } = await auth();
  if (!user) return { error: "Not authenticated." };
  const result = await updateMyProfile(values);
  if (result?.error) return result;
  refreshData();
  return { ok: true };
}
