import { AppError } from '../../errors.js';

export function parseOrThrow(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError(400, 'validation_error', result.error.issues[0]?.message || '参数校验失败');
  }
  return result.data;
}

export function pageParams(query) {
  const page = Math.max(1, Number.parseInt(String(query.page ?? ''), 10) || 1);
  const pageSize = Math.min(
    100,
    Math.max(1, Number.parseInt(String(query.pageSize ?? ''), 10) || 20),
  );
  return { page, pageSize, offset: (page - 1) * pageSize };
}
