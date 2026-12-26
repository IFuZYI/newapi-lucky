import { FilePicker } from '../components/FilePicker';
import { ThemeGallery, type ThemeList } from '../components/ThemeGallery';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useToast } from '../toast';
import { type Kind, kindNames } from '../types';
type Settings = Record<string, string>;
const fields: Settings = {
  paper: '背景',
  surface: '卡片',
  ink: '正文',
  muted: '辅助文字',
  accent: '强调色',
  line: '边线',
};
function SettingChoices({
  name,
  label,
  value,
  options,
}: {
  name: string;
  label: string;
  value: string;
  options: Record<string, string>;
}) {
  return (
    <fieldset className="draft-options">
      <legend>{label}</legend>
      <div className="segments">
        {Object.entries(options).map(([key, title]) => (
          <label key={key}>
            <input type="radio" name={name} value={key} defaultChecked={key === value} />
            <span>{title}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Themes() {
  const [data, set] = useState<ThemeList>();
  const toast = useToast();
  const [busy, wait] = useState(false);
  const load = () =>
    api<ThemeList>('/api/admin/themes')
      .then(set)
      .catch((e) => toast.error(e.message));
  useEffect(() => {
    void load();
  }, []);
  async function change(path: string, json?: unknown, body?: FormData) {
    wait(true);
    try {
      await api('/api/admin/themes/' + path, {
        method: path.includes('/') || body ? 'POST' : 'DELETE',
        json,
        body,
      });
      toast.success('外观管理已更新');
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="container page">
      <Link to="/admin">← 管理后台</Link>
      <h1>外观管理</h1>
      {data && (
        <p>
          共 {data.items.length} 个主题 · 当前使用{' '}
          <strong>{data.items.find((t) => t.id === data.active)?.name}</strong>
        </p>
      )}
      <p>
        主题只影响前台。上传新版本将替换当前版本，旧版本可随时恢复。{' '}
        <a className="text-link" href="/themes/lagoon.zip" download>
          下载可安装示例 · 海风票根
        </a>
      </p>
      <form
        className="form-actions theme-install"
        onSubmit={(e) => {
          e.preventDefault();
          void change('install', undefined, new FormData(e.currentTarget));
        }}
      >
        <FilePicker name="file" aria-label="选择主题包" required accept=".zip" />
        <button disabled={busy} className="btn btn--primary">
          安装主题包
        </button>
        <button
          type="button"
          disabled={busy}
          className="btn btn--ghost"
          onClick={() => change('classic/activate')}
        >
          恢复经典主题
        </button>
      </form>
      {data && (
        <ThemeGallery items={data.items}>
          {(t) => (
            <section
              className="panel theme-item"
              key={t.id + t.version + JSON.stringify(t.settings)}
            >
              <a
                href={'/?preview=' + t.id}
                target="_blank"
                rel="noreferrer"
                aria-label={'预览' + t.name}
              >
                {t.preview && <img src={t.preview} loading="lazy" alt="" />}
              </a>
              <h2>
                {t.name} {t.id === data.active && <small>使用中</small>}
              </h2>
              <p>
                {t.author} · v{t.version}
              </p>
              <div className="form-actions">
                <a
                  className="text-link"
                  href={'/?preview=' + t.id}
                  target="_blank"
                  rel="noreferrer"
                >
                  预览
                </a>
                {t.id !== data.active && (
                  <button
                    className="btn btn--primary btn--sm"
                    disabled={busy}
                    onClick={() => change(t.id + '/activate')}
                  >
                    启用
                  </button>
                )}
                {t.builtin ? (
                  <a download className="text-link" href={'/themes/' + t.id + '.zip'}>
                    下载主题包
                  </a>
                ) : (
                  <button
                    disabled={busy}
                    className="btn btn--danger btn--sm"
                    onClick={() => {
                      if (confirm('卸载主题及所有版本？')) void change(t.id);
                    }}
                  >
                    卸载
                  </button>
                )}
              </div>
              {t.versions
                .filter((v) => v !== t.version)
                .map((v) => (
                  <button
                    className="btn btn--ghost btn--sm"
                    key={v}
                    onClick={() => change(t.id + '/version', { version: v })}
                  >
                    切换到 {v}
                  </button>
                ))}
              <details>
                <summary>个性化设置</summary>
                <form
                  className="form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void change(
                      t.id + '/settings',
                      Object.fromEntries(new FormData(e.currentTarget)),
                    );
                  }}
                >
                  <div className="colors">
                    {Object.entries(fields).map(([k, v]) => (
                      <label key={k}>
                        {v}
                        <input type="color" name={k} defaultValue={t.settings[k]} />
                      </label>
                    ))}
                  </div>
                  <SettingChoices
                    name="font"
                    label="标题字体"
                    value={t.settings.font}
                    options={{ sans: '黑体', serif: '宋体' }}
                  />
                  <SettingChoices
                    name="animation"
                    label="入场动画"
                    value={t.settings.animation}
                    options={{ rise: '上移', float: '漂浮', pop: '弹出', none: '关闭' }}
                  />
                  <button className="btn btn--primary" disabled={busy}>
                    保存设置
                  </button>
                  <button
                    className="btn btn--ghost"
                    type="button"
                    onClick={() => change(t.id + '/settings', { reset: true })}
                  >
                    重置配色和动画
                  </button>
                </form>
              </details>
            </section>
          )}
        </ThemeGallery>
      )}
    </div>
  );
}
type Item = {
  id: number;
  name: string;
  kind: Kind;
  title: string;
  lotteryId: number;
  total: number;
  assigned: number;
  claimed: number;
  quantity: number;
};
type RecordRow = { username: string; drawnAt: number; claimedAt: number | null };
export function Inventory() {
  const [items, set] = useState<Item[]>([]),
    [records, list] = useState<RecordRow[]>([]),
    [name, title] = useState('');
  const toast = useToast();
  useEffect(() => {
    api<{ items: Item[] }>('/api/admin/inventory')
      .then((r) => set(r.items))
      .catch((e) => toast.error(e.message));
  }, []);
  return (
    <div className="container page">
      <Link to="/admin">← 管理后台</Link>
      <h1>奖品库存</h1>
      <section className="panel table-wrap">
        <table>
          <thead>
            <tr>
              {['活动', '奖品', '类型', '总库存', '中奖名额', '已分配', '未分配', '领取记录'].map(
                (k) => (
                  <th key={k}>{k}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {items.map((p) => (
              <tr key={p.id}>
                <td>
                  <Link
                    className="text-link"
                    to={'/admin/lotteries/' + p.lotteryId + '?step=prizes'}
                  >
                    {p.title}
                  </Link>
                </td>
                <td>{p.name}</td>
                <td>{kindNames[p.kind]}</td>
                <td>{p.total}</td>
                <td>{p.quantity}</td>
                <td>{p.assigned}</td>
                <td>{p.total - p.assigned}</td>
                <td>
                  <button
                    className="btn btn--ghost btn--sm"
                    onClick={() =>
                      api<{ records: RecordRow[] }>(`/api/admin/prizes/${p.id}/stock`)
                        .then((r) => {
                          title(p.title + ' · ' + p.name);
                          list(r.records);
                        })
                        .catch((e) => toast.error(e.message))
                    }
                  >
                    {p.claimed} 已领取
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!items.length && <p>还没有奖品</p>}
      </section>
      {name && (
        <section className="panel">
          <h2>{name}</h2>
          {records.map((r) => (
            <p key={r.username + r.drawnAt}>
              {r.username} · 分配于 {new Date(r.drawnAt).toLocaleString()} ·{' '}
              {r.claimedAt ? '领取于 ' + new Date(r.claimedAt).toLocaleString() : '未领取'}
            </p>
          ))}
          {!records.length && '尚未分配'}
        </section>
      )}
    </div>
  );
}
