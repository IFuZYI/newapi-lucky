import { Reward } from '../components/Rewards';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatBytes, formatDate } from '../api';
import { useAuth } from '../auth';
import type { EntryItem, WinItem } from '../types';
import { StatusStamp } from '../components/StatusStamp';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '../components/States';

export function MePage() {
  const { user } = useAuth();
  const [entries, setEntries] = useState<EntryItem[]>([]);
  const [wins, setWins] = useState<WinItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [entryData, winData] = await Promise.all([
        api<{ items: EntryItem[] }>('/api/me/entries'),
        api<{ items: WinItem[] }>('/api/me/wins'),
      ]);
      setEntries(entryData.items);
      setWins(winData.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载个人数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!refresh) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<{ items: WinItem[] }>('/api/me/wins', { signal: controller.signal })
        .then(({ items }) => setWins(items))
        .catch(() => { /* Keep the current rewards visible if the refresh fails. */ });
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [refresh]);

  if (!user) return null;

  return (
    <div className="container page">
      <section className="profile ticket">
        <div className="profile__avatar">
          {(user.displayName || user.username).slice(0, 1).toUpperCase()}
        </div>
        <div className="profile__body">
          <h1>{user.displayName || user.username}</h1>
          <p className="muted">
            @{user.username} · {user.email || '未绑定邮箱'}
          </p>
          <div className="profile__meta">
            <span className="chip">分组 {user.groupName || '—'}</span>
            <span className="chip">角色 {user.isAdmin ? '管理员' : '普通用户'}</span>
            <span className="chip">注册于 {formatDate(user.createdAt)}</span>
          </div>
        </div>
        {user.isAdmin ? (
          <Link className="btn btn--ink" to="/admin">
            进入管理后台
          </Link>
        ) : null}
      </section>

      {loading ? (
        <LoadingBlock label="正在翻找你的票根…" />
      ) : error ? (
        <ErrorBlock message={error} onRetry={load} />
      ) : (
        <div className="me-grid">
          <section data-block="rewards" className="panel">
            <div className="section-head">
              <h2>我的奖品</h2>
              <span className="muted">{wins.length} 份</span>
            </div>
            {wins.length === 0 ? (
              <EmptyBlock title="还没有中奖记录">去首页看看正在进行的抽奖，参与后等待开奖。</EmptyBlock>
            ) : (
              <div className="win-list">
                {wins.map((win) => (
                  <article key={`${win.lotteryId}-${win.prizeId}`} className="win-item">
                    <div className="win-item__main">
                      <h3>{win.prizeName}</h3>
                      <p className="muted">
                        <Link className="text-link" to={`/lotteries/${win.lotteryId}`}>
                          {win.lotteryTitle}
                        </Link>{' '}
                        · 第 {win.rank} 位 · 开奖于 {formatDate(win.drawnAt)}
                      </p>
                      {win.prizeDescription ? <p className="prose">{win.prizeDescription}</p> : null}
                      <p className="muted">
                        {win.kind === 'file' && `${win.fileName} · ${formatBytes(win.fileSize)} · `}
                        {win.claimedAt ? '首次领取 ' + formatDate(win.claimedAt) : '待领取'}
                      </p>
                    </div>
                    <Reward
                      id={win.prizeId}
                      kind={win.kind}
                      onClaim={() => setRefresh((n) => n + 1)}
                    />
                  </article>
                ))}
              </div>
            )}
          </section>

          <section data-block="entries" className="panel">
            <div className="section-head">
              <h2>我的参与</h2>
              <span className="muted">{entries.length} 场</span>
            </div>
            {entries.length === 0 ? (
              <EmptyBlock title="还没有参与记录">
                <Link className="text-link" to="/">
                  去抽奖现场看看
                </Link>
              </EmptyBlock>
            ) : (
              <div className="entry-list">
                {entries.map((entry) => (
                  <article key={entry.entryId} className="entry-item">
                    <div>
                      <h3>
                        <Link className="text-link" to={`/lotteries/${entry.lotteryId}`}>
                          {entry.lotteryTitle}
                        </Link>
                      </h3>
                      <p className="muted">参与于 {formatDate(entry.joinedAt)}</p>
                    </div>
                    <div className="entry-item__status">
                      {entry.win ? (
                        <span className="win-tag">中奖 · {entry.win.prizeName}</span>
                      ) : entry.result === 'lost' ? (
                        <span>未中奖</span>
                      ) : (
                        <StatusStamp phase={entry.phase} />
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
