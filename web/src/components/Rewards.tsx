import { FilePicker } from './FilePicker';
import { DraftChoices } from './Draft';
import { useState, useRef, useMemo, useImperativeHandle, type Ref, type FormEvent } from 'react';
import { api, formatBytes } from '../api';
import { kindNames, type Prize, type Kind } from '../types';
import { useToast } from '../toast';
import { parseCodes } from '../../../shared/codes.js';
export function Reward({ id, kind, userId, onClaim }: {
  id: number;
  kind: Kind;
  userId?: number;
  onClaim?: () => void;
}) {
  const [value, set] = useState('');
  const toast = useToast();
  const base = `/api/prizes/${id}`;
  async function open() {
    try {
      set(
        (await api<{ content: string }>(base + '/content' + (userId ? '?userId=' + userId : '')))
          .content,
      );
      onClaim?.();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  if (kind === 'file')
    return (
      <div className="form-actions">
        <a
          className="btn btn--primary btn--sm"
          target="_blank"
          rel="noreferrer"
          onClick={onClaim}
          href={base + '/file?inline=1'}
        >
          查看奖品
        </a>
        <a className="btn btn--ghost btn--sm" onClick={onClaim} href={base + '/file?download=1'}>
          下载
        </a>
      </div>
    );
  return value ? (
    <div className="reward">
      <pre>{value}</pre>
      <div className="form-actions">
        {kind === 'link' && (
          <a className="btn btn--primary btn--sm" target="_blank" rel="noreferrer" href={value}>
            打开链接
          </a>
        )}
        <button
          className="btn btn--ghost btn--sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              toast.success('已复制');
            } catch {
              toast.error('请手动选择并复制');
            }
          }}
        >
          复制
        </button>
        <button className="btn btn--ghost btn--sm" onClick={() => set('')}>
          收起
        </button>
      </div>
    </div>
  ) : (
    <button className="btn btn--primary btn--sm" onClick={open}>
      查看{kindNames[kind]}
    </button>
  );
}
export type PrizeEditorState = { busy: boolean; dirty: boolean };

