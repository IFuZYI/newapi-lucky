import { useState, type ReactNode } from 'react';

export type Theme = {
  id: string;
  name: string;
  author: string;
  version: string;
  versions: string[];
  preview?: string;
  settings: Record<string, string>;
  builtin?: boolean;
  holiday?: string;
};
export type ThemeList = { active: string; items: Theme[] };

export function ThemeGallery({
  items,
  children,
}: {
  items: Theme[];
  children: (theme: Theme) => ReactNode;
}) {
  const [query, search] = useState('');
  const [category, filter] = useState('全部');
  const groups = ['全部', '节日', '常规', '已安装'];
  const visible = items.filter((t) => {
    const group = !t.builtin ? '已安装' : t.holiday ? '节日' : '常规';
    return (
      (category === '全部' || category === group) &&
      (t.name + ' ' + t.id).toLowerCase().includes(query.trim().toLowerCase())
    );
  });
  return (
    <div className="theme-gallery">
      <div className="theme-tools">
        <div className="segments" role="group" aria-label="主题分类">
          {groups.map((group) => (
            <button
              type="button"
              key={group}
              aria-pressed={category === group}
              onClick={() => filter(group)}
            >
              {group}
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="搜索主题"
          placeholder="搜索节日或主题名"
          value={query}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <div className="theme-grid">{visible.map(children)}</div>
      {!visible.length && (
        <p role="status">
          没有匹配的主题。{' '}
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => {
              search('');
              filter('全部');
            }}
          >
            显示全部
          </button>
        </p>
      )}
    </div>
  );
}

export function ThemePicker({
  data,
  value,
  choose,
}: {
  data: ThemeList;
  value: string;
  choose: (id: string) => void;
}) {
  const selected = data.items.find((t) => t.id === value);
  const active = data.items.find((t) => t.id === data.active);
  return (
    <div className="theme-picker" role="group" aria-label="选择活动主题">
      <div className="theme-current">
        <label className="theme-follow">
          <input
            className="choice-mark"
            type="radio"
            name="theme"
            value=""
            checked={!value}
            onChange={() => choose('')}
          />
          跟随全站
        </label>
        <small role="status">
          {value ? '已选' : '当前'} · {value ? (selected?.name ?? '主题不可用') : active?.name}
        </small>
      </div>
      <ThemeGallery items={data.items}>
        {(t) => (
          <label className="theme-option" key={t.id}>
            <input
              className="choice-mark"
              type="radio"
              name="theme"
              value={t.id}
              checked={t.id === value}
              onChange={() => choose(t.id)}
            />
            {t.preview && <img src={t.preview} loading="lazy" alt="" />}
            <span>{t.name}</span>
          </label>
        )}
      </ThemeGallery>
    </div>
  );
}
