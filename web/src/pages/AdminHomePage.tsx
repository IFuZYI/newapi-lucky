import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatBytes, formatDate } from '../api';
import type { AdminLotterySummary, AdminStats } from '../types';
import { StatusStamp } from '../components/StatusStamp';
import { ErrorBlock, LoadingBlock } from '../components/States';

export function AdminHomePage() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [lotteries, setLotteries] = useState<AdminLotterySummary[]>([]);
  const [lotteryTotal, setLotteryTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [statsData, listData] = await Promise.all([
        api<AdminStats>('/api/admin/stats'),
        api<{ items: AdminLotterySummary[]; total: number }>('/api/admin/lotteries?pageSize=10'),
      ]);
      setStats(statsData);
      setLotteries(listData.items);
      setLotteryTotal(listData.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载管理数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="container page">
        <LoadingBlock label="正在整理后台数据…" />
      </div>
    );
  }
  if (error || !stats) {
    return (
      <div className="container page">
        <ErrorBlock message={error || '加载失败'} onRetry={load} />
      </div>
    );
  }

  return (
    <div className="container page">
      <div className="page-head">
        <div>
          <h1>管理后台</h1>
          <p className="lead">管理活动、库存与网站外观。</p>
        </div>
        <div className="page-head__actions">
          <Link className="btn btn--primary" to="/admin/lotteries/new">
            创建抽奖
          </Link>
          <Link className="btn btn--ghost" to="/admin/lotteries">
            抽奖列表
          </Link>
          <Link className="btn btn--ghost" to="/admin/themes">
            外观管理
          </Link>
          <Link className="btn btn--ghost" to="/admin/inventory">
            奖品库存
          </Link>
          <Link className="btn btn--ghost" to="/admin/users">
            用户
          </Link>
          <Link className="btn btn--ghost" to="/admin/audit">
            审计日志
          </Link>
        </div>
      </div>

      <section className="panel">
        <h2>
          待开奖 {stats.pending} 场 · 剩余奖品 {stats.inventory} 份
        </h2>
        <div className="trend">
          近七天参与{' '}
          {stats.trend.map((t) => (
            <span key={t.day}>
              {t.day.slice(5)} <meter value={t.n} max={Math.max(...stats.trend.map((d) => d.n))} /> {t.n}
            </span>
          ))}
          {!stats.trend.length && '暂无参与'}
        </div>
      </section>
      <div className="stat-grid">
        <div className="stat">
          <span className="stat__label">用户</span>
          <strong className="stat__value">{stats.users}</strong>
        </div>
        <div className="stat">
          <span className="stat__label">抽奖</span>
          <strong className="stat__value">{stats.lotteries}</strong>
        </div>
        <div className="stat">
          <span className="stat__label">参与</span>
          <strong className="stat__value">{stats.entries}</strong>
        </div>
        <div className="stat">
          <span className="stat__label">中奖</span>
          <strong className="stat__value">{stats.winners}</strong>
        </div>
        <div className="stat">
          <span className="stat__label">奖品文件</span>
          <strong className="stat__value stat__value--small">{formatBytes(stats.storageBytes)}</strong>
        </div>
      </div>

      <section className="panel">
        <div className="section-head">
          <h2>最近的抽奖</h2>
          <span className="muted">
            共 {lotteryTotal} 场 ·{' '}
            <Link className="text-link" to="/admin/lotteries">
              查看全部
            </Link>
          </span>
        </div>
        {lotteries.length === 0 ? (
          <p className="muted">还没有抽奖，点击「创建抽奖」开始第一场。</p>
        ) : (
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
                {lotteries.map((item) => (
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
        )}
      </section>

      <section className="panel">
        <div className="section-head">
          <h2>最近操作</h2>
          <Link className="text-link" to="/admin/audit">
            查看全部
          </Link>
        </div>
        {stats.recentAudit.length === 0 ? (
          <p className="muted">暂无操作记录。</p>
        ) : (
          <ul className="audit-list">
            {stats.recentAudit.map((item) => (
              <li key={item.id}>
                <span className="audit-list__action">{item.action}</span>
                <span>{item.actorUsername || '系统'}</span>
                <span className="muted">{formatDate(item.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
