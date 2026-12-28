import { DraftFields, DraftSteps, type EditForm } from '../components/Draft';
import { Wizard, type WizardNavigation } from '../components/Wizard';
import { modes, games } from '../types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, formatDate, toDateTimeLocal } from '../api';
import { useToast } from '../toast';
import type { AdminLotteryDetail } from '../types';
import { StatusStamp } from '../components/StatusStamp';
import { ErrorBlock, LoadingBlock } from '../components/States';

import { AdminResults } from '../components/AdminResults';
import { AdminPrizes, type PrizeNavigation } from '../components/AdminPrizes';
import { useAdminActions } from '../components/AdminActions';

export function AdminLotteryPage() {
  const { id } = useParams();
  return id ? <LotteryEditor key={id} id={id} /> : <ErrorBlock message="抽奖不存在" />;
}

function LotteryEditor({ id }: { id: string }) {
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

  const prizes = useRef<PrizeNavigation>(null);
  function go(target: number, data = detail) {
    if (target === 6 && data) {
      const { lottery, prizes } = data;
      const limit = lottery.maxParticipants ?? 0;
      const instant = lottery.mode === 'instant';
      if (
        (lottery.mode === 'full' && !limit) ||
        (instant && lottery.pool === 'fixed' && limit < prizes.reduce((n, p) => n + p.quantity, 0))
      ) {
        toast.error('请先设置足够的参与名额');
        return setStep(2);
      }
      if (
        instant &&
        lottery.pool === 'probability' &&
        (prizes.some((p) => p.probability <= 0) ||
          prizes.reduce((n, p) => n + p.probability, 0) > 1000000)
      ) {
        toast.error('请先填写每个奖品的中奖概率，合计不能超过 100%');
        return setStep(3);
      }
    }
    setStep(target);
  }
  function visit(target: number) {
    if (target === step || busy) return;
    if (wizard.current) return wizard.current.visit(target);
    if (step === 1 && prizes.current && !prizes.current.canLeave()) return;
    if (step === 0 && original.current !== editForm) {
      if (basics.current?.reportValidity()) void saveEdit(target);
      return;
    }
    go(target);
  }

  const latest = useRef(0);
  const [retry, setRetry] = useState(0);
  const loadDetail = useCallback(
    async (syncForm = true, signal?: AbortSignal) => {
      const request = ++latest.current;
      const data = await api<AdminLotteryDetail>(`/api/admin/lotteries/${id}`, { signal });
      if (signal?.aborted || request !== latest.current) return data;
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
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    loadDetail(true, controller.signal)
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : '加载抽奖失败');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [loadDetail, retry]);

  const { publishLottery, cancelLottery, deleteLottery, drawLottery, deletePrize, dialog } =
    useAdminActions(id, detail, loadDetail);
  const saveEdit = async (target: number) => {
    if (!detail || busy) return;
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
        <ErrorBlock message={error || '抽奖不存在'} onRetry={() => setRetry((n) => n + 1)} />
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
          {isPublished &&
          (lottery.mode === 'manual' || lottery.mode === 'instant' || lottery.phase === 'ended') ? (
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
          <AdminPrizes
            ref={prizes}
            detail={detail}
            refresh={() => loadDetail(false)}
            deletePrize={deletePrize}
            visit={visit}
          />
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
        {!isDraft && <AdminResults detail={detail} />}
      </div>
      {dialog}
    </div>
  );
}
