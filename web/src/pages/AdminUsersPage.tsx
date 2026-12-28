import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, formatDate } from '../api';
import type { AdminUser, Paged } from '../types';
import { Pagination } from '../components/Pagination';
import { ErrorBlock, LoadingBlock } from '../components/States';

export function AdminUsersPage() {
  const [data, setData] = useState<Paged<AdminUser> | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchUsers = useCallback(async (targetPage: number, search: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await api<Paged<AdminUser>>(
        `/api/admin/users?page=${targetPage}&pageSize=20&q=${encodeURIComponent(search.trim())}`,
      );
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载用户失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void fetchUsers(page, query), 250);
    return () => window.clearTimeout(timer);
  }, [page, query, fetchUsers]);

  const search = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    void fetchUsers(1, query);
  };

  return (
    <div className="container page">
      <div className="page-head">
        <div>
          <h1>用户</h1>
          <p className="lead">所有通过访问令牌登录过本站的 New API 账号。</p>
        </div>
        <form className="search-form" onSubmit={search}>
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            placeholder="搜索用户名、邮箱或显示名"
            aria-label="搜索用户"
          />
          <button type="submit" className="btn btn--ghost btn--sm">
            搜索
          </button>
        </form>
      </div>

      {loading ? (
        <LoadingBlock />
      ) : error ? (
        <ErrorBlock message={error} onRetry={() => void fetchUsers(page, query)} />
      ) : !data || data.items.length === 0 ? (
        <div className="panel state-block">
          <p>没有找到用户。</p>
        </div>
      ) : (
        <section className="panel">
          <div className="table-wrap" tabIndex={0} role="region" aria-label="用户列表">
            <table>
              <thead>
                <tr>
                  <th>用户名</th>
                  <th>邮箱</th>
                  <th>显示名</th>
                  <th>分组</th>
                  <th>角色</th>
                  <th>参与</th>
                  <th>中奖</th>
                  <th>最近登录</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((user) => (
                  <tr key={user.id}>
                    <td>{user.username}</td>
                    <td>{user.email || '—'}</td>
                    <td>{user.displayName}</td>
                    <td>{user.groupName || '—'}</td>
                    <td>{user.isAdmin ? '管理员' : '普通用户'}</td>
                    <td>{user.entryCount}</td>
                    <td>{user.winCount}</td>
                    <td className="nowrap">{formatDate(user.lastLoginAt)}</td>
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
