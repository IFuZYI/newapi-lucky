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

export function saveBufferToUpload(buffer, originalName, mime, config) {
  if (!buffer || buffer.length === 0) {
    throw new AppError(400, 'empty_file', '文件内容为空');
  }
  const fileKey = crypto.randomUUID();
  const filePath = path.join(config.uploadDir, fileKey);
  fs.writeFileSync(filePath, buffer);
  return {
    fileKey,
    fileName: sanitizeFilename(originalName),
    fileSize: buffer.length,
    fileMime: mime || 'application/octet-stream',
    fileSha256: crypto.createHash('sha256').update(buffer).digest('hex'),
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
  stream.pipe(res);
}
