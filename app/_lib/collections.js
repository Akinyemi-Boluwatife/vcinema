"use server";
import { auth } from "./auth";
import { refreshData } from "./cache";
import { getDB, isUniqueViolation } from "./db";
import { generateSlug } from "./slug";
import { toCollection } from "./collections-data";

async function trySlug(db, id, userId, remaining = 3) {
  if (remaining <= 0) throw new Error("Could not generate unique slug");
  const slug = generateSlug();
  try {
    await db
      .prepare(
        "UPDATE collections SET is_public = 1, public_slug = ?, updated_at = ? WHERE id = ? AND user_id = ?",
      )
      .bind(slug, new Date().toISOString(), id, userId)
      .run();
    return { isPublic: true, publicSlug: slug };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return trySlug(db, id, userId, remaining - 1);
  }
}

export async function listMyCollections() {
  const { user } = await auth();
  if (!user) return [];

  const db = getDB();
  const { results: collections } = await db
    .prepare(
      "SELECT * FROM collections WHERE user_id = ? ORDER BY updated_at DESC",
    )
    .bind(user.id)
    .all();

  const rows = collections ?? [];
  if (!rows.length) return [];

  const ids = rows.map((r) => r.id);
  const { results: items } = await db
    .prepare(
      "SELECT collection_id, imdb_id, poster, position FROM collection_items WHERE collection_id IN (SELECT value FROM json_each(?)) ORDER BY position ASC",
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
}

export async function createCollection({ title, description }) {
  const { user } = await auth();
  if (!user) throw new Error("Not authenticated");
  const clean = (title ?? "").trim().slice(0, 120);
  if (!clean) throw new Error("Title required");

  const id = crypto.randomUUID();
  await getDB()
    .prepare(
      "INSERT INTO collections (id, user_id, title, description) VALUES (?, ?, ?, ?)",
    )
    .bind(id, user.id, clean, (description ?? "").trim().slice(0, 500) || null)
    .run();

  refreshData();
  return id;
}

export async function deleteCollection(id) {
  const { user } = await auth();
  if (!user) throw new Error("Not authenticated");
  await getDB()
    .prepare("DELETE FROM collections WHERE id = ? AND user_id = ?")
    .bind(id, user.id)
    .run();
  refreshData();
}

export async function togglePublic(id) {
  const { user } = await auth();
  if (!user) throw new Error("Not authenticated");

  const db = getDB();
  const row = await db
    .prepare("SELECT is_public FROM collections WHERE id = ? AND user_id = ?")
    .bind(id, user.id)
    .first();
  if (!row) throw new Error("Not found");

  if (row.is_public) {
    await db
      .prepare(
        "UPDATE collections SET is_public = 0, public_slug = NULL, updated_at = ? WHERE id = ? AND user_id = ?",
      )
      .bind(new Date().toISOString(), id, user.id)
      .run();
    refreshData();
    return { isPublic: false, publicSlug: null };
  }

  const result = await trySlug(db, id, user.id);
  refreshData();
  return result;
}

export async function addItem(collectionId, item) {
  const { user } = await auth();
  if (!user) throw new Error("Not authenticated");

  const db = getDB();
  const now = new Date().toISOString();
  const title = item.title ?? "Untitled";
  const poster = item.poster && item.poster !== "N/A" ? item.poster : null;
  const year = item.year ?? null;

  const [insertRes, updateRes] = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO collection_items (collection_id, imdb_id, title, poster, year, position)
         SELECT ?, ?, ?, ?, ?, COALESCE((SELECT MAX(position) + 1 FROM collection_items WHERE collection_id = ?), 0)
         WHERE EXISTS (SELECT 1 FROM collections WHERE id = ? AND user_id = ?)`,
      )
      .bind(
        collectionId,
        item.imdbID,
        title,
        poster,
        year,
        collectionId,
        collectionId,
        user.id,
      ),
    db
      .prepare("UPDATE collections SET updated_at = ? WHERE id = ? AND user_id = ?")
      .bind(now, collectionId, user.id),
  ]);

  const added = (insertRes?.meta?.changes ?? 0) === 1;
  if (!added && (updateRes?.meta?.changes ?? 0) === 0) {
    throw new Error("Not found");
  }

  refreshData();
  return { added };
}

export async function removeItem(collectionId, imdbID) {
  const { user } = await auth();
  if (!user) throw new Error("Not authenticated");

  const db = getDB();
  const owns = await db
    .prepare("SELECT id FROM collections WHERE id = ? AND user_id = ?")
    .bind(collectionId, user.id)
    .first();
  if (!owns) throw new Error("Not found");

  await db.batch([
    db
      .prepare(
        "DELETE FROM collection_items WHERE collection_id = ? AND imdb_id = ?",
      )
      .bind(collectionId, imdbID),
    db
      .prepare("UPDATE collections SET updated_at = ? WHERE id = ? AND user_id = ?")
      .bind(new Date().toISOString(), collectionId, user.id),
  ]);

  refreshData();
}

export async function reorderItems(collectionId, orderedImdbIDs) {
  const { user } = await auth();
  if (!user) throw new Error("Not authenticated");

  const db = getDB();
  const owns = await db
    .prepare("SELECT id FROM collections WHERE id = ? AND user_id = ?")
    .bind(collectionId, user.id)
    .first();
  if (!owns) throw new Error("Not found");

  const stmts = orderedImdbIDs.map((imdbId, idx) =>
    db
      .prepare(
        "UPDATE collection_items SET position = ? WHERE collection_id = ? AND imdb_id = ?",
      )
      .bind(idx, collectionId, imdbId),
  );
  stmts.push(
    db
      .prepare("UPDATE collections SET updated_at = ? WHERE id = ? AND user_id = ?")
      .bind(new Date().toISOString(), collectionId, user.id),
  );

  await db.batch(stmts);
  refreshData();
}
