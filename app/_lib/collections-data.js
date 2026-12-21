import { unstable_cache } from "next/cache";
import { auth } from "./auth";
import { PUBLIC_TAG, PUBLIC_TTL } from "./cache";
import { getDB } from "./db";

export function toCollection(row, extra = {}) {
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

function toItem(row) {
  return {
    imdbID: row.imdb_id,
    title: row.title,
    poster: row.poster,
    year: row.year,
    position: row.position,
  };
}

export async function getMyCollection(id) {
  const { user } = await auth();
  if (!user) return null;

  const db = getDB();
  const row = await db
    .prepare("SELECT * FROM collections WHERE id = ? AND user_id = ?")
    .bind(id, user.id)
    .first();
  if (!row) return null;

  const { results: items } = await db
    .prepare(
      "SELECT * FROM collection_items WHERE collection_id = ? ORDER BY position ASC",
    )
    .bind(id)
    .all();

  return toCollection(row, { items: (items ?? []).map(toItem) });
}

const fetchPublicCollection = unstable_cache(
  async (slug) => {
    const db = getDB();
    const row = await db
      .prepare(
        "SELECT * FROM collections WHERE public_slug = ? AND is_public = 1",
      )
      .bind(slug)
      .first();
    if (!row) return null;

    const { results: items } = await db
      .prepare(
        "SELECT * FROM collection_items WHERE collection_id = ? ORDER BY position ASC",
      )
      .bind(row.id)
      .all();

    return toCollection(row, { items: (items ?? []).map(toItem) });
  },
  ["public-collection"],
  { tags: [PUBLIC_TAG], revalidate: PUBLIC_TTL },
);

export async function getPublicCollectionBySlug(slug) {
  if (!slug) return null;
  await auth();
  return fetchPublicCollection(slug);
}
