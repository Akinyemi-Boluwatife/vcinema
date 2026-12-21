import { env } from "cloudflare:workers";

export function getDB() {
  return env.DB;
}

export function getAvatarsBucket() {
  return env.AVATARS;
}

export function getPublicMediaUrl() {
  return (env.PUBLIC_MEDIA_URL || "https://media.vcinema.site").replace(/\/+$/, "");
}

export function isUniqueViolation(err) {
  const msg = String(err?.message || err?.cause?.message || "");
  return msg.includes("UNIQUE constraint failed") || msg.includes("SQLITE_CONSTRAINT_UNIQUE");
}

export function parseJsonArray(val) {
  if (Array.isArray(val)) return val;
  if (typeof val !== "string" || !val) return [];
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
