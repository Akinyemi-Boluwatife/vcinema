import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { auth } from "@/_lib/auth";
import { PUBLIC_TAG } from "@/_lib/cache";
import { getDB, getAvatarsBucket, getPublicMediaUrl } from "@/_lib/db";
import { ownedAvatarPath } from "@/_lib/profiles";

const MAX_BYTES = 2 * 1024 * 1024;
const EXT_BY_MIME = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export async function POST(request) {
  const { user } = await auth();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!file || typeof file.arrayBuffer !== "function") {
    return NextResponse.json({ error: "Missing file." }, { status: 400 });
  }

  const ext = EXT_BY_MIME[file.type];
  if (!ext) {
    return NextResponse.json(
      { error: "Use a JPG, PNG, or WebP image." },
      { status: 400 },
    );
  }

  if (file.size <= 0 || file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: "Image must be 2 MB or smaller." },
      { status: 400 },
    );
  }

  const key = `avatars/${user.id}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
  const imageUrl = `${getPublicMediaUrl()}/${key}`;
  const bucket = getAvatarsBucket();
  const db = getDB();

  const prev = await db
    .prepare("SELECT image FROM profiles WHERE id = ?")
    .bind(user.id)
    .first();

  const buf = await file.arrayBuffer();
  await bucket.put(key, buf, {
    httpMetadata: {
      contentType: file.type,
      cacheControl: "public, max-age=31536000, immutable",
    },
  });

  try {
    await db
      .prepare("UPDATE profiles SET image = ?, updated_at = ? WHERE id = ?")
      .bind(imageUrl, new Date().toISOString(), user.id)
      .run();
  } catch (error) {
    try {
      await bucket.delete(key);
    } catch {}
    return NextResponse.json(
      { error: error?.message || "Failed to save avatar." },
      { status: 500 },
    );
  }

  const oldPath = ownedAvatarPath(prev?.image);
  if (oldPath && oldPath !== key) {
    try {
      await bucket.delete(oldPath);
    } catch {}
  }

  revalidateTag(PUBLIC_TAG, "max");
  revalidatePath("/", "layout");
  return NextResponse.json({ imageUrl });
}

export async function DELETE() {
  const { user } = await auth();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
  }

  const db = getDB();
  const prev = await db
    .prepare("SELECT image FROM profiles WHERE id = ?")
    .bind(user.id)
    .first();

  try {
    await db
      .prepare("UPDATE profiles SET image = NULL, updated_at = ? WHERE id = ?")
      .bind(new Date().toISOString(), user.id)
      .run();
  } catch (error) {
    return NextResponse.json(
      { error: error?.message || "Failed to remove avatar." },
      { status: 500 },
    );
  }

  const oldPath = ownedAvatarPath(prev?.image);
  if (oldPath) {
    try {
      await getAvatarsBucket().delete(oldPath);
    } catch {}
  }

  revalidateTag(PUBLIC_TAG, "max");
  revalidatePath("/", "layout");
  return NextResponse.json({ ok: true });
}
