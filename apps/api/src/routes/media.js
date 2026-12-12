import express from 'express';
import Busboy from 'busboy';
import sharp from 'sharp';
import { fileTypeFromFile } from 'file-type';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

import { prisma } from '../config/database.js';
import { requireAuth, optionalAuth } from '../middleware/require-auth.js';
import {
  ensureMediaStorage,
  createMediaStorageKey,
  resolveMediaStoragePath,
  getMediaStorageRoot
} from '../services/media-storage.js';

export const mediaRouter = express.Router();

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 100_000_000;

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif'
]);

function uploadError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function cleanFilename(filename) {
  const base = path.basename(
    String(filename || 'image').replace(/\\/g, '/')
  );

  return base
    .replace(/[\x00-\x1f\x7f]/g, '')
    .slice(0, 255) || 'image';
}

async function calculateChecksum(filePath) {
  const hash = createHash('sha256');

  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }

  return hash.digest('hex');
}

// Upload one authenticated image.
// Multipart field name: file
mediaRouter.post('/images', requireAuth, async (req, res, next) => {
  const createdFiles = [];
  let temporaryPath = null;
  let committed = false;

  try {
    await ensureMediaStorage();

    const stagingDirectory = path.join(
      getMediaStorageRoot(),
      'staging'
    );

    temporaryPath = path.join(
      stagingDirectory,
      `${randomUUID()}.upload`
    );

    let fileCount = 0;
    let fileInfo = null;
    let fileWriteTask = null;
    let parseError = null;

    const parser = Busboy({
      headers: req.headers,
      limits: {
        files: 1,
        fileSize: MAX_IMAGE_BYTES,
        fields: 0
      }
    });

    parser.on('file', (fieldName, file, info) => {
      fileCount += 1;

      if (fieldName !== 'file' || fileCount > 1) {
        parseError = uploadError(
          400,
          'INVALID_UPLOAD_FIELD',
          'Upload exactly one image using the file field.'
        );
        file.resume();
        return;
      }

      fileInfo = info;

      file.on('limit', () => {
        parseError = uploadError(
          413,
          'IMAGE_TOO_LARGE',
          'Images cannot exceed 15 MB.'
        );
      });

      fileWriteTask = pipeline(
        file,
        fs.createWriteStream(temporaryPath, {
          flags: 'wx',
          mode: 0o600
        })
      ).catch(error => {
        parseError = error;
      });
    });

    parser.on('filesLimit', () => {
      parseError = uploadError(
        400,
        'TOO_MANY_FILES',
        'Upload one image per request.'
      );
    });

    parser.on('fieldsLimit', () => {
      parseError = uploadError(
        400,
        'UNEXPECTED_FIELDS',
        'Unexpected multipart fields.'
      );
    });

    await pipeline(req, parser);

    if (fileWriteTask) {
      await fileWriteTask;
    }

    if (parseError) throw parseError;

    if (fileCount !== 1 || !fileInfo || !temporaryPath) {
      throw uploadError(
        400,
        'IMAGE_REQUIRED',
        'Choose an image to upload.'
      );
    }

    const temporaryStats = await fs.promises.stat(temporaryPath);

    if (
      temporaryStats.size === 0 ||
      temporaryStats.size > MAX_IMAGE_BYTES
    ) {
      throw uploadError(
        413,
        'INVALID_IMAGE_SIZE',
        'The uploaded image is empty or exceeds 15 MB.'
      );
    }

    // Verify the file signature instead of trusting the browser MIME type.
    const detected = await fileTypeFromFile(temporaryPath);

    if (!detected || !ALLOWED_IMAGE_TYPES.has(detected.mime)) {
      throw uploadError(
        415,
        'UNSUPPORTED_IMAGE_TYPE',
        'Supported image formats are JPEG, PNG, WebP, HEIC and HEIF.'
      );
    }

    let metadata;

    try {
      metadata = await sharp(temporaryPath, {
        limitInputPixels: MAX_IMAGE_PIXELS,
        failOn: 'error'
      }).metadata();
    } catch {
      throw uploadError(
        415,
        'IMAGE_DECODE_FAILED',
        'This image could not be decoded. HEIC/HEIF requires a compatible image decoder.'
      );
    }

    if (
      !metadata.width ||
      !metadata.height ||
      metadata.width * metadata.height > MAX_IMAGE_PIXELS
    ) {
      throw uploadError(
        415,
        'INVALID_IMAGE_DIMENSIONS',
        'The image dimensions are not supported.'
      );
    }

    if (metadata.pages && metadata.pages > 1) {
      throw uploadError(
        415,
        'MULTIPAGE_IMAGE_NOT_SUPPORTED',
        'Animated and multi-page images are not supported yet.'
      );
    }

    const originalKey = createMediaStorageKey('originals');
    const displayKey = createMediaStorageKey('variants');
    const thumbnailKey = createMediaStorageKey('variants');

    const originalPath = resolveMediaStoragePath(originalKey);
    const displayPath = resolveMediaStoragePath(displayKey);
    const thumbnailPath = resolveMediaStoragePath(thumbnailKey);

    await fs.promises.mkdir(path.dirname(originalPath), {
      recursive: true,
      mode: 0o700
    });

    await fs.promises.mkdir(path.dirname(displayPath), {
      recursive: true,
      mode: 0o700
    });

    // Preserve the original bytes unchanged.
    await fs.promises.rename(temporaryPath, originalPath);
    createdFiles.push(originalPath);
    temporaryPath = null;

    // EXIF orientation is applied before creating browser-ready images.
    await sharp(originalPath, {
      limitInputPixels: MAX_IMAGE_PIXELS
    })
      .rotate()
      .resize({
        width: 1600,
        height: 1600,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: 82, effort: 4 })
      .toFile(displayPath);

    createdFiles.push(displayPath);

    await sharp(originalPath, {
      limitInputPixels: MAX_IMAGE_PIXELS
    })
      .rotate()
      .resize({
        width: 480,
        height: 480,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: 76, effort: 4 })
      .toFile(thumbnailPath);

    createdFiles.push(thumbnailPath);

    const [
      originalStats,
      displayStats,
      thumbnailStats,
      checksum
    ] = await Promise.all([
      fs.promises.stat(originalPath),
      fs.promises.stat(displayPath),
      fs.promises.stat(thumbnailPath),
      calculateChecksum(originalPath)
    ]);

    const displayMetadata = await sharp(displayPath).metadata();
    const thumbnailMetadata = await sharp(thumbnailPath).metadata();

    const filename = cleanFilename(fileInfo.filename);

    const asset = await prisma.mediaAsset.create({
      data: {
        ownerId: req.auth.user.id,
        storageKey: originalKey,
        originalFilename: filename,
        mimeType: detected.mime,
        mediaType: 'IMAGE',
        sizeBytes: BigInt(originalStats.size),
        checksum,
        width: metadata.width,
        height: metadata.height,
        status: 'READY',
        variants: {
          create: [
            {
              variantKey: 'display',
              storageKey: displayKey,
              mimeType: 'image/webp',
              sizeBytes: BigInt(displayStats.size),
              width: displayMetadata.width,
              height: displayMetadata.height
            },
            {
              variantKey: 'thumbnail',
              storageKey: thumbnailKey,
              mimeType: 'image/webp',
              sizeBytes: BigInt(thumbnailStats.size),
              width: thumbnailMetadata.width,
              height: thumbnailMetadata.height
            }
          ]
        }
      },
      include: {
        variants: {
          select: {
            id: true,
            variantKey: true,
            mimeType: true,
            sizeBytes: true,
            width: true,
            height: true
          }
        }
      }
    });

    committed = true;

    return res.status(201).json({
      data: {
        id: asset.id,
        mediaType: asset.mediaType,
        mimeType: asset.mimeType,
        originalFilename: asset.originalFilename,
        sizeBytes: asset.sizeBytes.toString(),
        width: asset.width,
        height: asset.height,
        status: asset.status,
        variants: asset.variants.map(variant => ({
          id: variant.id,
          variantKey: variant.variantKey,
          mimeType: variant.mimeType,
          sizeBytes: variant.sizeBytes.toString(),
          width: variant.width,
          height: variant.height
        }))
      }
    });
  } catch (error) {
    if (!committed) {
      await Promise.all(
        createdFiles.map(file =>
          fs.promises.rm(file, { force: true }).catch(() => {})
        )
      );

      if (temporaryPath) {
        await fs.promises.rm(temporaryPath, { force: true }).catch(() => {});
      }
    }

    if (error.statusCode) {
      return res.status(error.statusCode).json({
        error: {
          code: error.code,
          message: error.message
        }
      });
    }

    next(error);
  }
});


