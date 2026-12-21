import { NextResponse } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "./app/_lib/session";

const PROTECTED = [
  "/searchMovies",
  "/watchedMovies",
  "/movieDetails",
  "/stats",
  "/lists",
  "/profile",
];

export async function proxy(request) {
  const path = request.nextUrl.pathname;
  const needsAuth = PROTECTED.some(
    (p) => path === p || path.startsWith(`${p}/`)
  );

  if (!needsAuth) {
    return NextResponse.next();
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session = token ? await verifySessionToken(token) : null;

  if (!session) {
    const url = request.nextUrl.clone();
    url.pathname = "/signin";
    const next = path + request.nextUrl.search;
    url.search = "";
    url.searchParams.set("next", next);
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
