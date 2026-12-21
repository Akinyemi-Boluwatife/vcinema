import { cache } from "react";
import { unstable_cache } from "next/cache";
import { auth } from "./auth";
import { PUBLIC_TAG, PUBLIC_TTL } from "./cache";
import {
  getDB,
  getPublicMediaUrl,
  isUniqueViolation,
  parseJsonArray,
} from "./db";

const RESERVED = Object.freeze(new Set([
  "admin",
  "api",
  "auth",
  "c",
  "u",
  "signin",
  "signup",
  "signout",
  "forgot-password",
  "reset-password",
  "searchmovies",
  "watchedmovies",
  "moviedetails",
  "stats",
  "lists",
  "profile",
  "settings",
  "about",
  "help",
  "support",
  "terms",
  "privacy",
  "_next",
  "favicon",
]));

const USERNAME_RE = /^[a-z0-9_-]{3,24}$/;

export function ownedAvatarPath(url) {
  if (typeof url !== "string") return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const expected = new URL(getPublicMediaUrl());
  if (parsed.origin !== expected.origin) return null;
  const key = parsed.pathname.replace(/^\/+/, "");
  if (!key.startsWith("avatars/")) return null;
  return key;
}

async function validateUsername(raw) {
  const value = (raw ?? "").trim().toLowerCase();
  if (!USERNAME_RE.test(value)) {
    return {
      ok: false,
      error: "3–24 chars, letters, numbers, underscore or hyphen only.",
    };
  }
  if (RESERVED.has(value)) {
    return { ok: false, error: "That username is reserved." };
  }
  return { ok: true, value };
}

function toProfile(row) {
  return {
    id: row.id,
    name: row.name ?? null,
    image: row.image ?? null,
    username: row.username ?? null,
    isPublic: !!row.is_public,
    showWatched: !!row.show_watched,
    showStats: !!row.show_stats,
    createdAt: row.created_at,
  };
}

function toWatched(row) {
  return {
    imdbID: row.imdb_id,
    title: row.title,
    poster: row.poster,
    year: row.year,
    imdbRating: row.imdb_rating,
    userRating: row.user_rating,
    runtime: row.runtime,
    status: row.status,
    genres: parseJsonArray(row.genres),
    director: row.director ?? null,
    actors: parseJsonArray(row.actors),
    watchedAt: row.watched_at ?? null,
  };
}

function toCollection(row, extra = {}) {
  return {
    id: row.id,
    userId: row.user_id,
    title: row.title,
    description: row.description ?? "",
    isPublic: !!row.is_public,
    publicSlug: row.public_slug ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...extra,
  };
}

export const getMyProfile = cache(async () => {
  const { user } = await auth();
  if (!user) return null;
  const data = await getDB()
    .prepare("SELECT * FROM profiles WHERE id = ?")
    .bind(user.id)
    .first();
  return data ? toProfile(data) : null;
});

export async function updateMyProfile({
  username,
  isPublic,
  showWatched,
  showStats,
}) {
  const { user } = await auth();
  if (!user) return { error: "Not authenticated." };

  const sets = ["updated_at = ?"];
  const binds = [new Date().toISOString()];

  if (username !== undefined && username !== null && username !== "") {
    const v = await validateUsername(username);
    if (!v.ok) return { error: v.error };
    sets.push("username = ?");
    binds.push(v.value);
  } else if (username === null || username === "") {
    sets.push("username = ?");
    binds.push(null);
  }

  if (isPublic !== undefined) {
    sets.push("is_public = ?");
    binds.push(isPublic ? 1 : 0);
  }
  if (showWatched !== undefined) {
    sets.push("show_watched = ?");
    binds.push(showWatched ? 1 : 0);
  }
  if (showStats !== undefined) {
    sets.push("show_stats = ?");
    binds.push(showStats ? 1 : 0);
  }

  binds.push(user.id);

  try {
    await getDB()
      .prepare(`UPDATE profiles SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...binds)
      .run();
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { error: "Username already taken." };
    }
    return { error: error?.message || "Failed to update profile." };
  }
  return { ok: true };
}

const fetchPublicProfile = unstable_cache(
  async (value) => {
    const data = await getDB()
      .prepare(
        "SELECT * FROM profiles WHERE username = ? COLLATE NOCASE AND is_public = 1",
      )
      .bind(value)
      .first();
    return data ? toProfile(data) : null;
  },
  ["public-profile"],
  { tags: [PUBLIC_TAG], revalidate: PUBLIC_TTL },
);

const fetchPublicWatched = unstable_cache(
  async (userId) => {
    const { results } = await getDB()
      .prepare(
        "SELECT * FROM watched_movies WHERE user_id = ? AND status = 'watched' ORDER BY watched_at DESC NULLS LAST",
      )
      .bind(userId)
      .all();
    return (results ?? []).map(toWatched);
  },
  ["public-watched"],
  { tags: [PUBLIC_TAG], revalidate: PUBLIC_TTL },
);

const fetchPublicCollections = unstable_cache(
  async (userId) => {
    const db = getDB();
    const { results: collections } = await db
      .prepare(
        "SELECT * FROM collections WHERE user_id = ? AND is_public = 1 ORDER BY updated_at DESC",
      )
      .bind(userId)
      .all();

    const rows = collections ?? [];
    if (!rows.length) return [];

    const ids = rows.map((r) => r.id);
    const { results: items } = await db
      .prepare(
        "SELECT collection_id, poster, position FROM collection_items WHERE collection_id IN (SELECT value FROM json_each(?)) ORDER BY position ASC",
      )
      .bind(JSON.stringify(ids))
      .all();

    const meta = new Map();
    for (const id of ids) meta.set(id, { count: 0, coverPoster: null });
    for (const it of items ?? []) {
      const m = meta.get(it.collection_id);
      if (!m) continue;
      m.count += 1;
      if (m.coverPoster == null && it.poster && it.poster !== "N/A") {
        m.coverPoster = it.poster;
      }
    }

    return rows.map((r) =>
      toCollection(r, {
        itemCount: meta.get(r.id).count,
        coverPoster: meta.get(r.id).coverPoster,
      }),
    );
  },
  ["public-collections"],
  { tags: [PUBLIC_TAG], revalidate: PUBLIC_TTL },
);

export const getPublicProfileByUsername = cache(async (username) => {
  if (!username) return null;
  await auth();
  const value = String(username).trim().toLowerCase();
  if (!USERNAME_RE.test(value)) return null;

  return fetchPublicProfile(value);
});

export const getPublicWatched = cache(async (username) => {
  await auth();
  const profile = await getPublicProfileByUsername(username);
  if (!profile || !profile.showWatched) return [];

  return fetchPublicWatched(profile.id);
});

export const getPublicCollections = cache(async (username) => {
  await auth();
  const profile = await getPublicProfileByUsername(username);
  if (!profile) return [];
  return fetchPublicCollections(profile.id);
});
