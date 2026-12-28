import { games, modes, kindNames } from '../types';
import { Reveal } from '../components/Reveal';
import { Reward } from '../components/Rewards';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, formatBytes, formatDate } from '../api';
import { useAuth } from '../auth';
import { useToast } from '../toast';
import type { LotteryDetail } from '../types';
import { Countdown } from '../components/Countdown';
import { ProofPanel } from '../components/ProofPanel';
import { StatusStamp } from '../components/StatusStamp';
import { ErrorBlock, LoadingBlock } from '../components/States';

export function LotteryDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [lottery, setLottery] = useState<LotteryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [auto, autoPlay] = useState(false);
  const [shown, show] = useState(false);
  const [joining, setJoining] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await api<LotteryDetail>(`/api/lotteries/${id}`);
      setLottery(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载抽奖详情失败');
    } finally {
      setLoading(false);
    }
  }, [id, user?.id]);

  useEffect(() => {
    setLoading(true);
    autoPlay(false);
    show(false);
    setLottery(null);
    void load();
  }, [load]);

  useEffect(() => {
    if (!lottery || lottery.status !== 'published' || joining) return;
    const interval = setInterval(() => {
      if (!document.hidden) void load();
    }, 10000);
    return () => clearInterval(interval);
  }, [lottery, joining, load]);
  const join = async () => {
    if (!lottery) return;
    setJoining(true);
    try {
      const joined = await api<{ result: string }>(`/api/lotteries/${lottery.id}/join`, {
        method: 'POST',
      });
      if (joined.result !== 'pending') autoPlay(true);
      else toast.success('参与成功，祝你好运');
      await load();
      if (joined.result !== 'pending')
        requestAnimationFrame(() =>
          document.getElementById('reveal')?.scrollIntoView({ block: 'center' }),
        );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '参与失败');
    } finally {
      setJoining(false);
    }
  };

  if (loading) {
    return (
      <div className="container page">
        <LoadingBlock label="正在展开票根…" />
      </div>
    );
  }

  if (error || !lottery) {
    return (
      <div className="container page">
        <ErrorBlock
          message={error || '抽奖不存在'}
          onRetry={() => {
            setLoading(true);
            void load();
          }}
        />
        <p className="center">
          <Link className="text-link" to="/">
            返回首页
          </Link>
        </p>
      </div>
    );
  }

  const totalPrizes = lottery.prizes.reduce((sum, prize) => sum + prize.quantity, 0);
  const isFull = lottery.maxParticipants !== null && lottery.entryCount >= lottery.maxParticipants;

  const decided = lottery.result === 'won' || lottery.result === 'lost';
  const renderAction = () => {
    if (!user) {
      const label =
        lottery.phase === 'drawn'
          ? '登录查看中奖结果'
          : lottery.phase === 'ended'
            ? '登录查看抽奖'
            : '登录后参与';
      return (
        <Link className="btn btn--primary btn--full" to={`/login?next=/lotteries/${lottery.id}`}>
          {label}
        </Link>
      );
    }
    if (decided)
      return (
        <a className="btn btn--primary" href="#reveal">
          {shown ? '查看结果' : '揭晓结果'}
        </a>
      );
    if (lottery.phase === 'drawn') return <p>活动已结束，你未参与本场抽奖。</p>;
    if (lottery.myEntry) {
      return <div className="joined-badge">✓ 已参与，等待开奖</div>;
    }
    if (lottery.phase === 'open') {
      return (
        <button
          type="button"
          className="btn btn--primary btn--full"
          onClick={join}
          disabled={joining || isFull}
        >
          {isFull
            ? '参与人数已满'
            : joining
              ? '正在参与…'
              : lottery.mode === 'instant'
                ? '立即抽奖'
                : '参与抽奖'}
        </button>
      );
    }
    if (lottery.phase === 'upcoming') {
      return (
        <button type="button" className="btn btn--ghost btn--full" disabled>
          尚未开始
        </button>
      );
    }
    if (lottery.phase === 'ended') {
      return (
        <button type="button" className="btn btn--ghost btn--full" disabled>
          已结束，等待开奖
        </button>
      );
    }
    return null;
  };

  return (
    <div className="container page">
      <div className="detail-head">
        <div>
          <Link to="/" className="back-link">
            ← 返回抽奖现场
          </Link>
          <p>
            {modes[lottery.mode]} · {games[lottery.game]}{' '}
            {lottery.mode === 'instant' &&
              (lottery.pool === 'fixed'
                ? ' · 固定奖池，抽取后不放回'
                : ' · 独立概率，发完的奖项转为未中奖')}
          </p>
          <h1>{lottery.title}</h1>
          <p className="lead prose">{lottery.description || '管理员还没有填写描述。'}</p>
        </div>
        <div className="detail-head__stamp">
          <StatusStamp phase={lottery.phase} animate={lottery.phase === 'drawn'} />
        </div>
      </div>

      <div className="detail-grid">
        <div className="detail-main">
          {decided && (
            <div data-block="reveal" id="reveal">
              <Reveal
                auto={auto}
                key={lottery.id}
                game={lottery.game}
                prizes={lottery.prizes}
                winner={lottery.myWins[0]?.prizeId}
                complete={() => show(true)}
              />
            </div>
          )}
          {shown && lottery.myWins.length > 0 ? (
            <section data-block="reward" className="win-banner ticket">
              <div className="ticket__top">
                <span className="ticket__brand">中奖票根</span>
                <span className="win-banner__tag">恭喜</span>
              </div>
              <h2>你抽中了！</h2>
              <div className="win-banner__prizes">
                {lottery.myWins.map((win) => (
                  <div key={win.prizeId} className="win-banner__prize">
                    <div>
                      <strong>{win.prizeName}</strong>
                      <span className="muted">第 {win.rank} 位</span>
                    </div>
                    <Reward id={win.prizeId} kind={win.kind} />
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section data-block="prizes" className="panel">
            <div className="section-head">
              <h2>奖品</h2>
              <span className="muted">共 {totalPrizes} 份</span>
            </div>
            <div className="prize-grid">
              {lottery.prizes.map((prize) => {
                const win = lottery.myWins.find((item) => item.prizeId === prize.id);
                return (
                  <article key={prize.id} className="prize-card">
                    <div className="prize-card__head">
                      <h3>
                        {prize.level} {prize.name}
                      </h3>
                      <span className="prize-card__qty">× {prize.quantity}</span>
                    </div>
                    {prize.description ? <p className="prose">{prize.description}</p> : null}
                    {prize.cover && <img className="cover" src={prize.cover} alt="" />}
                    <p>
                      {kindNames[prize.kind]} {prize.kind === 'file' && formatBytes(prize.fileSize)}
                    </p>
                    <p>
                      剩余 {prize.remaining} 份{' '}
                      {lottery.mode === 'instant' &&
                        lottery.pool === 'probability' &&
                        ` · ${prize.remaining ? prize.probability / 10000 : 0}%`}
                    </p>
                    {shown && win && <Reward id={prize.id} kind={win.kind} />}
                  </article>
                );
              })}
            </div>
          </section>

          {lottery.rules ? (
            <section data-block="rules" className="panel">
              <h2>抽奖规则</h2>
              <p className="prose">{lottery.rules}</p>
            </section>
          ) : null}

          {lottery.phase === 'drawn' ? (
            <section data-block="winners" className="panel">
              <div className="section-head">
                <h2>中奖名单</h2>
                <span className="muted">已开奖</span>
              </div>
              {lottery.winners.length === 0 ? (
                <p className="muted">本场没有产生中奖者。</p>
              ) : (
                <div className="winner-groups">
                  {lottery.winners.map((group) => (
                    <div key={group.prizeId} className="winner-group">
                      <h3>{group.prizeName}</h3>
                      <ul>
                        {group.winners.map((winner) => (
                          <li key={`${group.prizeId}-${winner.rank}`}>
                            <span className="rank">{winner.rank}</span>
                            <span>{winner.displayName}</span>
                            <span className="muted">@{winner.username}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          <ProofPanel
            entryCount={lottery.entryCount}
            ruleHash={lottery.ruleHash}
            proof={lottery.proof}
            seedCommitment={lottery.seedCommitment}
            lotteryId={lottery.id}
            prizes={lottery.prizes}
            winnerEntries={lottery.winners.flatMap((group) =>
              group.winners.map((winner) => ({
                prizeId: group.prizeId,
                entryId: winner.entryId,
              })),
            )}
          />
        </div>

        <aside className="detail-side">
          <section className="panel action-panel">
            <div className="action-panel__row">
              <span className="meta-label">开始</span>
              <strong>{formatDate(lottery.startAt)}</strong>
            </div>
            <div className="action-panel__row">
              <span className="meta-label">结束</span>
              <strong>{formatDate(lottery.endAt)}</strong>
            </div>
            {lottery.phase === 'open' ? (
              <div className="action-panel__count">
                <span className="meta-label">距结束</span>
                <Countdown target={lottery.endAt} onDone={load} />
              </div>
            ) : null}
            {lottery.phase === 'upcoming' ? (
              <div className="action-panel__count">
                <span className="meta-label">距开始</span>
                <Countdown target={lottery.startAt} onDone={load} />
              </div>
            ) : null}
            <div className="action-panel__row">
              <span className="meta-label">参与人数</span>
              <strong>
                {lottery.entryCount}
                {lottery.maxParticipants !== null ? ` / ${lottery.maxParticipants}` : ''}
              </strong>
            </div>
            {lottery.maxParticipants !== null && lottery.phase === 'open' && (
              <p>剩余 {lottery.maxParticipants - lottery.entryCount} 个参与名额</p>
            )}
            {renderAction()}
          </section>
        </aside>
      </div>
    </div>
  );
}