export function PrizeEditor({
  ref,
  lotteryId,
  prize,
  done,
  cancel,
}: {
  ref?: Ref<PrizeEditorState>;
  lotteryId: number;
  prize?: Prize;
  done: () => Promise<void>;
  cancel?: () => void;
}) {
  const toast = useToast();
  const [kind, choose] = useState<Kind>(prize?.kind ?? 'file');
  const [codes, input] = useState('');
  const [csv, format] = useState(false);
  const [quantities, setQuantities] = useState<Partial<Record<Kind, string>>>({});
  const quantity = quantities[kind] ?? String(prize?.quantity ?? 1);
  const [dirty, setDirty] = useState(false);
  function count(value: string) {
    setDirty(true);
    setQuantities((prev) => ({ ...prev, [kind]: value }));
  }
  const [busy, setBusy] = useState(false);
  useImperativeHandle(ref, () => ({ busy, dirty }), [busy, dirty]);
  const coverInput = useRef<{ clear: () => void }>(null);
  const [cover, setCover] = useState(prize?.cover ?? '');
  const report = useMemo(() => parseCodes(codes, csv), [codes, csv]);
  function changeCodes(value: string, isCSV: boolean) {
    input(value);
    format(isCSV);
    if (!prize) count(String(parseCodes(value, isCSV).codes.length));
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const body = new FormData(form);
    if (!prize) body.set('kind', kind);
    body.set('cover', cover);
    if (!(body.get('file') as File)?.name) body.delete('file');
    if (prize && !body.get('content')) body.delete('content');
    if (kind === 'code' && codes) {
      body.set('codes', codes);
      body.set('csv', String(csv));
    }
    setBusy(true);
    try {
      await api(
        prize ? `/api/admin/prizes/${prize.id}` : `/api/admin/lotteries/${lotteryId}/prizes`,
        {
          method: prize ? 'PATCH' : 'POST',
          body,
        },
      );
      toast.success('奖品已保存');
      form.reset();
      input('');
      format(false);
      setQuantities({});
      setDirty(false);
      setCover('');
      await done();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="form" inert={busy} onChange={() => setDirty(true)} onSubmit={save}>
      <div className="form-grid">
        <label className="field">
          奖品名称
          <input required name="name" maxLength={120} defaultValue={prize?.name} />
        </label>
        <label className="field">
          等级
          <input
            name="level"
            maxLength={30}
            placeholder="例如 一等奖"
            defaultValue={prize?.level}
          />
        </label>
      </div>
      {prize ? (
        <p className="draft-note">发放方式已固定为{kindNames[kind]}</p>
      ) : (
        <DraftChoices<Kind>
          name="kind"
          label="发放方式"
          options={kindNames}
          value={kind}
          hints={{
            file: '下载同一份文件',
            text: '查看相同的私密内容',
            code: '每位中奖者获得一个码',
            link: '跳转至同一领取地址',
          }}
          onChange={choose}
        />
      )}
      <div className="form-grid">
        <div className="field">
          <label className="field">
            封面（可选）
            <FilePicker
              ref={coverInput}
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                if (f.size > 204800) {
                  e.target.value = '';
                  return toast.error('封面过大');
                }
                setBusy(true);
                const reader = new FileReader();
                reader.onloadend = () => setBusy(false);
                reader.onerror = () => toast.error('无法读取封面');
                reader.onload = () => setCover(String(reader.result));
                reader.readAsDataURL(f);
              }}
            />
          </label>
          <small>PNG、JPEG 或 WebP，最大 200 KB</small>
          {cover && (
            <button
              className="btn btn--ghost btn--sm"
              type="button"
              onClick={() => {
                setDirty(true);
                coverInput.current?.clear();
                setCover('');
              }}
            >
              移除封面
            </button>
          )}
        </div>
        <label className="field">
          公开说明（请勿填写私密内容）
          <textarea name="description" maxLength={2000} defaultValue={prize?.description} />
        </label>
      </div>
      <div className="form">
        <div hidden={kind !== 'file'}>
          <label className="field">
            {prize ? '替换 ' + prize.fileName : '拖入或选择文件'}
            <FilePicker name="file" disabled={kind !== 'file'} required={!prize} />
          </label>
        </div>
        {kind === 'code' && (
          <>
            <label className="field">
              批量导入 TXT 或单列 CSV {prize ? '（追加库存）' : ''}
              <FilePicker
                accept=".txt,.csv"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    if (f.size > 900000) {
                      e.target.value = '';
                      return toast.error('请分批导入');
                    }
                    setBusy(true);
                    try {
                      changeCodes(await f.text(), f.name.toLowerCase().endsWith('.csv'));
                    } catch {
                      toast.error('无法读取兑换码文件');
                    } finally {
                      setBusy(false);
                    }
                  }
                }}
              />
            </label>
            <label className="field">
              {csv ? 'CSV' : '每行一个兑换码'}
              <textarea
                rows={5}
                value={codes}
                required={!prize}
                onChange={(e) => changeCodes(e.target.value, csv)}
              />
            </label>
            <p>
              本批有效 {report.codes.length} · 重复 {report.duplicates} · 无效{' '}
              {report.invalid.length}{' '}
              {report.invalid.length > 0
                ? '（行 ' + report.invalid.slice(0, 10).join(',') + '）'
                : ''}{' '}
              {prize ? '现有 ' + prize.codes + ' 条，保存时与库存去重' : ''}
            </p>
          </>
        )}
        {(['text', 'link'] as const).map((type) => (
          <div key={type} hidden={kind !== type}>
            <label className="field">
              私密{kindNames[type]}
              {prize ? '（留空保留）' : ''}
              <textarea name="content" disabled={kind !== type} required={!prize} rows={4} />
            </label>
          </div>
        ))}
      </div>
      <div className="form-grid">
        <div className="field">
          中奖份数
          <div className="draft-quantity">
            <button
              className="btn btn--ghost"
              type="button"
              aria-label="减少中奖份数"
              disabled={Number(quantity) <= 1}
              onClick={() => count(String(Number(quantity) - 1))}
            >
              −
            </button>
            <input
              aria-label="中奖份数"
              required
              type="number"
              name="quantity"
              min={1}
              max={10000}
              value={quantity}
              onChange={(e) => count(e.target.value)}
            />
            <button
              className="btn btn--ghost"
              type="button"
              aria-label="增加中奖份数"
              disabled={Number(quantity) >= 10000}
              onClick={() => count(String(Number(quantity) + 1))}
            >
              +
            </button>
          </div>
        </div>
        <label className="field">
          排序
          <input type="number" name="sortOrder" defaultValue={prize?.sortOrder ?? 0} min={0} />
        </label>
      </div>
      <div className="form-actions">
        <button
          className="btn btn--primary"
          disabled={busy || (kind === 'code' && report.invalid.length > 0)}
        >
          {prize ? '保存' : '添加奖品'}
        </button>
        {cancel && (
          <button type="button" className="btn btn--ghost" onClick={cancel}>
            取消
          </button>
        )}
      </div>
    </form>
  );
}
export function PrizeSummary({ p }: { p: Prize }) {
  return (
    <div className="prize-summary">
      {p.cover && <img src={p.cover} alt="" />}
      <div>
        <strong>
          {p.level} {p.name} × {p.quantity}
        </strong>
        <p>
          {kindNames[p.kind]}{' '}
          {p.kind === 'code'
            ? '库存 ' + p.codes
            : p.kind === 'file'
              ? p.fileName + ' · ' + formatBytes(p.fileSize)
              : ''}{' '}
          · 排序 {p.sortOrder}
        </p>
        <p className="prose">{p.description}</p>
      </div>
    </div>
  );
}
