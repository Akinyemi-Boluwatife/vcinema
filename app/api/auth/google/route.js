import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { getDB, isUniqueViolation } from "@/_lib/db";
import { createSession } from "@/_lib/session";

const GOOGLE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs")
);
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

export async function POST(request) {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  if (!clientId) {
    return NextResponse.json(
      { error: "Google sign-in is not configured." },
      { status: 500 }
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const { credential, nonce } = body ?? {};
  if (
    typeof credential !== "string" ||
    !credential ||
    typeof nonce !== "string" ||
    !nonce
  ) {
    return NextResponse.json(
      { error: "Missing Google credential or nonce." },
      { status: 400 }
    );
  }

  let payload;
  try {
    ({ payload } = await jwtVerify(credential, GOOGLE_JWKS, {
      issuer: GOOGLE_ISSUERS,
      audience: clientId,
    }));
  } catch {
    return NextResponse.json(
      { error: "Invalid Google ID token." },
      { status: 401 }
    );
  }

  if (
    typeof payload.nonce !== "string" ||
    payload.nonce !== sha256Hex(nonce)
  ) {
    return NextResponse.json(
      { error: "Invalid sign-in nonce." },
      { status: 401 }
    );
  }

  const googleSub = typeof payload.sub === "string" ? payload.sub : null;
  const email =
    typeof payload.email === "string"
      ? payload.email.trim().toLowerCase()
      : null;
  const emailVerified = payload.email_verified === true;
  const name =
    typeof payload.name === "string" ? payload.name.trim() || null : null;
  const picture =
    typeof payload.picture === "string" ? payload.picture : null;

  if (!googleSub || !email) {
    return NextResponse.json(
      { error: "Google account did not provide required profile info." },
      { status: 400 }
    );
  }

  const db = getDB();
  const now = new Date().toISOString();

  let user = await db
    .prepare("SELECT id, email FROM users WHERE google_sub = ?")
    .bind(googleSub)
    .first();

  if (!user && emailVerified) {
    const existingByEmail = await db
      .prepare("SELECT id, email FROM users WHERE email = ? COLLATE NOCASE")
      .bind(email)
      .first();

    if (existingByEmail) {
      await db.batch([
        db
          .prepare(
            "UPDATE users SET google_sub = ?, email_verified = 1, updated_at = ? WHERE id = ?"
          )
          .bind(googleSub, now, existingByEmail.id),
        db
          .prepare(
            "INSERT OR IGNORE INTO profiles (id, name, image) VALUES (?, ?, ?)"
          )
          .bind(existingByEmail.id, name, picture),
      ]);
      user = existingByEmail;
    }
  }

  if (!user) {
    const userId = crypto.randomUUID();
    try {
      await db.batch([
        db
          .prepare(
            "INSERT INTO users (id, email, email_verified, google_sub) VALUES (?, ?, ?, ?)"
          )
          .bind(userId, email, emailVerified ? 1 : 0, googleSub),
        db
          .prepare(
            "INSERT OR IGNORE INTO profiles (id, name, image) VALUES (?, ?, ?)"
          )
          .bind(userId, name, picture),
      ]);
    } catch (err) {
      if (isUniqueViolation(err)) {
        return NextResponse.json(
          { error: "An account with this email already exists." },
          { status: 409 }
        );
      }
      throw err;
    }
    user = { id: userId, email };
  } else {
    await db
      .prepare(
        "INSERT OR IGNORE INTO profiles (id, name, image) VALUES (?, ?, ?)"
      )
      .bind(user.id, name, picture)
      .run();
  }

  const response = NextResponse.json({ ok: true });
  await createSession(user.id, user.email, response);
  return response;
}
