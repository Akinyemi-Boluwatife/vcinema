import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getDB } from "@/_lib/db";
import { createSession } from "@/_lib/session";
import {
  PW_RECOVERY_COOKIE,
  PW_RECOVERY_MAX_AGE,
} from "@/_lib/auth-cookies";

const DEFAULT_NEXT = "/searchMovies";
const VALID_TYPES = new Set(["email_verify", "password_reset"]);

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

export async function GET(request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const type = url.searchParams.get("type");

  if (!token || !type || !VALID_TYPES.has(type)) {
    return NextResponse.redirect(
      `${url.origin}/signin?error=auth_callback_failed`
    );
  }

  const db = getDB();
  const tokenHash = sha256Hex(token);
  const now = new Date().toISOString();

  const row = await db
    .prepare(
      "SELECT t.token_hash, t.user_id, t.type, t.next_path, t.expires_at, u.email FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND t.type = ?"
    )
    .bind(tokenHash, type)
    .first();

  if (!row) {
    return NextResponse.redirect(
      `${url.origin}/signin?error=auth_callback_failed`
    );
  }

  if (row.expires_at <= now) {
    await db
      .prepare("DELETE FROM auth_tokens WHERE token_hash = ?")
      .bind(tokenHash)
      .run();
    return NextResponse.redirect(
      `${url.origin}/signin?error=auth_callback_failed`
    );
  }

  const del = await db
    .prepare("DELETE FROM auth_tokens WHERE token_hash = ?")
    .bind(tokenHash)
    .run();

  if ((del.meta?.changes ?? 0) !== 1) {
    return NextResponse.redirect(
      `${url.origin}/signin?error=auth_callback_failed`
    );
  }

  await db
    .prepare(
      "UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?"
    )
    .bind(now, row.user_id)
    .run();

  const fallbackNext =
    type === "password_reset" ? "/reset-password" : DEFAULT_NEXT;
  const next = safeNext(
    url.searchParams.get("next") || row.next_path || fallbackNext
  );

  const response = NextResponse.redirect(`${url.origin}${next}`);
  await createSession(row.user_id, row.email, response);

  if (type === "password_reset") {
    response.cookies.set(PW_RECOVERY_COOKIE, "1", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: PW_RECOVERY_MAX_AGE,
    });
  }

  return response;
}
