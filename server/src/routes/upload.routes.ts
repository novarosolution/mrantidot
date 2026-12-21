import fs from 'fs/promises';
import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middleware/auth';
import { uploadImages, filesToUrls } from '../middleware/upload';
import { AppError } from '../utils/AppError';
import { asyncHandler } from '../middleware/error';
import { looksLikeImage } from '../utils/imageBytes';

export const uploadRouter = Router();

function collectFiles(req: Request): Express.Multer.File[] {
  const files = req.files as
    | Record<string, Express.Multer.File[]>
    | Express.Multer.File[]
    | undefined;
  if (!files) return [];
  if (Array.isArray(files)) return files;
  return Object.values(files).flat();
}

function multerMiddleware(req: Request, res: Response, next: NextFunction): void {
  uploadImages(req, res, (err: unknown) => {
    if (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: string }).code ?? '')
          : '';
      if (code === 'LIMIT_FILE_SIZE') {
        next(new AppError(400, 'Photo is too large. Max size is 15 MB.'));
        return;
      }
      if (code === 'LIMIT_UNEXPECTED_FILE') {
        next(new AppError(400, 'Unexpected upload field. Use photo / photos / images.'));
        return;
      }
      next(new AppError(400, err instanceof Error ? err.message : 'Upload failed'));
      return;
    }
    next();
  });
}

uploadRouter.post(
  '/',
  requireAuth,
  multerMiddleware,
  asyncHandler(async (req, res) => {
    const uploaded = collectFiles(req);
    if (uploaded.length === 0) {
      throw new AppError(
        400,
        'No images uploaded. Send multipart field "photo" (or photos / images).',
      );
    }
    // Ensure files landed on disk (permission / disk-full edge cases).
    for (const file of uploaded) {
      if (!file.path || !file.filename) {
        throw new AppError(500, 'Upload storage failed. Try again.');
      }
    }
    // Filename and MIME can be faked. Keep only files whose bytes are a real photo.
    for (const file of uploaded) {
      const head = Buffer.alloc(16);
      const handle = await fs.open(file.path, 'r');
      try {
        await handle.read(head, 0, 16, 0);
      } finally {
        await handle.close();
      }
      if (!looksLikeImage(head)) {
        await Promise.all(uploaded.map((item) => fs.unlink(item.path).catch(() => undefined)));
        throw new AppError(400, 'Only image files are allowed (no documents, video, or other types)');
      }
    }
    res.json({ urls: filesToUrls(uploaded) });
  }),
);
