import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, formatDate } from '../api';
import type { AdminLotterySummary, Paged } from '../types';
import { Pagination } from '../components/Pagination';
import { StatusStamp } from '../components/StatusStamp';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '../components/States';

export function AdminLotteriesPage() {
  const [data, setData] = useState<Paged<AdminLotterySummary> | null>(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (targetPage: number, search: string, targetStatus: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(targetPage),
        pageSize: '20',
      });
      if (search.trim()) params.set('q', search.trim());
      if (targetStatus) params.set('status', targetStatus);
      const result = await api<Paged<AdminLotterySummary>>(
        `/api/admin/lotteries?${params.toString()}`,
      );
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载抽奖列表失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(page, query, status);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [page, query, status, load]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    void load(1, query, status);
  };

  return (
    <div className="container page">
      <div className="page-head">
        <div>
          <Link to="/admin" className="back-link">
            ← 返回管理后台
          </Link>
          <h1>全部抽奖</h1>
          <p className="lead">查看所有草稿、已发布、已开奖和已取消的抽奖。</p>
        </div>
        <div className="page-head__actions">
          <Link className="btn btn--primary" to="/admin/lotteries/new">
            创建抽奖
          </Link>
        </div>
      </div>

      <section className="panel">
        <form className="search-form lottery-search" onSubmit={submit}>
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            placeholder="搜索抽奖标题"
            aria-label="搜索抽奖标题"
          />
          <select
            className="select"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
            aria-label="按状态筛选"
          >
            <option value="">全部状态</option>
            <option value="draft">草稿</option>
            <option value="published">已发布</option>
            <option value="drawn">已开奖</option>
            <option value="cancelled">已取消</option>
          </select>
          <button type="submit" className="btn btn--ghost btn--sm">
            搜索
          </button>
        </form>

        {loading ? (
          <LoadingBlock />
        ) : error ? (
          <ErrorBlock message={error} onRetry={() => void load(page, query, status)} />
        ) : !data || data.items.length === 0 ? (
          <EmptyBlock title="没有符合条件的抽奖">
            {query || status ? '换一个搜索词或状态筛选试试。' : '点击「创建抽奖」开始第一场。'}
          </EmptyBlock>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>标题</th>
                    <th>状态</th>
                    <th>参与</th>
                    <th>奖品</th>
                    <th>中奖</th>
                    <th>创建人</th>
                    <th>创建时间</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <Link className="text-link" to={`/admin/lotteries/${item.id}`}>
                          {item.title}
                        </Link>
                      </td>
                      <td>
                        <StatusStamp phase={item.phase} />
                      </td>
                      <td>{item.entryCount}</td>
                      <td>{item.prizeCount}</td>
                      <td>{item.winnerCount}</td>
                      <td>{item.createdBy}</td>
                      <td className="nowrap">{formatDate(item.createdAt)}</td>
                      <td>
                        <Link className="btn btn--ghost btn--sm" to={`/admin/lotteries/${item.id}`}>
                          管理
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={data.page}
              total={data.total}
              pageSize={data.pageSize}
              onChange={setPage}
            />
          </>
        )}
      </section>
    </div>
  );
}
