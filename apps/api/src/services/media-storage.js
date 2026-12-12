import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { env } from '../config/env.js';

const STORAGE_ROOT = path.resolve(
  env.MEDIA_STORAGE_PATH ||
  path.join(os.homedir(), 'bebantu-data', 'media')
);

const DIRECTORIES = [
  'staging',
  'originals',
  'variants'
];

export async function ensureMediaStorage() {
  await Promise.all(
    DIRECTORIES.map(directory =>
      fs.promises.mkdir(
        path.join(STORAGE_ROOT, directory),
        { recursive: true, mode: 0o700 }
      )
    )
  );
}

export function createMediaStorageKey(kind = 'originals') {
  if (!DIRECTORIES.includes(kind) || kind === 'staging') {
    throw new Error('Invalid media storage category.');
  }

  return `${kind}/${randomUUID()}`;
}

export function resolveMediaStoragePath(storageKey) {
  if (
    typeof storageKey !== 'string' ||
    !/^(originals|variants)\/[a-f0-9-]{36}$/i.test(storageKey)
  ) {
    throw new Error('Invalid media storage key.');
  }

  const resolved = path.resolve(STORAGE_ROOT, storageKey);

  if (!resolved.startsWith(`${STORAGE_ROOT}${path.sep}`)) {
    throw new Error('Invalid media storage path.');
  }

  return resolved;
}

export async function writeMediaStream(readable, storageKey) {
  await ensureMediaStorage();

  const destination = resolveMediaStoragePath(storageKey);

  await fs.promises.mkdir(path.dirname(destination), {
    recursive: true,
    mode: 0o700
  });

  await pipeline(
    readable,
    createWriteStream(destination, {
      flags: 'wx',
      mode: 0o600
    })
  );

  return destination;
}

export async function deleteMediaFile(storageKey) {
  const destination = resolveMediaStoragePath(storageKey);

  await fs.promises.rm(destination, { force: true });
}

export async function getMediaFileStats(storageKey) {
  const destination = resolveMediaStoragePath(storageKey);
  return fs.promises.stat(destination);
}

export function getMediaStorageRoot() {
  return STORAGE_ROOT;
}
