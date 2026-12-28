import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AdminLotteryDetail, Prize } from '../types';
import { useToast } from '../toast';
import { api } from '../api';
import { Modal } from './Modal';

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  refresh?: 'detail' | 'prizes';
  onConfirm: () => Promise<void>;
}

export function useAdminActions(
  id: string,
  detail: AdminLotteryDetail | null,
  loadDetail: (syncForm?: boolean) => Promise<AdminLotteryDetail>,
) {
  const toast = useToast();
  const navigate = useNavigate();
  const pending = useRef(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const runConfirm = async () => {
    if (!confirm || pending.current) return;
    pending.current = true;
    setConfirmBusy(true);
    try {
      await confirm.onConfirm();
      if (confirm.refresh) {
        const refresh = async () => {
          await loadDetail(confirm.refresh === 'detail');
        };
        try {
          await refresh();
        } catch {
          // The write succeeded. A retry may only read the updated state.
          setConfirm({
            title: '操作已完成',
            message: '活动详情刷新失败，请重新加载最新结果。',
            confirmLabel: '重试刷新',
            onConfirm: refresh,
          });
          return;
        }
      }
      setConfirm(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败');
    } finally {
      pending.current = false;
      setConfirmBusy(false);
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
      refresh: 'detail',
      message: '发布后基础信息与奖品将锁定，不能再修改。确定现在发布吗？',
      confirmLabel: '发布',
      onConfirm: async () => {
        await api(`/api/admin/lotteries/${id}/publish`, { method: 'POST' });
        toast.success('抽奖已发布');
      },
    });
  };

  const cancelLottery = () => {
    setConfirm({
      title: '取消抽奖',
      refresh: 'detail',
      message: '取消后该抽奖不再公开，也不能开奖。确定取消吗？',
      confirmLabel: '取消抽奖',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/lotteries/${id}/cancel`, { method: 'POST' });
        toast.success('抽奖已取消');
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
      refresh: 'detail',
      onConfirm: async () => {
        const result = await api<{ winners: unknown[] }>(
          `/api/admin/lotteries/${id}/${detail.lottery.mode === 'instant' ? 'finish' : 'draw'}`,
          {
            method: 'POST',
            json: { force: !ended },
          },
        );
        toast.success(`开奖完成，共 ${result.winners.length} 位中奖者`);
      },
    });
  };

  const deletePrize = (prize: Prize) => {
    setConfirm({
      title: '删除奖品',
      refresh: 'prizes',
      message: `确定删除「${prize.name}」吗？对应文件也会被移除。`,
      confirmLabel: '删除',
      danger: true,
      onConfirm: async () => {
        await api(`/api/admin/prizes/${prize.id}`, { method: 'DELETE' });
        toast.success('奖品已删除');
      },
    });
  };

  const dialog = (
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
  );
  return { publishLottery, cancelLottery, deleteLottery, drawLottery, deletePrize, dialog };
}
