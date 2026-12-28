import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AppError } from './errors.js';

export const SAFE_INLINE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
]);

const FILE_KEY_RE = /^[0-9a-f-]{36}$/;

function encodeRFC5987(value) {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function sanitizeFilename(name) {
  let base = path.basename(String(name || 'prize'));
  base = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '_')
    .trim();
  if (!base || base === '.' || base === '..') base = 'prize';
  return base.slice(0, 200);
}

export function createPrizeUpload(config) {
  const pendingKey = Symbol('pendingPrize');
  const storage = multer.diskStorage({
    destination: config.uploadDir,
    filename(req, file, done) {
      // Hash the same chunks Multer streams to disk, without buffering the prize.
      file.hash = crypto.createHash('sha256');
      file.stream.on('data', (chunk) => file.hash.update(chunk));
      req[pendingKey] = crypto.randomUUID();
      done(null, req[pendingKey]);
    },
  });
  const receive = multer({
    storage,
    limits: { fileSize: config.maxUploadBytes, files: 1, fields: 16, parts: 18 },
  }).single('file');
  return (req, res, next) => {
    receive(req, res, (error) => {
      if (error) {
        // Disk storage can fail after writing bytes but before setting req.file.
        if (req[pendingKey]) deleteUploadedFile(config, req[pendingKey]);
        return next(error);
      }
      if (!req.file) return next();
      const file = req.file;
      // Only a committed transaction transfers ownership to the prize.
      const cleanup = () => {
        if (!file.committed) deleteUploadedFile(config, file.filename);
      };
      if (res.destroyed) return cleanup();
      res.once('close', cleanup);
      next();
    });
  };
}

export function describeUpload(file) {
  if (!file.size) throw new AppError(400, 'empty_file', '文件内容为空');
  return {
    fileKey: file.filename,
    fileName: sanitizeFilename(file.originalname),
    fileSize: file.size,
    fileMime: file.mimetype || 'application/octet-stream',
    fileSha256: file.hash.digest('hex'),
  };
}

export function deleteUploadedFile(config, fileKey) {
  if (!FILE_KEY_RE.test(String(fileKey || ''))) return;
  try {
    fs.unlinkSync(path.join(config.uploadDir, fileKey));
  } catch {
    // The file may already be gone; deletion is best effort.
  }
}

export function prizeFilePath(config, fileKey) {
  if (!FILE_KEY_RE.test(String(fileKey || ''))) {
    throw new AppError(404, 'not_found', '奖品文件不存在');
  }
  return path.join(config.uploadDir, fileKey);
}

export function sendPrizeFile(res, prize, config, { inline = false } = {}) {
  const filePath = prizeFilePath(config, prize.file_key);
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    throw new AppError(404, 'not_found', '奖品文件不存在');
  }

  const canInline = inline && SAFE_INLINE_MIME.has(prize.file_mime);
  res.setHeader('Content-Type', canInline ? prize.file_mime : 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `${canInline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeRFC5987(prize.file_name)}`,
  );
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'private, no-store');

  const stream = fs.createReadStream(filePath);
  stream.on('error', (error) => {
    if (!res.headersSent) {
      res.status(500).json({ error: { code: 'internal_error', message: '奖品文件读取失败' } });
    } else {
      res.destroy(error);
    }
  });
  res.once('close', () => stream.destroy());
  stream.pipe(res);
}
