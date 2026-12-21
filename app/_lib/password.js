import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 64;
const SALT_BYTES = 16;

function deriveKey(plain, salt, keyLength) {
  return new Promise((resolve, reject) => {
    scrypt(plain, salt, keyLength, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export async function hashPassword(plain) {
  const saltHex = randomBytes(SALT_BYTES).toString("hex");
  const derived = await deriveKey(plain, saltHex, KEY_LENGTH);
  return `scrypt$${saltHex}$${derived.toString("hex")}`;
}

export async function verifyPassword(plain, stored) {
  if (typeof plain !== "string" || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;

  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;

  const expected = Buffer.from(hashHex, "hex");
  if (expected.length === 0) return false;

  const derived = await deriveKey(plain, saltHex, expected.length);
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}
