import { useEffect, useState } from 'react';
import { api, formatDate } from '../api';
import type { AdminLotteryDetail, Participant, Paged } from '../types';
import { Reward } from './Rewards';
import { ProofPanel } from './ProofPanel';
import { Pagination } from './Pagination';
import { ErrorBlock, LoadingBlock } from './States';

export function AdminResults({ detail }: { detail: AdminLotteryDetail }) {
  const { lottery } = detail;
  const { id } = lottery;
  const isDrawn = lottery.status === 'drawn';
  const isCancelled = lottery.status === 'cancelled';
  const [participants, setParticipants] = useState<Paged<Participant> | null>(null);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setParticipantsLoading(true);
    setError('');
    setParticipants(null);
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams({ page: String(page), pageSize: '10', q: query.trim() });
      try {
        const data = await api<Paged<Participant>>(
          `/api/admin/lotteries/${id}/participants?${params}`,
          { signal },
        );
        if (!signal.aborted) setParticipants(data);
      } catch (err) {
        if (!signal.aborted) setError(err instanceof Error ? err.message : '加载参与者失败');
      } finally {
        if (!signal.aborted) setParticipantsLoading(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [id, page, query, detail, retry]);
  return (
    <>
      {isDrawn || lottery.mode === 'instant' ? (
        <section className="panel">
          <div className="section-head">
            <h2>中奖名单</h2>
            <a
              className="btn btn--ghost btn--sm"
              href={`/api/admin/lotteries/${id}/export?type=winners`}
            >
              导出中奖名单 CSV
            </a>
          </div>
          {detail.winners.length === 0 ? (
            <p className="muted">本场没有产生中奖者。</p>
          ) : (
            <div className="table-wrap" tabIndex={0} role="region" aria-label="中奖名单">
              <table>
                <thead>
                  <tr>
                    <th>奖品</th>
                    <th>序号</th>
                    <th>用户名</th>
                    <th>邮箱</th>
                    <th>显示名</th>
                    <th>开奖时间</th>
                    <th>领取内容</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.winners.map((winner) => (
                    <tr key={`${winner.prizeId}-${winner.entryId}`}>
                      <td>{winner.prizeName}</td>
                      <td>{winner.rank}</td>
                      <td>{winner.username}</td>
                      <td>{winner.email || '—'}</td>
                      <td>{winner.displayName}</td>
                      <td className="nowrap">{formatDate(winner.drawnAt)}</td>
                      <td>
                        <Reward
                          id={winner.prizeId}
                          kind={detail.prizes.find((p) => p.id === winner.prizeId)!.kind}
                          userId={winner.userId}
                        />{' '}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      <section className="panel">
        <div className="section-head">
          <h2>参与者</h2>
          <a
            className="btn btn--ghost btn--sm"
            href={`/api/admin/lotteries/${id}/export?type=participants`}
          >
            导出参与者 CSV
          </a>
        </div>
        <div className="search-form">
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            placeholder="搜索用户名、邮箱或显示名"
            aria-label="搜索参与者"
          />
        </div>
        {participantsLoading ? (
          <LoadingBlock label="加载参与者…" />
        ) : error ? (
          <ErrorBlock message={error} onRetry={() => setRetry((n) => n + 1)} />
        ) : !participants || participants.items.length === 0 ? (
          <p className="muted">暂无参与者。</p>
        ) : (
          <div className="table-wrap" tabIndex={0} role="region" aria-label="参与者">
            <table>
              <thead>
                <tr>
                  <th>用户名</th>
                  <th>邮箱</th>
                  <th>显示名</th>
                  <th>参与时间</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {participants.items.map((participant) => (
                  <tr key={participant.entryId}>
                    <td>{participant.username}</td>
                    <td>{participant.email || '—'}</td>
                    <td>{participant.displayName}</td>
                    <td className="nowrap">{formatDate(participant.joinedAt)}</td>
                    <td>
                      {participant.winner ? (
                        <span className="win-tag">
                          中奖 · {participant.winner.prizeName}（第 {participant.winner.rank} 位）
                        </span>
                      ) : (
                        <span className="muted">
                          {isDrawn || lottery.mode === 'instant'
                            ? '未中奖'
                            : isCancelled
                              ? '已取消'
                              : '待开奖'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {participants ? (
          <Pagination
            page={participants.page}
            total={participants.total}
            pageSize={participants.pageSize}
            onChange={setPage}
          />
        ) : null}
      </section>
      <ProofPanel
        entryCount={lottery.entryCount}
        ruleHash={lottery.ruleHash}
        proof={detail.proof}
        seedCommitment={lottery.seedCommitment}
        lotteryId={lottery.id}
        prizes={detail.prizes}
        winnerEntries={detail.winners.map((winner) => ({
          prizeId: winner.prizeId,
          entryId: winner.entryId,
        }))}
      />
    </>
  );
}
