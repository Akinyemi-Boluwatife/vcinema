import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { env } from "cloudflare:workers";
import { getDB } from "./db";

export const SESSION_COOKIE = "vcinema_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

function getAuthSecret() {
  const secret = env.AUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error("AUTH_SECRET is not configured");
  }
  return new TextEncoder().encode(secret);
}

function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  };
}

export async function createSession(userId, email, response) {
  const sid = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE * 1000).toISOString();

  const db = getDB();
  await db
    .prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(sid, userId, expiresAt)
    .run();

  const token = await new SignJWT({ email: email ?? null, sid })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(getAuthSecret());

  const options = sessionCookieOptions();
  if (response) {
    response.cookies.set(SESSION_COOKIE, token, options);
  } else {
    const cookieStore = await cookies();
    cookieStore.set(SESSION_COOKIE, token, options);
  }

  return { sid, token };
}

export async function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  try {
    const { payload } = await jwtVerify(token, getAuthSecret(), {
      algorithms: ["HS256"],
    });
    if (typeof payload.sub !== "string" || typeof payload.sid !== "string") {
      return null;
    }
    return {
      sub: payload.sub,
      email: typeof payload.email === "string" ? payload.email : null,
      sid: payload.sid,
    };
  } catch {
    return null;
  }
}

export async function getSessionFromCookie() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

export async function clearSessionCookie() {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}

export async function revokeSession(sid) {
  if (!sid) return;
  const db = getDB();
  await db.prepare("DELETE FROM sessions WHERE id = ?").bind(sid).run();
}

export async function revokeAllUserSessions(userId) {
  if (!userId) return;
  const db = getDB();
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
}
