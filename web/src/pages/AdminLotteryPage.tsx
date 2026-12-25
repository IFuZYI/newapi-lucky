import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, formatBytes, formatDate, toDateTimeLocal } from '../api';
import { useToast } from '../toast';
import type { AdminLotteryDetail, Participant, Paged, Prize } from '../types';
import { Modal } from '../components/Modal';
import { Pagination } from '../components/Pagination';
import { ProofPanel } from '../components/ProofPanel';
import { StatusStamp } from '../components/StatusStamp';
import { ErrorBlock, LoadingBlock } from '../components/States';

interface EditForm {
  title: string;
  description: string;
  rules: string;
  startAt: string;
  endAt: string;
  maxParticipants: string;
}

interface PrizeForm {
  name: string;
  description: string;
  quantity: string;
  sortOrder: string;
  file: File | null;
}

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

const EMPTY_PRIZE_FORM: PrizeForm = {
  name: '',
  description: '',
  quantity: '1',
  sortOrder: '0',
  file: null,
};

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
    description: '',
    rules: '',
    startAt: '',
    endAt: '',
    maxParticipants: '',
  });

  const [prizeForm, setPrizeForm] = useState<PrizeForm>(EMPTY_PRIZE_FORM);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [prizeUploading, setPrizeUploading] = useState(false);
  const [editingPrizeId, setEditingPrizeId] = useState<number | null>(null);
  const [editPrizeForm, setEditPrizeForm] = useState<PrizeForm>(EMPTY_PRIZE_FORM);

  const [participants, setParticipants] = useState<Paged<Participant> | null>(null);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadDetail = useCallback(async (syncForm = true) => {
    const data = await api<AdminLotteryDetail>(`/api/admin/lotteries/${id}`);
    setDetail(data);
    if (syncForm) {
      setEditForm({
        title: data.lottery.title,
        description: data.lottery.description,
        rules: data.lottery.rules,
        startAt: toDateTimeLocal(new Date(data.lottery.startAt)),
        endAt: toDateTimeLocal(new Date(data.lottery.endAt)),
        maxParticipants:
          data.lottery.maxParticipants !== null ? String(data.lottery.maxParticipants) : '',
      });
    }
    return data;
  }, [id]);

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
    const timer = window.setTimeout(() => {
      void loadParticipants(page, query);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [page, query, loadParticipants]);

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

  const saveEdit = async (event: FormEvent) => {
    event.preventDefault();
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
          description: editForm.description,
          rules: editForm.rules,
          startAt: startMs,
          endAt: endMs,
          maxParticipants: max,
        },
      });
      toast.success('已保存修改');
      await loadDetail();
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
    const ended = detail.lottery.phase === 'ended';
    setConfirm({
      title: ended ? '开奖' : '提前开奖',
      message: ended
        ? '开奖后将公示中奖名单和验证证明，无法撤销。确定开奖吗？'
        : '抽奖尚未到结束时间。提前开奖会跳过剩余等待时间，且无法撤销。确定提前开奖吗？',
      confirmLabel: ended ? '开奖' : '提前开奖',
      danger: !ended,
      onConfirm: async () => {
        const result = await api<{ winners: unknown[] }>(`/api/admin/lotteries/${id}/draw`, {
          method: 'POST',
          json: { force: !ended },
        });
        toast.success(`开奖完成，共 ${result.winners.length} 位中奖者`);
        await loadDetail();
        await loadParticipants(page, query);
      },
    });
  };

  const addPrize = async (event: FormEvent) => {
    event.preventDefault();
    if (!prizeForm.name.trim()) {
      toast.error('请输入奖品名称');
      return;
    }
    const quantity = Number(prizeForm.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      toast.error('奖品数量至少为 1');
      return;
    }
    if (!prizeForm.file) {
      toast.error('请选择奖品文件');
      return;
    }
    const formData = new FormData();
    formData.append('name', prizeForm.name.trim());
    formData.append('description', prizeForm.description);
    formData.append('quantity', String(quantity));
    formData.append('sortOrder', String(Number(prizeForm.sortOrder) || 0));
    formData.append('file', prizeForm.file);

    setPrizeUploading(true);
    try {
      await api(`/api/admin/lotteries/${id}/prizes`, { method: 'POST', body: formData });
      toast.success('奖品已添加');
      setPrizeForm(EMPTY_PRIZE_FORM);
      setFileInputKey((value) => value + 1);
      await loadDetail(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '添加奖品失败');
    } finally {
      setPrizeUploading(false);
    }
  };

  const startEditPrize = (prize: Prize) => {
    setEditingPrizeId(prize.id);
    setEditPrizeForm({
      name: prize.name,
      description: prize.description,
      quantity: String(prize.quantity),
      sortOrder: String(prize.sortOrder),
      file: null,
    });
  };

  const savePrize = async (event: FormEvent, prizeId: number) => {
    event.preventDefault();
    if (!editPrizeForm.name.trim()) {
      toast.error('请输入奖品名称');
      return;
    }
    const quantity = Number(editPrizeForm.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      toast.error('奖品数量至少为 1');
      return;
    }
    const formData = new FormData();
    formData.append('name', editPrizeForm.name.trim());
    formData.append('description', editPrizeForm.description);
    formData.append('quantity', String(quantity));
    formData.append('sortOrder', String(Number(editPrizeForm.sortOrder) || 0));
    if (editPrizeForm.file) formData.append('file', editPrizeForm.file);

    setBusy(true);
    try {
      await api(`/api/admin/prizes/${prizeId}`, { method: 'PATCH', body: formData });
      toast.success('奖品已更新');
      setEditingPrizeId(null);
      await loadDetail(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新奖品失败');
    } finally {
      setBusy(false);
    }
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
    <div className="container page">
      <div className="page-head">
        <div>
          <Link to="/admin" className="back-link">
            ← 返回管理后台
          </Link>
          <div className="title-row">
            <h1>{lottery.title}</h1>
            <StatusStamp phase={lottery.phase} animate={isDrawn} />
          </div>
          <p className="lead">{lottery.description || '暂无描述'}</p>
        </div>
        <div className="page-head__actions">
          {isDraft ? (
            <button type="button" className="btn btn--primary" onClick={publishLottery} disabled={busy}>
              发布抽奖
            </button>
          ) : null}
          {isPublished ? (
            <button type="button" className="btn btn--primary" onClick={drawLottery} disabled={busy}>
              开奖
            </button>
          ) : null}
          {isDraft || isPublished ? (
            <button type="button" className="btn btn--ghost" onClick={cancelLottery} disabled={busy}>
              取消抽奖
            </button>
          ) : null}
          {isDraft || isCancelled ? (
            <button type="button" className="btn btn--danger" onClick={deleteLottery} disabled={busy}>
              删除抽奖
            </button>
          ) : null}
          {isPublished || isDrawn ? (
            <Link className="btn btn--ghost" to={`/lotteries/${lottery.id}`}>
              查看公开页
            </Link>
          ) : null}
        </div>
      </div>

      <div className="admin-main">
          {isDraft ? (
            <section className="panel">
              <div className="section-head">
                <h2>基础信息</h2>
                <span className="muted">草稿可编辑</span>
              </div>
              <form className="form" onSubmit={saveEdit}>
                <label className="field">
                  <span>抽奖标题</span>
                  <input
                    value={editForm.title}
                    onChange={(event) => setEditForm({ ...editForm, title: event.target.value })}
                    maxLength={120}
                    required
                  />
                </label>
                <label className="field">
                  <span>描述</span>
                  <textarea
                    rows={3}
                    value={editForm.description}
                    onChange={(event) => setEditForm({ ...editForm, description: event.target.value })}
                    maxLength={5000}
                  />
                </label>
                <label className="field">
                  <span>抽奖规则</span>
                  <textarea
                    rows={4}
                    value={editForm.rules}
                    onChange={(event) => setEditForm({ ...editForm, rules: event.target.value })}
                    maxLength={5000}
                  />
                </label>
                <div className="form-grid">
                  <label className="field">
                    <span>开始时间</span>
                    <input
                      type="datetime-local"
                      value={editForm.startAt}
                      onChange={(event) => setEditForm({ ...editForm, startAt: event.target.value })}
                      required
                    />
                  </label>
                  <label className="field">
                    <span>结束时间</span>
                    <input
                      type="datetime-local"
                      value={editForm.endAt}
                      onChange={(event) => setEditForm({ ...editForm, endAt: event.target.value })}
                      required
                    />
                  </label>
                </div>
                <label className="field">
                  <span>人数上限（可选）</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={editForm.maxParticipants}
                    onChange={(event) =>
                      setEditForm({ ...editForm, maxParticipants: event.target.value })
                    }
                    placeholder="留空表示不限制"
                  />
                </label>
                <div className="form-actions">
                  <button type="submit" className="btn btn--primary" disabled={busy}>
                    {busy ? '保存中…' : '保存修改'}
                  </button>
                </div>
              </form>
            </section>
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

          <section className="panel">
            <div className="section-head">
              <h2>奖品</h2>
              <span className="muted">
                {detail.prizes.length} 个奖品 · 共 {totalPrizes} 份
              </span>
            </div>

            {detail.prizes.length === 0 ? (
              <p className="muted">还没有奖品。{isDraft ? '在下方上传第一个奖品文件。' : ''}</p>
            ) : (
              <div className="admin-prize-list">
                {detail.prizes.map((prize) => (
                  <article key={prize.id} className="admin-prize">
                    {editingPrizeId === prize.id ? (
                      <form className="form" onSubmit={(event) => savePrize(event, prize.id)}>
                        <div className="form-grid">
                          <label className="field">
                            <span>奖品名称</span>
                            <input
                              value={editPrizeForm.name}
                              onChange={(event) =>
                                setEditPrizeForm({ ...editPrizeForm, name: event.target.value })
                              }
                              required
                            />
                          </label>
                          <label className="field">
                            <span>数量</span>
                            <input
                              type="number"
                              min={1}
                              value={editPrizeForm.quantity}
                              onChange={(event) =>
                                setEditPrizeForm({ ...editPrizeForm, quantity: event.target.value })
                              }
                              required
                            />
                          </label>
                        </div>
                        <label className="field">
                          <span>描述</span>
                          <textarea
                            rows={2}
                            value={editPrizeForm.description}
                            onChange={(event) =>
                              setEditPrizeForm({ ...editPrizeForm, description: event.target.value })
                            }
                          />
                        </label>
                        <div className="form-grid">
                          <label className="field">
                            <span>排序</span>
                            <input
                              type="number"
                              min={0}
                              value={editPrizeForm.sortOrder}
                              onChange={(event) =>
                                setEditPrizeForm({ ...editPrizeForm, sortOrder: event.target.value })
                              }
                            />
                          </label>
                          <label className="field">
                            <span>替换文件（可选）</span>
                            <input
                              type="file"
                              onChange={(event) =>
                                setEditPrizeForm({
                                  ...editPrizeForm,
                                  file: event.target.files?.[0] ?? null,
                                })
                              }
                            />
                          </label>
                        </div>
                        <p className="muted">
                          {editPrizeForm.file
                            ? `已选择：${editPrizeForm.file.name}`
                            : `当前文件：${prize.fileName}`}
                        </p>
                        <div className="form-actions">
                          <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
                            保存
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => setEditingPrizeId(null)}
                          >
                            取消
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div className="admin-prize__head">
                          <h3>
                            {prize.name} <span className="prize-card__qty">× {prize.quantity}</span>
                          </h3>
                          <span className="muted">排序 {prize.sortOrder}</span>
                        </div>
                        {prize.description ? <p>{prize.description}</p> : null}
                        <div className="prize-card__file">
                          <span aria-hidden="true">🎁</span>
                          <span className="prize-card__filename">{prize.fileName}</span>
                          <span className="muted">{formatBytes(prize.fileSize)}</span>
                        </div>
                        <div className="admin-prize__actions">
                          <a
                            className="btn btn--ghost btn--sm"
                            href={`/api/prizes/${prize.id}/file?inline=1`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            查看
                          </a>
                          <a
                            className="btn btn--ghost btn--sm"
                            href={`/api/prizes/${prize.id}/file?download=1`}
                          >
                            下载
                          </a>
                          {isDraft ? (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              onClick={() => startEditPrize(prize)}
                            >
                              编辑
                            </button>
                          ) : null}
                          {isDraft ? (
                            <button
                              type="button"
                              className="btn btn--danger btn--sm"
                              onClick={() => deletePrize(prize)}
                            >
                              删除
                            </button>
                          ) : null}
                        </div>
                      </>
                    )}
                  </article>
                ))}
              </div>
            )}

            {isDraft ? (
              <div className="subpanel">
                <h3>添加奖品</h3>
                <form className="form" onSubmit={addPrize}>
                  <div className="form-grid">
                    <label className="field">
                      <span>奖品名称</span>
                      <input
                        value={prizeForm.name}
                        onChange={(event) => setPrizeForm({ ...prizeForm, name: event.target.value })}
                        placeholder="例如：一等奖"
                        maxLength={120}
                        required
                      />
                    </label>
                    <label className="field">
                      <span>数量</span>
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={prizeForm.quantity}
                        onChange={(event) =>
                          setPrizeForm({ ...prizeForm, quantity: event.target.value })
                        }
                        required
                      />
                    </label>
                  </div>
                  <label className="field">
                    <span>奖品描述</span>
                    <textarea
                      rows={2}
                      value={prizeForm.description}
                      onChange={(event) =>
                        setPrizeForm({ ...prizeForm, description: event.target.value })
                      }
                      maxLength={2000}
                    />
                  </label>
                  <div className="form-grid">
                    <label className="field">
                      <span>排序（小的在前）</span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={prizeForm.sortOrder}
                        onChange={(event) =>
                          setPrizeForm({ ...prizeForm, sortOrder: event.target.value })
                        }
                      />
                    </label>
                    <label className="field">
                      <span>奖品文件</span>
                      <input
                        key={fileInputKey}
                        type="file"
                        onChange={(event) =>
                          setPrizeForm({ ...prizeForm, file: event.target.files?.[0] ?? null })
                        }
                        required
                      />
                    </label>
                  </div>
                  <div className="form-actions">
                    <button type="submit" className="btn btn--primary" disabled={prizeUploading}>
                      {prizeUploading ? '正在上传…' : '添加奖品'}
                    </button>
                  </div>
                </form>
              </div>
            ) : null}
          </section>

          {isDrawn ? (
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
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>奖品</th>
                        <th>序号</th>
                        <th>用户名</th>
                        <th>邮箱</th>
                        <th>显示名</th>
                        <th>开奖时间</th>
                        <th>奖品文件</th>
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
                            <a
                              className="text-link"
                              href={`/api/prizes/${winner.prizeId}/file?download=1`}
                            >
                              下载
                            </a>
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
              <div className="table-wrap">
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
                            <span className="muted">未中奖</span>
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
            proof={detail.proof}
            seedCommitment={lottery.seedCommitment}
            lotteryId={lottery.id}
            prizes={detail.prizes.map((prize) => ({ id: prize.id, quantity: prize.quantity }))}
            winnerEntries={detail.winners.map((winner) => ({
              prizeId: winner.prizeId,
              entryId: winner.entryId,
            }))}
          />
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
