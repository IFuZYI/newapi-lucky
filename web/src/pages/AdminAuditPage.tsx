import { useCallback, useEffect, useState } from 'react';
import { api, formatDateTimeFull } from '../api';
import type { AuditItem, Paged } from '../types';
import { Pagination } from '../components/Pagination';
import { ErrorBlock, LoadingBlock } from '../components/States';

export function AdminAuditPage() {
  const [data, setData] = useState<Paged<AuditItem> | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api<Paged<AuditItem>>(`/api/admin/audit?page=${page}&pageSize=30`);
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载审计日志失败');
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="container page">
      <div className="page-head">
        <div>
          <h1>审计日志</h1>
          <p className="lead">登录、抽奖、奖品与开奖操作的记录。</p>
        </div>
      </div>

      {loading ? (
        <LoadingBlock />
      ) : error ? (
        <ErrorBlock message={error} onRetry={load} />
      ) : !data || data.items.length === 0 ? (
        <div className="panel state-block">
          <p>暂无审计记录。</p>
        </div>
      ) : (
        <section className="panel">
          <div className="table-wrap" tabIndex={0} role="region" aria-label="审计记录">
            <table>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作人</th>
                  <th>动作</th>
                  <th>对象</th>
                  <th>详情</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td className="nowrap">{formatDateTimeFull(item.createdAt)}</td>
                    <td>{item.actorUsername || '—'}</td>
                    <td>
                      <code>{item.action}</code>
                    </td>
                    <td>
                      {item.targetType || '—'}
                      {item.targetId ? ` #${item.targetId}` : ''}
                    </td>
                    <td className="audit-detail">
                      {item.detail ? JSON.stringify(item.detail) : '—'}
                    </td>
                    <td>{item.ip || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} total={data.total} pageSize={data.pageSize} onChange={setPage} />
        </section>
      )}
    </div>
  );
}
