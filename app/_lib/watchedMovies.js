"use server";
import { auth } from "./auth";
import { refreshData } from "./cache";
import { getDB } from "./db";
import { getMovieDetails } from "./omdb";

function splitOmdbList(value) {
  if (!value || typeof value !== "string") return [];
  if (value === "N/A") return [];
  return value
    .split(",")
    .flatMap((s) => { const t = s.trim(); return t ? [t] : []; });
}

export async function setMovieStatus(movie, status) {
  const { user } = await auth();
  if (!user) throw new Error("Not authenticated");

  const db = getDB();
  const existing = await db
    .prepare(
      "SELECT status, watched_at FROM watched_movies WHERE user_id = ? AND imdb_id = ?",
    )
    .bind(user.id, movie.imdbID)
    .first();

  const now = new Date().toISOString();
  const becomingWatched =
    status === "watched" && existing?.status !== "watched";
  const watchedAt =
    becomingWatched && !existing?.watched_at
      ? now
      : (existing?.watched_at ?? null);

  const genres = Array.isArray(movie.genres)
    ? movie.genres
    : splitOmdbList(movie.genres);
  const actors = Array.isArray(movie.actors)
    ? movie.actors
    : splitOmdbList(movie.actors);
  const director =
    movie.director && movie.director !== "N/A" ? movie.director : null;

  await db
    .prepare(
      `INSERT INTO watched_movies (
        user_id, imdb_id, title, poster, year, imdb_rating, user_rating,
        runtime, status, genres, director, actors, watched_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, imdb_id) DO UPDATE SET
        title = excluded.title,
        poster = excluded.poster,
        year = excluded.year,
        imdb_rating = excluded.imdb_rating,
        user_rating = excluded.user_rating,
        runtime = excluded.runtime,
        status = excluded.status,
        genres = excluded.genres,
        director = excluded.director,
        actors = excluded.actors,
        watched_at = excluded.watched_at,
        updated_at = excluded.updated_at`,
    )
    .bind(
      user.id,
      movie.imdbID,
      movie.title ?? null,
      movie.poster ?? null,
      movie.year ?? null,
      movie.imdbRating ?? null,
      movie.userRating ?? 0,
      movie.runtime ?? null,
      status,
      JSON.stringify(genres),
      director,
      JSON.stringify(actors),
      watchedAt,
      now,
    )
    .run();

  refreshData();
}

export async function removeFromList(imdbID) {
  const { user } = await auth();
  if (!user) throw new Error("Not authenticated");
  await getDB()
    .prepare("DELETE FROM watched_movies WHERE user_id = ? AND imdb_id = ?")
    .bind(user.id, imdbID)
    .run();
  refreshData();
}

export async function updateWatchedDate(imdbID, isoDateString) {
  const { user } = await auth();
  if (!user) throw new Error("Not authenticated");

  const parsed = new Date(isoDateString);
  if (Number.isNaN(parsed.getTime())) throw new Error("Invalid date");
  if (parsed.getTime() > Date.now() + 24 * 60 * 60 * 1000)
    throw new Error("Date cannot be in the future");
  if (parsed.getUTCFullYear() < 1900)
    throw new Error("Date is too far in the past");

  const iso = parsed.toISOString();

  const data = await getDB()
    .prepare(
      "UPDATE watched_movies SET watched_at = ? WHERE user_id = ? AND imdb_id = ? AND status = 'watched' RETURNING watched_at",
    )
    .bind(iso, user.id, imdbID)
    .first();

  if (!data) throw new Error("Movie is not marked watched");
  refreshData();
  return data.watched_at;
}

export async function quickAddToWatchlist(imdbID) {
  const { user } = await auth();
  if (!user) throw new Error("Not authenticated");

  const existing = await getDB()
    .prepare(
      "SELECT status FROM watched_movies WHERE user_id = ? AND imdb_id = ?",
    )
    .bind(user.id, imdbID)
    .first();
  if (existing) return { added: false };

  const m = await getMovieDetails(imdbID);
  const runtime = Number.parseInt(m.Runtime, 10);
  const imdbRating = Number.parseFloat(m.imdbRating);
  await setMovieStatus(
    {
      title: m.Title,
      poster: m.Poster,
      imdbID,
      year: m.Year,
      imdbRating: Number.isFinite(imdbRating) ? imdbRating : null,
      userRating: 0,
      runtime: Number.isFinite(runtime) ? runtime : null,
      genres: m.Genre,
      director: m.Director,
      actors: m.Actors,
    },
    "want_to_watch",
  );
  return { added: true };
}
