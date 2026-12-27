import { useEffect, useId, useRef, useState } from 'react';
import { toDateTimeLocal } from '../api';
import { ChoiceIcon } from './ChoiceIcon';
import { CatMark } from './CatMark';

const steps = ['基础信息', '奖品设置', '开奖方式', '奖池设置', '互动玩法', '活动主题', '预览发布'];

export function DraftSteps({
  step,
  instant,
  hasPrizes,
  go,
}: {
  step: number;
  instant?: boolean;
  hasPrizes?: boolean;
  go?: (index: number) => void;
}) {
  const nav = useRef<HTMLElement>(null);
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const visible = steps
    .map((name, id) => ({ name, id, disabled: !go || (id > 1 && !hasPrizes) }))
    .filter(({ id }) => id !== 3 || instant);
  const position = visible.findIndex(({ id }) => id === step) + 1;
  function collapse() {
    setExpanded(false);
    toggle.current?.focus({ preventScroll: true });
  }
  const editable = !!go;
  useEffect(() => {
    const rail = nav.current;
    const heading = rail?.nextElementSibling?.querySelector('h2');
    if (rail && heading && editable) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      if (rail.getBoundingClientRect().top < parseFloat(getComputedStyle(rail).scrollMarginTop)) {
        rail.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    }
  }, [step, editable]);
  return (
    <nav
      ref={nav}
      className="draft-steps"
      aria-label="创建抽奖步骤"
      onKeyDown={(event) => {
        if (expanded && event.key === 'Escape') collapse();
      }}
    >
      <button
        type="button"
        className="step-toggle"
        ref={toggle}
        aria-controls={listId}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span>
          {position} / {visible.length}
        </span>
        {steps[step]}
        <small>{expanded ? '收起' : '全部步骤'}</small>
      </button>
      <div className="draft-stub">
        <CatMark size={44} />
        创建步骤
      </div>
      <ol id={listId}>
        {visible.map(({ id, name, disabled }, i) => (
          <li key={id}>
            <button
              type="button"
              aria-current={step === id ? 'step' : undefined}
              disabled={disabled}
              onClick={() => {
                if (expanded) collapse();
                go?.(id);
              }}
            >
              <span>{i + 1}</span>
              {name}
              {disabled && id !== step && <small>待解锁</small>}
            </button>
          </li>
        ))}
      </ol>
      {expanded && (!go || !hasPrizes) && (
        <p className="step-help">
          {go ? '添加奖品后即可切换到后续步骤。' : '保存草稿后即可添加奖品。'}
        </p>
      )}
    </nav>
  );
}

export interface EditForm {
  title: string;
  summary: string;
  description: string;
  rules: string;
  startAt: string;
  endAt: string;
  maxParticipants: string;
}

export function DraftFields({
  value,
  change,
}: {
  value: EditForm;
  change: (form: EditForm) => void;
}) {
  const field = (key: keyof EditForm) => ({
    value: value[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      change({ ...value, [key]: e.target.value }),
  });
  function endAfter(days: number) {
    const end = new Date(value.startAt);
    end.setDate(end.getDate() + days);
    return toDateTimeLocal(end);
  }
  return (
    <>
      <label className="field">
        <span>抽奖标题</span>
        <input {...field('title')} placeholder="例如：年末猫猫福利抽奖" maxLength={120} required />
      </label>
      <label className="field">
        <span>简要描述（首页）</span>
        <textarea {...field('summary')} rows={2} maxLength={200} placeholder="简要介绍活动亮点，最多 200 字" />
      </label>
      <div className="form-grid">
        <label className="field">
          <span>详细描述（活动详情页）</span>
          <textarea
            {...field('description')}
            rows={3}
            maxLength={5000}
            placeholder="介绍活动和奖品亮点"
          />
        </label>
        <label className="field">
          <span>抽奖规则</span>
          <textarea
            {...field('rules')}
            rows={3}
            maxLength={5000}
            placeholder="说明参与条件和领奖方式"
          />
        </label>
      </div>
      <div className="draft-period" role="group" aria-label="活动时长">
        <strong>活动时长</strong>
        <div className="segments">
          {[1, 3, 7, 14].map((days) => (
            <button
              type="button"
              key={days}
              disabled={!value.startAt}
              aria-pressed={!!value.startAt && value.endAt === endAfter(days)}
              onClick={() => change({ ...value, endAt: endAfter(days) })}
            >
              {days} 天
            </button>
          ))}
        </div>
      </div>
      <div className="form-grid">
        <label className="field">
          <span>开始时间</span>
          <input type="datetime-local" {...field('startAt')} required />
        </label>
        <label className="field">
          <span>结束时间</span>
          <input type="datetime-local" min={value.startAt} {...field('endAt')} required />
        </label>
      </div>
      <label className="field">
        <span>人数上限（可选）</span>
        <input
          type="number"
          min={1}
          max={1000000}
          {...field('maxParticipants')}
          placeholder="留空表示不限制"
        />
      </label>
    </>
  );
}

export function DraftChoices<T extends string>({
  label,
  options,
  hints,
  value,
  onChange,
  name,
}: {
  label: string;
  name?: string;
  options: Record<T, string>;
  hints?: Record<T, string>;
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <fieldset className="draft-options">
      <legend>{label}</legend>
      <div className={'draft-options-grid' + (name === 'game' ? ' games' : '')}>
        {(Object.keys(options) as T[]).map((key) => (
          <label key={key}>
            <ChoiceIcon id={key} />
            <input
              className="choice-mark"
              type="radio"
              name={name ?? label}
              value={key}
              checked={key === value}
              onChange={() => onChange(key)}
            />
            <span>
              {options[key]}
              {hints && <small>{hints[key]}</small>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
