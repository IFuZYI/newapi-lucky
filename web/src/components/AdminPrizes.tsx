import { useRef, useState, useImperativeHandle, type Ref } from 'react';
import type { AdminLotteryDetail, Prize } from '../types';
import { useToast } from '../toast';
import { PrizeEditor, PrizeSummary, Reward, type PrizeEditorState } from './Rewards';

export type PrizeNavigation = { canLeave: () => boolean };

export function AdminPrizes({
  ref,
  detail,
  refresh,
  deletePrize,
  visit,
}: {
  ref: Ref<PrizeNavigation>;
  detail: AdminLotteryDetail;
  refresh: () => Promise<AdminLotteryDetail>;
  deletePrize: (prize: Prize) => void;
  visit: (step: number) => void;
}) {
  const toast = useToast();
  const { lottery } = detail;
  const isDraft = lottery.status === 'draft';
  const totalPrizes = detail.prizes.reduce((sum, prize) => sum + prize.quantity, 0);
  const [editing, edit] = useState<number | null>(null);
  const editingPrize = useRef<PrizeEditorState>(null);
  const newPrize = useRef<PrizeEditorState>(null);
  function canLeavePrizes(...editors: (PrizeEditorState | null)[]) {
    if (editors.some((editor) => editor?.busy)) {
      toast.error('正在处理奖品，请稍候');
      return false;
    }
    return (
      !editors.some((editor) => editor?.dirty) ||
      window.confirm('奖品尚未保存。确定放弃修改吗？取消后可继续编辑并保存。')
    );
  }

  useImperativeHandle(ref, () => ({
    canLeave: () => canLeavePrizes(editingPrize.current, newPrize.current),
  }));
  return (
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
                    await refresh();
                  }}
                />
              ) : (
                <>
                  <PrizeSummary p={prize} />
                  <div className="form-actions">
                    {prize.kind !== 'code' && <Reward id={prize.id} kind={prize.kind} />}
                    {isDraft && (
                      <>
                        <button
                          className="btn btn--ghost"
                          onClick={() => canLeavePrizes(editingPrize.current) && edit(prize.id)}
                        >
                          编辑
                        </button>
                        <button className="btn btn--danger" onClick={() => deletePrize(prize)}>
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
                await refresh();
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
  );
}
