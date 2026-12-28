import { DraftFields, DraftSteps, type EditForm } from '../components/Draft';
import { PrizeEditor, PrizeSummary, Reward, type PrizeEditorState } from '../components/Rewards';
import { Wizard, type WizardNavigation } from '../components/Wizard';
import { modes, games } from '../types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, formatDate, toDateTimeLocal } from '../api';
import { useToast } from '../toast';
import type { AdminLotteryDetail, Participant, Paged, Prize } from '../types';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { ProofPanel } from '../components/ProofPanel';
import { StatusStamp } from '../components/StatusStamp';
import { ErrorBlock, LoadingBlock } from '../components/States';

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

export function AdminLotteryPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();

  const [detail, setDetail] = useState<AdminLotteryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [editForm, setEditForm] = useState<EditForm>({
    title: '',
    summary: '',
    description: '',
    rules: '',
    startAt: '',
    endAt: '',
    maxParticipants: '',
  });

  const [step, setStep] = useState(location.search.includes('step=prizes') ? 1 : 0);
  const [mode, setMode] = useState<keyof typeof modes>('manual');
  const wizard = useRef<WizardNavigation>(null);
  const basics = useRef<HTMLFormElement>(null);
  const original = useRef<EditForm>(editForm);
  const editingPrize = useRef<PrizeEditorState>(null);
  const newPrize = useRef<PrizeEditorState>(null);
  function canLeavePrizes(...editors: (PrizeEditorState | null)[]) {
    if (editors.some((editor) => editor?.busy)) {
      toast.error('正在处理奖品，请稍候');
      return false;
    }
    return !editors.some((editor) => editor?.dirty) ||
      window.confirm('奖品尚未保存。确定放弃修改吗？取消后可继续编辑并保存。');
  }
  function go(target: number, data = detail) {
    if (target === 6 && data) {
      const { lottery, prizes } = data;
      const limit = lottery.maxParticipants ?? 0;
      const instant = lottery.mode === 'instant';
      if ((lottery.mode === 'full' && !limit) ||
          (instant && lottery.pool === 'fixed' && limit < prizes.reduce((n, p) => n + p.quantity, 0))) {
        toast.error('请先设置足够的参与名额');
        return setStep(2);
      }
      if (instant && lottery.pool === 'probability' &&
          (prizes.some((p) => p.probability <= 0) ||
           prizes.reduce((n, p) => n + p.probability, 0) > 1000000)) {
        toast.error('请先填写每个奖品的中奖概率，合计不能超过 100%');
        return setStep(3);
      }
    }
    setStep(target);
  }
  function visit(target: number) {
    if (target === step || busy) return;
    if (wizard.current) return wizard.current.visit(target);
    if (step === 1) {
      if (!canLeavePrizes(editingPrize.current, newPrize.current)) return;
      edit(null);
    }
    if (step === 0 && original.current !== editForm) {
      if (basics.current?.reportValidity()) void saveEdit(target);
      return;
    }
    go(target);
  }
  const [editing, edit] = useState<number | null>(null);
  const [participants, setParticipants] = useState<Paged<Participant> | null>(null);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadDetail = useCallback(
    async (syncForm = true) => {
      const data = await api<AdminLotteryDetail>(`/api/admin/lotteries/${id}`);
      setDetail(data);
      setMode(data.lottery.mode);
      if (syncForm) {
        original.current = {
          title: data.lottery.title,
          summary: data.lottery.summary,
          description: data.lottery.description,
          rules: data.lottery.rules,
          startAt: toDateTimeLocal(new Date(data.lottery.startAt)),
          endAt: toDateTimeLocal(new Date(data.lottery.endAt)),
          maxParticipants:
            data.lottery.maxParticipants !== null ? String(data.lottery.maxParticipants) : '',
        };
        setEditForm(original.current);
      }
      return data;
    },
    [id],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    loadDetail()
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : '加载抽奖失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadDetail]);

  const loadParticipants = useCallback(
    async (targetPage: number, search: string) => {
      setParticipantsLoading(true);
      try {
        const data = await api<Paged<Participant>>(
          `/api/admin/lotteries/${id}/participants?page=${targetPage}&pageSize=10&q=${encodeURIComponent(search.trim())}`,
        );
        setParticipants(data);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '加载参与者失败');
      } finally {
        setParticipantsLoading(false);
      }
    },
    [id, toast],
  );

  useEffect(() => {
    if (!detail || detail.lottery.status === 'draft') return;
    const timer = window.setTimeout(() => {
      void loadParticipants(page, query);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [page, query, loadParticipants, detail]);

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      await confirm.onConfirm();
      setConfirm(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败');
    } finally {
      setConfirmBusy(false);
    }
  };

  const saveEdit = async (target: number) => {
    if (!detail) return;
    const startMs = new Date(editForm.startAt).getTime();
    const endMs = new Date(editForm.endAt).getTime();
    if (!editForm.title.trim()) {
      toast.error('请输入抽奖标题');
      return;
    }
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      toast.error('结束时间必须晚于开始时间');
      return;
    }
    let max: number | null = null;
    if (editForm.maxParticipants.trim()) {
      max = Number(editForm.maxParticipants);
      if (!Number.isInteger(max) || max < 1) {
        toast.error('人数上限必须是正整数');
        return;
      }
    }
    setBusy(true);
    try {
      await api(`/api/admin/lotteries/${id}`, {
        method: 'PATCH',
        json: {
          title: editForm.title.trim(),
          summary: editForm.summary,
          description: editForm.description,
          rules: editForm.rules,
          startAt: startMs,
          endAt: endMs,
          maxParticipants: max,
        },
      });
      toast.success('已保存修改');
      go(target, await loadDetail());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const publishLottery = () => {
    if (!detail) return;
    if (detail.prizes.length === 0) {
      toast.error('请先至少添加一个奖品');
      return;
    }
    setConfirm({
      title: '发布抽奖',
      message: '发布后基础信息与奖品将锁定，不能再修改。确定现在发布吗？',
      confirmLabel: '发布',
      onConfirm: async () => {
        await api(`/api/admin/lotteries/${id}/publish`, { method: 'POST' });
        toast.success('抽奖已发布');
        await loadDetail();
      },
    });
  };

  const cancelLottery = () => {
    setConfirm({
      title: '取消抽奖',
      message: '取消后该抽奖不再公开，也不能开奖。确定取消吗？',
      confirmLabel: '取消抽奖',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/lotteries/${id}/cancel`, { method: 'POST' });
        toast.success('抽奖已取消');
        await loadDetail();
      },
    });
  };

  const deleteLottery = () => {
    setConfirm({
      title: '删除抽奖',
      message: '删除后奖品文件也会被移除，且无法恢复。确定删除吗？',
      confirmLabel: '删除',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/lotteries/${id}`, { method: 'DELETE' });
        toast.success('抽奖已删除');
        navigate('/admin');
      },
    });
  };

  const drawLottery = () => {
    if (!detail) return;
    const instant = detail.lottery.mode === 'instant';
    const ended = detail.lottery.phase === 'ended';
    setConfirm({
      title: instant ? '结束活动' : ended ? '开奖' : '提前开奖',
      message: instant
        ? '结束后不再接受参与，已发奖品保留，将公示中奖名单和复核材料。'
        : ended
          ? '开奖后将公示中奖名单和验证证明，无法撤销。确定开奖吗？'
          : '抽奖尚未到结束时间。提前开奖会跳过剩余等待时间，且无法撤销。确定提前开奖吗？',
      confirmLabel: instant ? '结束活动' : ended ? '开奖' : '提前开奖',
      danger: !ended,
      onConfirm: async () => {
        const result = await api<{ winners: unknown[] }>(
          `/api/admin/lotteries/${id}/${detail.lottery.mode === 'instant' ? 'finish' : 'draw'}`,
          {
            method: 'POST',
            json: { force: !ended },
          },
        );
        toast.success(`开奖完成，共 ${result.winners.length} 位中奖者`);
        await loadDetail();
      },
    });
  };

  const deletePrize = (prize: Prize) => {
    setConfirm({
      title: '删除奖品',
      message: `确定删除「${prize.name}」吗？对应文件也会被移除。`,
      confirmLabel: '删除',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/prizes/${prize.id}`, { method: 'DELETE' });
        toast.success('奖品已删除');
        await loadDetail(false);
      },
    });
  };

  if (loading) {
    return (
      <div className="container page">
        <LoadingBlock label="正在打开抽奖后台…" />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="container page">
        <ErrorBlock message={error || '抽奖不存在'} onRetry={() => void loadDetail()} />
      </div>
    );
  }

  const lottery = detail.lottery;
  const isDraft = lottery.status === 'draft';
  const isPublished = lottery.status === 'published';
  const isDrawn = lottery.status === 'drawn';
  const isCancelled = lottery.status === 'cancelled';
  const totalPrizes = detail.prizes.reduce((sum, prize) => sum + prize.quantity, 0);

  return (
    <div className={isDraft ? 'container page draft-page' : 'container page'}>
      <div className="page-head">
        <div>
          <Link to="/admin" className="back-link">
            ← 返回管理后台
          </Link>
          <div className="title-row">
            <h1>{lottery.title}</h1>
            <StatusStamp phase={lottery.phase} animate={isDrawn} />
          </div>
          {!isDraft && (
            <>
              <p>
                {modes[lottery.mode]} · {games[lottery.game]}
              </p>
              {lottery.summary && <p className="prose">首页简述：{lottery.summary}</p>}
              <p className="lead prose">{lottery.description || '暂无描述'}</p>
            </>
          )}
        </div>
        <div className="page-head__actions">
          {isDraft ? (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => visit(6)}
              disabled={busy || !totalPrizes}
            >
              预览发布
            </button>
          ) : null}
          {isPublished && (lottery.mode === 'manual' || lottery.mode === 'instant' || lottery.phase === 'ended') ? (
            <button
              type="button"
              className="btn btn--primary"
              onClick={drawLottery}
              disabled={busy}
            >
              {lottery.mode === 'instant' ? '结束活动' : '开奖'}
            </button>
          ) : null}
          {isDraft || (isPublished && !(lottery.mode === 'instant' && detail.entryCount)) ? (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={cancelLottery}
              disabled={busy}
            >
              取消抽奖
            </button>
          ) : null}
          {isDraft || isCancelled ? (
            <button
              type="button"
              className="btn btn--danger"
              onClick={deleteLottery}
              disabled={busy}
            >
              删除抽奖
            </button>
          ) : null}
          {isPublished && (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await loadDetail();
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : '刷新失败');
                } finally {
                  setBusy(false);
                }
              }}
            >
              刷新活动
            </button>
          )}
          {isPublished || isDrawn ? (
            <Link className="btn btn--ghost" to={`/lotteries/${lottery.id}`}>
              查看公开页
            </Link>
          ) : null}
        </div>
      </div>

      <div className={isDraft ? 'admin-main draft-sheet' : 'admin-main'}>
        {isDraft && (
          <DraftSteps
            step={step}
            instant={mode === 'instant'}
            hasPrizes={totalPrizes > 0}
            go={visit}
          />
        )}
        {isDraft ? (
          step === 0 && (
            <section className="panel">
              <div className="section-head">
                <h2>基础信息</h2>
                <span className="muted">草稿可编辑</span>
              </div>
              <form
                ref={basics}
                className="form"
                inert={busy}
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveEdit(1);
                }}
              >
                <DraftFields value={editForm} change={setEditForm} />
                <div className="form-actions">
                  <button type="submit" className="btn btn--primary" disabled={busy}>
                    {busy ? '保存中…' : '保存并继续'}
                  </button>
                </div>
              </form>
            </section>
          )
        ) : (
          <section className="panel">
            <div className="section-head">
              <h2>基础信息</h2>
            </div>
            <dl className="info-grid">
              <div>
                <dt>开始时间</dt>
                <dd>{formatDate(lottery.startAt)}</dd>
              </div>
              <div>
                <dt>结束时间</dt>
                <dd>{formatDate(lottery.endAt)}</dd>
              </div>
              <div>
                <dt>人数上限</dt>
                <dd>{lottery.maxParticipants ?? '不限'}</dd>
              </div>
              <div>
                <dt>参与人数</dt>
                <dd>{lottery.entryCount}</dd>
              </div>
              <div>
                <dt>创建时间</dt>
                <dd>{formatDate(lottery.createdAt)}</dd>
              </div>
              <div>
                <dt>开奖时间</dt>
                <dd>{formatDate(lottery.drawnAt)}</dd>
              </div>
            </dl>
            {lottery.rules ? (
              <>
                <h3>抽奖规则</h3>
                <p className="prose">{lottery.rules}</p>
              </>
            ) : null}
          </section>
        )}
        {(!isDraft || step === 1) && (
          <section className="panel">
            <div className="section-head">
              <h2>奖品</h2>
              <span className="muted">
                {detail.prizes.length} 个奖品 · 共 {totalPrizes} 份
              </span>
            </div>

            {detail.prizes.length === 0 ? (
              isDraft ? null : (
                <p className="muted">还没有奖品。</p>
              )
            ) : (
              <div className="admin-prize-list">
                {detail.prizes.map((prize) => (
                  <article key={prize.id} className="admin-prize">
                    {isDraft && editing === prize.id ? (
                      <PrizeEditor
                        ref={editingPrize}
                        lotteryId={lottery.id}
                        prize={prize}
                        cancel={() => edit(null)}
                        done={async () => {
                          edit(null);
                          await loadDetail(false);
                        }}
                      />
                    ) : (
                      <>
                        <PrizeSummary p={prize} />
                        <div className="form-actions">
                          {prize.kind !== 'code' && <Reward id={prize.id} kind={prize.kind} />}
                          {isDraft && (
                            <>
                              <button className="btn btn--ghost" onClick={() => canLeavePrizes(editingPrize.current) && edit(prize.id)}>
                                编辑
                              </button>
                              <button
                                className="btn btn--danger"
                                onClick={() => deletePrize(prize)}
                              >
                                删除
                              </button>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </article>
                ))}
              </div>
            )}
            {isDraft && (
              <>
                <div className={totalPrizes ? 'subpanel' : ''}>
                  {totalPrizes > 0 && <h3>继续添加奖品</h3>}
                  <PrizeEditor
                    ref={newPrize}
                    lotteryId={lottery.id}
                    done={async () => {
                      await loadDetail(false);
                    }}
                  />
                </div>
                {totalPrizes > 0 && (
                  <div className="draft-next">
                    <button className="btn btn--primary" onClick={() => visit(2)}>
                      下一步，设置开奖方式
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}
        {isDraft && step >= 2 && (
          <Wizard
            ref={wizard}
            mode={mode}
            select={setMode}
            key={step}
            detail={detail}
            step={step}
            go={go}
            refresh={loadDetail}
            publish={publishLottery}
          />
        )}
        {!isDraft && (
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
                                中奖 · {participant.winner.prizeName}（第 {participant.winner.rank}{' '}
                                位）
                              </span>
                            ) : (
                              <span className="muted">
                                {isDrawn || lottery.mode === 'instant' ? '未中奖' : isCancelled ? '已取消' : '待开奖'}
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
        )}{' '}
      </div>

      <Modal
        open={Boolean(confirm)}
        title={confirm?.title || ''}
        onClose={() => {
          if (!confirmBusy) setConfirm(null);
        }}
        footer={
          confirm ? (
            <>
              <button
                type="button"
                className="btn btn--ghost"
                data-initial-focus
                onClick={() => setConfirm(null)}
                disabled={confirmBusy}
              >
                取消
              </button>
              <button
                type="button"
                className={`btn ${confirm.danger ? 'btn--danger-solid' : 'btn--primary'}`}
                onClick={runConfirm}
                disabled={confirmBusy}
              >
                {confirmBusy ? '处理中…' : confirm.confirmLabel}
              </button>
            </>
          ) : undefined
        }
      >
        <p>{confirm?.message}</p>
      </Modal>
    </div>
  );
}
