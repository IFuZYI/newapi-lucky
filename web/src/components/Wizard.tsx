import { DraftChoices } from './Draft';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { api, formatDate } from '../api';
import { useToast } from '../toast';
import { games, modes, type AdminLotteryDetail } from '../types';
import { PrizeSummary } from './Rewards';
import { Reveal } from './Reveal';
import { ThemePicker, type ThemeList } from './ThemeGallery';
export type WizardNavigation = { visit: (target: number) => void };

export function Wizard({
  ref,
  mode,
  select,
  detail,
  step,
  go,
  refresh,
  publish,
}: {
  ref: Ref<WizardNavigation>;
  mode: keyof typeof modes;
  select: (mode: keyof typeof modes) => void;
  detail: AdminLotteryDetail;
  step: number;
  go: (step: number, data?: AdminLotteryDetail) => void;
  refresh: () => Promise<AdminLotteryDetail>;
  publish: () => void;
}) {
  const { lottery: l, prizes } = detail;
  const form = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const [pool, choose] = useState(l.pool),
    [game, play] = useState(l.game),
    [theme, setTheme] = useState(l.theme ?? '');
  const [themes, list] = useState<ThemeList>();
  const [failed, setFailed] = useState(false);
  const selected = themes?.items.find((t) => t.id === (theme || themes.active));
  const palette = selected?.settings;
  const [busy, setBusy] = useState(false);
  const [limit, cap] = useState(String(l.maxParticipants ?? ''));
  const [odds, setOdds] = useState(prizes.map((p) => String(p.probability / 10000)));
  useEffect(() => {
    if (step < 5) return;
    api<ThemeList>('/api/admin/themes')
      .then(list)
      .catch((e) => {
        setFailed(true);
        toast.error(e.message);
      });
  }, [step]);
  const sum = prizes.reduce((n, p) => n + p.quantity, 0);
  const rates = odds.map((o) => Math.round(Number(o) * 10000));
  const total = rates.reduce((n, p) => n + p, 0);
  const instant = mode === 'instant',
    fixed = instant && pool === 'fixed',
    needs = fixed || mode === 'full';
  const invalidPool = step === 3 && (fixed ? Number(limit) < sum : total > 1000000);
  const changed =
    mode !== l.mode ||
    pool !== l.pool ||
    game !== l.game ||
    theme !== (l.theme ?? '') ||
    limit !== String(l.maxParticipants ?? '') ||
    rates.some((rate, i) => rate !== prizes[i].probability);

  // Step links and the preview shortcut otherwise unmount the form without saving.
  useImperativeHandle(ref, () => ({
    visit(target) {
      if (busy || step === target) return;
      if (!changed) return go(target);
      if (invalidPool || !form.current?.checkValidity()) {
        if (target < step && window.confirm('当前设置无法保存，放弃修改并返回？')) {
          select(l.mode);
          go(target);
        } else if (form.current?.reportValidity()) {
          toast.error('请先修正奖池设置');
        }
        return;
      }
      void save(target);
    },
  }));
  async function save(target = step + 1) {
    if (busy || invalidPool || (step === 5 && !selected)) return;
    setBusy(true);
    try {
      if (step === 3 && !fixed) {
        if (total > 1000000 || rates.some((n) => !n)) throw Error('请检查各奖品中奖概率');
        await api(`/api/admin/lotteries/${l.id}/probabilities`, {
          method: 'POST',
          json: { items: prizes.map((p, i) => ({ id: p.id, probability: rates[i] })) },
        });
      } else
        await api(`/api/admin/lotteries/${l.id}`, {
          method: 'PATCH',
          json: {
            mode,
            pool,
            game,
            theme: theme || null,
            maxParticipants: limit ? Number(limit) : null,
          },
        });
      const updated = await refresh();
      go(target === 3 && !instant ? 4 : target, updated);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <form
        ref={form}
        inert={busy}
        className={step === 5 ? 'form theme-step' : 'form'}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {step === 2 && (
          <>
            <h2>开奖方式</h2>
            <DraftChoices<keyof typeof modes>
              label="选择开奖方式"
              options={modes}
              value={mode}
              onChange={select}
              hints={{
                manual: '由管理员决定开奖时间',
                timed: '活动截止时自动开奖',
                full: '满员即开，未满则截止时开奖',
                instant: '每人一次，参与后立即查看结果',
              }}
            />
            {instant && (
              <DraftChoices<typeof pool>
                label="奖池规则"
                value={pool}
                onChange={choose}
                options={{ fixed: '固定奖池', probability: '自定义概率' }}
                hints={{
                  fixed: '按奖品份数和总名额分配',
                  probability: '单独设定每种奖品的中奖概率',
                }}
              />
            )}
            <label className="field">
              总参与名额 {needs ? '（必填）' : '（可选）'}
              <input
                type="number"
                required={needs}
                min={fixed ? sum : 1}
                max={1000000}
                placeholder={
                  fixed ? '至少 ' + sum + ' 人' : needs ? '请输入满员人数' : '留空表示不限制'
                }
                value={limit}
                onChange={(e) => cap(e.target.value)}
              />
            </label>
            {fixed && (
              <p className="draft-note">
                共 {sum} 份奖品，参与名额至少为 {sum} 人。
              </p>
            )}
          </>
        )}
        {step === 3 && (
          <>
            <h2>{fixed ? '固定奖池' : '设置中奖概率'}</h2>
            {prizes.map((p, i) => (
              <label className="field" key={p.id}>
                {p.name} × {p.quantity}{' '}
                {fixed ? (
                  !Number(limit) ? (
                    ''
                  ) : (
                    ` · 初始 ${((100 * p.quantity) / Number(limit)).toFixed(4)}%`
                  )
                ) : (
                  <span className="draft-rate">
                    <input
                      aria-label={p.name + '中奖概率 %'}
                      type="number"
                      required
                      min="0.0001"
                      max="100"
                      step="0.0001"
                      value={odds[i]}
                      onChange={(e) => setOdds(odds.map((o, j) => (j === i ? e.target.value : o)))}
                    />
                    %
                  </span>
                )}
              </label>
            ))}
            <p role="status" className={invalidPool ? 'form-error' : 'draft-balance'}>
              {invalidPool
                ? fixed
                  ? '名额少于奖品份数，请返回开奖方式调整。'
                  : '中奖概率合计超过 100%，请调低概率。'
                : '谢谢参与　' +
                  (fixed ? Number(limit) - sum + ' 份' : (1000000 - total) / 10000 + '%')}
            </p>
            {!fixed && <p>以百分比输入，最多四位小数。库存耗尽的奖项转为未中奖。</p>}
          </>
        )}
        {step === 4 && (
          <>
            <h2>互动玩法</h2>
            <DraftChoices<keyof typeof games>
              name="game"
              label="选择互动玩法"
              options={games}
              value={game}
              onChange={play}
              hints={{
                classic: '直接展示开奖结果',
                wheel: '转动指针抽取奖品',
                grid: '依次点亮奖品格',
                scratch: '刮开涂层查看结果',
                cards: '选择一张卡牌翻开',
                box: '开启宝箱揭晓奖品',
              }}
            />
          </>
        )}
        {step === 5 && (
          <>
            <h2>活动主题</h2>
            {themes && <ThemePicker data={themes} value={theme} choose={setTheme} />}
            {themes && !selected && <p role="alert">原主题不可用，请重新选择或跟随全站。</p>}
          </>
        )}
        {step >= 5 &&
          (selected && palette ? (
            <div
              className="draft-sample"
              aria-live="polite"
              style={{ background: palette.paper, color: palette.ink }}
            >
              {selected.holiday && <img alt="" src={selected.preview} />}
              <div style={{ background: palette.surface, borderLeftColor: palette.accent }}>
                <strong
                  style={{
                    fontFamily: palette.font === 'serif' ? 'var(--display)' : 'var(--body)',
                  }}
                >
                  {l.title}
                </strong>
                <span style={{ color: palette.muted }}>
                  {sum} 份奖品 · {modes[mode]} · {games[game]}
                </span>
              </div>
              <a target="_blank" rel="noreferrer" href={'/?preview=' + selected.id}>
                预览首页 · {selected.name} ↗
              </a>
            </div>
          ) : themes ? (
            step === 6 && <p role="alert">请返回活动主题重新选择。</p>
          ) : (
            <p role="status">{failed ? '主题加载失败，请刷新重试。' : '正在加载主题…'}</p>
          ))}
        {step === 6 && (
          <>
            <h2>{l.title}</h2>
            {l.summary && <p className="prose">首页简述：{l.summary}</p>}
            {l.description && <p className="prose">{l.description}</p>}
            <dl className="draft-review">
              <dt>活动时间</dt>
              <dd>
                {formatDate(l.startAt)} 至 {formatDate(l.endAt)}
              </dd>
              <dt>参与人数</dt>
              <dd>{limit ? '最多 ' + limit + ' 人' : '不限'}</dd>
              <dt>开奖方式</dt>
              <dd>
                {modes[mode]}
                {instant && (fixed ? '（固定奖池）' : '（自定义概率）')}
              </dd>
              <dt>互动玩法</dt>
              <dd>{games[game]}</dd>
              <dt>活动主题</dt>
              <dd>{theme ? (selected?.name ?? theme) : '跟随全站'}</dd>
              {l.rules && (
                <>
                  <dt>抽奖规则</dt>
                  <dd className="prose">{l.rules}</dd>
                </>
              )}
            </dl>
            <strong>奖品清单（共 {sum} 份）</strong>
            {prizes.map((p) => (
              <div key={p.id}>
                <PrizeSummary p={p} />
                {instant && !fixed && <>概率 {p.probability / 10000}%</>}
              </div>
            ))}
            <button
              className="btn btn--primary"
              type="button"
              disabled={!!theme && !selected}
              onClick={publish}
            >
              确认发布
            </button>
          </>
        )}
        {step < 6 && (
          <button
            className="btn btn--primary"
            disabled={busy || invalidPool || (step === 5 && !selected)}
          >
            {busy ? '保存中…' : '保存并继续'}
          </button>
        )}
      </form>
      {(step === 4 || step === 6) && (
        <>
          <p className="draft-demo">玩法演示，不消耗奖品库存</p>
          <Reveal
            key={game}
            game={game}
            prizes={prizes}
            winner={prizes[0]?.id}
            complete={() => {}}
          />
        </>
      )}
    </section>
  );
}
