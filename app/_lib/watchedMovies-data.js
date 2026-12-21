import { auth } from "./auth";
import { getDB, parseJsonArray } from "./db";

function toMovie(row) {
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

export async function getMoviesByStatus(status, sortBy, sortOrder = "desc") {
  const { user } = await auth();
  if (!user) return [];

  const columnMapping = {
    imdbRating: "imdb_rating",
    imdb_rating: "imdb_rating",
    runtime: "runtime",
    year: "year",
    userRating: "user_rating",
    user_rating: "user_rating",
  };

  const targetColumn = columnMapping[sortBy] || "updated_at";
  const direction = sortOrder === "asc" ? "ASC" : "DESC";

  const { results } = await getDB()
    .prepare(
      `SELECT imdb_id, title, poster, year, imdb_rating, user_rating, runtime, status, watched_at, updated_at
       FROM watched_movies
       WHERE user_id = ? AND status = ?
       ORDER BY ${targetColumn} ${direction}`,
    )
    .bind(user.id, status)
    .all();

  return (results ?? []).map(toMovie);
}

export async function getMovieStatuses(imdbIDs) {
  const { user } = await auth();
  if (!user || !imdbIDs.length) return {};
  const { results } = await getDB()
    .prepare(
      "SELECT imdb_id, status FROM watched_movies WHERE user_id = ? AND imdb_id IN (SELECT value FROM json_each(?))",
    )
    .bind(user.id, JSON.stringify(imdbIDs))
    .all();
  return Object.fromEntries((results ?? []).map((r) => [r.imdb_id, r.status]));
}

export async function getMovieEntry(imdbID) {
  const { user } = await auth();
  if (!user) return null;
  const data = await getDB()
    .prepare("SELECT * FROM watched_movies WHERE user_id = ? AND imdb_id = ?")
    .bind(user.id, imdbID)
    .first();
  return data ? toMovie(data) : null;
}

export async function getWatchHistory({ year, limit } = {}) {
  const { user } = await auth();
  if (!user) return [];

  const conditions = [
    "user_id = ?",
    "status = 'watched'",
    "watched_at IS NOT NULL",
  ];
  const binds = [user.id];

  if (year) {
    const start = `${year}-01-01T00:00:00.000Z`;
    const end = `${Number(year) + 1}-01-01T00:00:00.000Z`;
    conditions.push("watched_at >= ?", "watched_at < ?");
    binds.push(start, end);
  }

  let sql = `SELECT imdb_id, title, poster, year, imdb_rating, user_rating, runtime, status, watched_at
    FROM watched_movies
    WHERE ${conditions.join(" AND ")}
    ORDER BY watched_at DESC`;

  if (limit) {
    sql += " LIMIT ?";
    binds.push(limit);
  }

  const { results } = await getDB()
    .prepare(sql)
    .bind(...binds)
    .all();
  return (results ?? []).map(toMovie);
}
