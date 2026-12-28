import { BrandLogo, useSite } from '../components/Layout';
import { modes, games } from '../types';
import { Pagination } from '../components/Pagination';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatDate } from '../api';
import { useAuth } from '../auth';
import type { LotterySummary } from '../types';
import { Countdown } from '../components/Countdown';
import { StatusStamp } from '../components/StatusStamp';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '../components/States';

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'open', label: '进行中' },
  { key: 'upcoming', label: '即将开始' },
  { key: 'ended', label: '待开奖' },
  { key: 'drawn', label: '已开奖' },
];

export function HomePage() {
  const { siteName, siteLogo } = useSite();
  const { user } = useAuth();
  const [items, setItems] = useState<LotterySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, query] = useState('');
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('all');

  const [total, setTotal] = useState(0);
  const [featured, setFeatured] = useState<LotterySummary | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          page: String(page), pageSize: '9', q: search.trim(), status: filter,
        });
        const data = await api<{ items: LotterySummary[]; total: number }>(
          '/api/lotteries?' + params, { signal },
        );
        if (signal.aborted) return;
        setItems(data.items);
        setTotal(data.total);
        if (page === 1 && !search.trim() && filter === 'all') {
          setFeatured(data.items.find((item) => ['open', 'upcoming'].includes(item.phase)) ?? null);
        }
        if (page > 1 && !data.items.length) setPage(1);
      } catch (err) {
        if (!signal.aborted) setError(err instanceof Error ? err.message : '加载抽奖列表失败');
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, search ? 180 : 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [page, search, filter, retry]);

  return (
    <div className="container page">
      <section className="hero">
        <div data-block="intro" className="hero__copy">
          <h1>
            把好运，
            <br />
            装进票根。
          </h1>
          <p className="hero__lead">
            用你的 {siteName} 访问令牌登录，参与抽奖。挑一场即抽即中的活动试试手气，或留下票根等待统一开奖。
          </p>
          <div className="hero__actions">
            {user ? (
              <Link className="btn btn--primary" to="/me">
                查看我的奖品
              </Link>
            ) : (
              <Link className="btn btn--primary" to="/login">
                用访问令牌登录
              </Link>
            )}
            {user?.isAdmin ? (
              <Link className="btn btn--ghost" to="/admin/lotteries/new">
                创建抽奖
              </Link>
            ) : (
              <a className="btn btn--ghost" href="#lotteries">
                看看有哪些抽奖
              </a>
            )}
          </div>
        </div>

        <div data-block="featured" className="hero__ticket ticket ticket--hero">
          {featured ? (
            <>
              <div className="ticket__top">
                <span className="ticket__brand">
                  <BrandLogo src={siteLogo} size={22} />
                  {siteName} 抽奖
                </span>
                <StatusStamp phase={featured.phase} />
              </div>
              <h2 className="ticket__title">{featured.title}</h2>
              {featured.summary && <p className="ticket__desc">{featured.summary}</p>}
              <div className="ticket__divider" aria-hidden="true" />
              <div className="ticket__meta">
                <div>
                  <span className="meta-label">{featured.phase === 'open' ? '距结束' : '距开始'}</span>
                  <Countdown
                    target={featured.phase === 'open' ? featured.endAt : featured.startAt}
                    compact
                  />
                </div>
                <div>
                  <span className="meta-label">已参与</span>
                  <strong>{featured.entryCount}</strong>
                </div>
                <div>
                  <span className="meta-label">奖品</span>
                  <strong>{featured.totalPrizeQuantity} 份</strong>
                </div>
              </div>
              <Link to={`/lotteries/${featured.id}`} className="btn btn--ink btn--full">
                查看这场抽奖
              </Link>
            </>
          ) : (
            <div className="ticket__placeholder">
              <BrandLogo src={siteLogo} size={56} />
              <h2>暂无推荐抽奖</h2>
              <p>进行中和即将开始的活动会显示在这里。历史活动可在下方查看。</p>
              {user?.isAdmin ? (
                <Link className="btn btn--primary" to="/admin/lotteries/new">
                  去创建抽奖
                </Link>
              ) : null}
            </div>
          )}
        </div>
      </section>

      <section id="lotteries" className="section">
        <div className="section-head section-head--wrap">
          <h2>抽奖现场</h2>
          <input
            className="search-box"
            placeholder="搜索活动"
            maxLength={120}
            aria-label="搜索活动"
            value={search}
            onChange={(e) => {
              query(e.target.value);
              setPage(1);
            }}
          />
          <div className="filters" role="group" aria-label="按状态筛选">
            {FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                aria-pressed={filter === item.key}
                className={`filter ${filter === item.key ? 'filter--active' : ''}`}
                onClick={() => {
                  setFilter(item.key);
                  setPage(1);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <LoadingBlock label="正在把票根摆出来…" />
        ) : error ? (
          <ErrorBlock message={error} onRetry={() => setRetry((n) => n + 1)} />
        ) : items.length === 0 ? (
          <EmptyBlock title="这里暂时没有抽奖">
            {search
              ? '请尝试其他关键词。'
              : filter === 'all'
                ? '等管理员发布第一场抽奖，票根就会出现在这里。'
                : '换一个筛选条件看看。'}
          </EmptyBlock>
        ) : (
          <div className="lottery-grid">
            {items.map((item) => (
              <article key={item.id} className="ticket lottery-card">
                <div className="ticket__top">
                  <StatusStamp phase={item.phase} />
                  <span>
                    {modes[item.mode]} · {games[item.game]}
                  </span>
                </div>
                <h3 className="lottery-card__title">
                  <Link to={`/lotteries/${item.id}`}>{item.title}</Link>
                </h3>
                {item.summary && <p className="lottery-card__desc">{item.summary}</p>}
                <div className="ticket__divider" aria-hidden="true" />
                <div className="lottery-card__meta">
                  <span>
                    {item.prizeCount} 个奖品 · {item.totalPrizeQuantity} 份
                  </span>
                  <span>{item.entryCount} 人参与</span>
                </div>
                <div className="lottery-card__foot">
                  <span className="muted">
                    {item.phase === 'drawn' ? (
                      `开奖于 ${formatDate(item.drawnAt)}`
                    ) : item.phase === 'open' ? (
                      <Countdown target={item.endAt} compact />
                    ) : item.phase === 'upcoming' ? (
                      `开始于 ${formatDate(item.startAt)}`
                    ) : (
                      '等待管理员开奖'
                    )}
                  </span>
                  <Link className="text-link" to={`/lotteries/${item.id}`}>
                    查看票根
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
        {!loading && !error && total > 9 && (
          <Pagination page={page} pageSize={9} total={total} onChange={setPage} />
        )}
      </section>
    </div>
  );
}