// Deliver an image variant only when the requester is allowed to view it.
// Original uploads are deliberately never exposed through this route.
mediaRouter.get(
  '/assets/:assetId/variants/:variantKey',
  optionalAuth,
  async (req, res, next) => {
    try {
      const { assetId, variantKey } = req.params;
      const viewerId = req.auth?.user?.id || null;

      // Only browser-ready image variants are publicly addressable.
      if (!['display', 'thumbnail'].includes(variantKey)) {
        return res.status(404).end();
      }

      const asset = await prisma.mediaAsset.findFirst({
        where: {
          id: assetId,
          status: 'READY',
          mediaType: 'IMAGE'
        },
        select: {
          ownerId: true,
          variants: {
            where: { variantKey },
            select: {
              storageKey: true,
              mimeType: true,
              sizeBytes: true
            }
          },
          postMedia: {
            select: {
              post: {
                select: {
                  authorId: true,
                  audience: true,
                  status: true,
                  type: true,
                  expiresAt: true,
                  productId: true,
                  product: {
                    select: { status: true }
                  },
                  resellerListing: {
                    select: { status: true }
                  },
                  selectedViewers: {
                    select: { userId: true }
                  }
                }
              }
            }
          }
        }
      });

      if (!asset || asset.variants.length !== 1) {
        return res.status(404).end();
      }

      const variant = asset.variants[0];

      if (variant.mimeType !== 'image/webp') {
        return res.status(404).end();
      }

      // Owners may preview their own uploads before attaching them to a post.
      let authorized = viewerId !== null && viewerId === asset.ownerId;

      if (!authorized) {
        const now = new Date();

        const candidatePosts = asset.postMedia
          .map(item => item.post)
          .filter(post => {
            if (!post || post.status !== 'PUBLISHED') return false;

            if (
              post.type === 'STORY' &&
              (!post.expiresAt || post.expiresAt <= now)
            ) {
              return false;
            }

            // Keep the existing feed visibility rules for commerce posts.
            if (post.productId && post.product?.status !== 'ACTIVE') {
              return false;
            }

            if (
              post.resellerListing &&
              post.resellerListing.status !== 'ACTIVE'
            ) {
              return false;
            }

            return true;
          });

        const connectionAuthorIds = viewerId
          ? [...new Set(
              candidatePosts
                .filter(post =>
                  post.audience === 'CONNECTIONS' &&
                  post.authorId !== viewerId
                )
                .map(post => post.authorId)
            )]
          : [];

        let acceptedConnectionIds = new Set();

        if (connectionAuthorIds.length > 0) {
          const connections = await prisma.connection.findMany({
            where: {
              acceptedAt: { not: null },
              OR: [
                {
                  userAId: viewerId,
                  userBId: { in: connectionAuthorIds }
                },
                {
                  userBId: viewerId,
                  userAId: { in: connectionAuthorIds }
                }
              ]
            },
            select: {
              userAId: true,
              userBId: true
            }
          });

          acceptedConnectionIds = new Set(
            connections.map(connection =>
              connection.userAId === viewerId
                ? connection.userBId
                : connection.userAId
            )
          );
        }

        authorized = candidatePosts.some(post => {
          if (post.authorId === viewerId) return true;

          if (post.audience === 'PUBLIC') return true;

          if (
            post.audience === 'CONNECTIONS' &&
            viewerId &&
            acceptedConnectionIds.has(post.authorId)
          ) {
            return true;
          }

          if (
            post.audience === 'SELECTED_PEOPLE' &&
            viewerId &&
            post.selectedViewers.some(
              recipient => recipient.userId === viewerId
            )
          ) {
            return true;
          }

          return false;
        });
      }

      // Public product images may be viewed by other accounts,
// but only while both the product and its business are active.
if (!authorized) {
  const publicProductImage = await prisma.productImage.findFirst({
    where: {
      url: {
        startsWith: `/api/v1/media/assets/${assetId}/variants/`
      },
      product: {
        is: {
          status: 'ACTIVE',
          business: {
            is: {
              status: 'ACTIVE'
            }
          }
        }
      }
    },
    select: {
      id: true
    }
  });

  authorized = Boolean(publicProductImage);
}

if (!authorized) {
  return res.status(404).end();
}

      const filePath = resolveMediaStoragePath(variant.storageKey);

      let stats;

      try {
        stats = await fs.promises.stat(filePath);
      } catch (error) {
        if (error.code === 'ENOENT') {
          return res.status(404).end();
        }
        throw error;
      }

      if (!stats.isFile()) {
        return res.status(404).end();
      }

      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Content-Length', stats.size);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-site');

      const imageStream = createReadStream(filePath);

      imageStream.on('error', error => {
        if (res.headersSent) {
          res.destroy(error);
        } else {
          next(error);
        }
      });

      imageStream.pipe(res);
    } catch (error) {
      next(error);
    }
  }
);
