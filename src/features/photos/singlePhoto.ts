import { useEffect, useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { errorCode } from '@/shared/errors';
import { readCheckedPhoto, type PhotoType, type PickedPhoto } from './photos';

type ReadPhoto = { contentType: PhotoType; body: ArrayBuffer };

// One current photo per owner: a profile (SET-001, S18) or a household (COM002_GroupImage, S19-E). The file goes into
// the owner's folder under a new name, a command makes it current and answers with the replaced file, which goes.

type Answer = { data: unknown; error: unknown };
const extensions: Record<PhotoType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const signedUrlSeconds = 60 * 60;

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** A signed link (1 hour) for a stored photo, or null when there is none or it could not be made. */
export async function signedPhotoUrl(bucket: string, path: string | null): Promise<string | null> {
  if (!path) return null;
  try {
    const { data, error } = await requireSupabase().storage.from(bucket).createSignedUrl(path, signedUrlSeconds);
    return error ? null : data.signedUrl;
  } catch {
    return null;
  }
}

// Best effort: a replaced file is never current again, and its folder's policy still guards it.
async function removeStoredPhoto(bucket: string, path: string | null) {
  if (!path) return;
  try {
    await requireSupabase().storage.from(bucket).remove([path]);
  } catch { /* left behind, unused */ }
}

/** Uploads into `folder` without overwriting, lets `commit` make it current, then removes the file it replaced. */
export async function replaceSinglePhoto(bucket: string, folder: string, photo: PickedPhoto, commit: (path: string) => PromiseLike<Answer>) {
  return storeSinglePhoto(bucket, folder, await readCheckedPhoto(photo), commit);
}

/** The same with bytes read and checked already (S18-J: a social login's profile picture). */
export async function storeSinglePhoto(bucket: string, folder: string, { contentType, body }: ReadPhoto, commit: (path: string) => PromiseLike<Answer>) {
  const path = `${folder}/${randomUUID()}.${extensions[contentType]}`;
  const stored = await requireSupabase().storage.from(bucket).upload(path, body, { contentType, upsert: false });
  if (stored.error) throw stored.error;
  const { data, error } = await commit(path);
  if (error) {
    // Only a refusal the server answered proves the file is unused; after a lost reply it may already be current.
    if (errorCode(error)) await removeStoredPhoto(bucket, path);
    throw error;
  }
  await removeStoredPhoto(bucket, data as string | null);
  return path;
}

/** Clears the current photo through `commit`, then removes the file it answers with. */
export async function clearSinglePhoto(bucket: string, commit: () => PromiseLike<Answer>) {
  const { data, error } = await commit();
  if (error) throw error;
  await removeStoredPhoto(bucket, data as string | null);
}

/** The signed link of `path` once it is ready; null while loading, without a photo, or when it cannot be read. */
export function useSignedPhoto(path: string | null, sign: (path: string) => Promise<string | null>) {
  const [loaded, setLoaded] = useState<{ path: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let active = true;
    void sign(path).then((url) => { if (active) setLoaded({ path, url }); });
    return () => { active = false; };
  }, [path, sign]);
  return path && loaded?.path === path ? loaded.url : null;
}
