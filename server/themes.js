import { readFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import yauzl from 'yauzl';
import { z } from 'zod';
import { AppError } from './errors.js';
const color = z.string().regex(/^#[a-fA-F0-9]{6}$/);
export const settings = z.strictObject({
  paper: color,
  ink: color,
  surface: color,
  accent: color,
  line: color,
  muted: color,
  font: z.enum(['serif', 'sans']),
  animation: z.enum(['rise', 'float', 'pop', 'none']),
});
const page = z.string().regex(/^layouts\/[a-z0-9_-]+\.json$/);
const manifest = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/),
  version: z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/),
  name: z.string().min(1).max(50),
  author: z.string().max(50),
  description: z.string().max(250).optional(),
  themeApiVersion: z.literal(1),
  layouts: z.strictObject({ home: page, lottery: page, login: page, profile: page }),
  preview: z.string(),
  logo: z.string().optional(),
  banner: z.string().optional(),
  background: z.string().optional(),
  styles: z.literal('styles.css'),
  settings: z.literal('settings.json'),
});
function parseCss(input) {
  const rules = [];
  const pattern = /\s*(\.(?:ticket|hero|panel|stage|prize-card|lottery-card))\s*\{([^{}]+)\}/y;
  let pos = 0;
  input = input.trim();
  while (pos < input.length) {
    pattern.lastIndex = pos;
    const match = pattern.exec(input);
    if (!match || rules.length >= 50) throw Error();
    const declarations = match[2]
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    if (
      !declarations.every((d) =>
        /^(?:(?:background-color|color|border-color)\s*:\s*#[a-fA-F0-9]{6}|border-radius\s*:\s*(?:[0-9]|[12][0-9]|3[0-2])px|animation-name\s*:\s*(?:rise|pop|float|none))$/.test(
          d,
        ),
      )
    )
      throw Error();
    rules.push([match[1], declarations.join(';')]);
    pos = pattern.lastIndex;
  }
  return rules;
}
export async function readTheme(buffer) {
  try {
    const zip = await yauzl.fromBufferPromise(buffer, { strictFileNames: true });
    const files = new Map();
    let size = 0;
    if (zip.entryCount > 64) throw Error();
    for await (const e of zip.eachEntry()) {
      const path = e.fileName;
      if (e.isEncrypted() || ((e.externalFileAttributes >>> 16) & 0xf000) === 0xa000) throw Error();
      if (/^(assets|layouts|animations)\/$/.test(path) && !e.uncompressedSize) continue;
      if (
        !/^(theme\.json|settings\.json|styles\.css|animations\/effects\.css|layouts\/[a-z0-9_-]+\.json|(?:assets\/)?[a-z0-9_-]+\.(?:png|jpe?g|webp))$/.test(
          path,
        ) ||
        files.has(path) ||
        e.uncompressedSize > 1024 * 1024
      )
        throw Error();
      const chunks = [];
      for await (const chunk of await zip.openReadStreamPromise(e)) {
        size += chunk.length;
        if (size > 4 * 1024 * 1024) throw Error();
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      if (crc32(data) !== e.crc32) throw Error();
      files.set(path, data);
    }
    const json = (path) => JSON.parse(files.get(path).toString('utf8'));
    const meta = manifest.parse(json('theme.json'));
    const layouts = {},
      order = {};
    const blocks = {
      home: ['intro', 'featured'],
      lottery: ['reveal', 'reward', 'prizes', 'rules', 'winners', 'proof'],
      login: ['help', 'form'],
      profile: ['rewards', 'entries'],
    };
    for (const [key, path] of Object.entries(meta.layouts)) {
      const layout = z
        .strictObject({
          variant: z.enum(['normal', 'reverse', 'stack']),
          order: z.array(z.string()).optional(),
        })
        .parse(json(path));
      layouts[key] = layout.variant;
      if (layout.order) {
        if (
          layout.order.length !== blocks[key].length ||
          !blocks[key].every((id) => layout.order.includes(id))
        )
          throw Error();
        order[key] = layout.order;
      }
    }
    function image(path) {
      if (!path) return null;
      const b = files.get(path);
      const mime =
        b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
          ? 'png'
          : b[0] === 255 && b[1] === 216
            ? 'jpeg'
            : b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'
              ? 'webp'
              : null;
      if (!mime) throw Error();
      return `data:image/${mime};base64,${b.toString('base64')}`;
    }
    return {
      ...meta,
      layouts,
      order,
      preview: image(meta.preview),
      logo: image(meta.logo),
      banner: image(meta.banner),
      background: image(meta.background),
      settings: settings.parse(json(meta.settings)),
      styles: parseCss(
        files.get(meta.styles).toString() + (files.get('animations/effects.css')?.toString() || ''),
      ),
    };
  } catch {
    throw new AppError(400, 'theme_invalid', '主题包无效，请检查清单、素材、样式及格式版本');
  }
}
// The administration console stays available even if packaged artwork is missing.
const fallback = {
  id: 'classic',
  version: '1.0.0',
  name: 'Lucky Classic',
  author: 'NewapiLucky',
  builtin: true,
  layouts: {},
  styles: [],
  settings: {
    paper: '#f2f5f9',
    ink: '#131a2a',
    surface: '#ffffff',
    accent: '#c43b1d',
    line: '#d9e0ec',
    muted: '#56637a',
    animation: 'none',
    font: 'serif',
  },
};
export const builtins = new Map([['classic', fallback]]);
let holidays = {};
try {
  holidays = JSON.parse(
    await readFile(new URL('../web/public/themes/holidays.json', import.meta.url), 'utf8'),
  );
} catch {
  console.warn('无法载入节日主题清单');
}
for (const id of ['classic', 'midnight', 'festival', ...Object.keys(holidays)]) {
  try {
    const theme = await readTheme(
      await readFile(new URL(`../web/public/themes/${id}.zip`, import.meta.url)),
    );
    if (theme.id !== id) throw Error();
    builtins.set(id, { ...theme, builtin: true, holiday: holidays[id]?.[0] });
  } catch {
    console.warn('无法载入内置主题', id);
  }
}
export function themeExists(db, id) {
  return (
    builtins.has(id) || Boolean(db.prepare('SELECT 1 FROM themes WHERE id=? AND current=1').get(id))
  );
}
export function current(db, id) {
  try {
    const theme =
      builtins.get(id) ??
      JSON.parse(
        db.prepare('SELECT manifest FROM themes WHERE id=? AND current=1').get(id)?.manifest ??
          'null',
      );
    if (!theme) return builtins.get('classic');
    const custom = db.prepare('SELECT settings FROM theme_settings WHERE id=?').get(id);
    return custom ? { ...theme, settings: settings.parse(JSON.parse(custom.settings)) } : theme;
  } catch {
    return builtins.get('classic');
  }
}
export function stylesheet(t) {
  const root = `.app-shell[data-theme="${t.id}"]`,
    s = t.settings;
  const light = parseInt(s.paper.slice(1, 3), 16) > 128;
  const blockCSS = Object.entries(t.order ?? {})
    .map(([key, ids]) =>
      ids
        .map((id, i) => `${root}[data-page="${key}"] [data-block="${id}"]{order:${i + 1}}`)
        .join(''),
    )
    .join('');
  return (
    `${root}{--ink:${s.ink};--ink-soft:${s.ink};--muted:${s.muted};--line:${s.line};--paper:${s.paper};--surface:${s.surface};--orange:${s.accent};--orange-dark:${s.accent};--blue:${light ? '#254ed1' : s.accent};--contrast:${light ? 'white' : '#161a29'};--display:${s.font === 'sans' ? 'var(--body)' : '"Songti SC",serif'};--effect:${s.animation};color:var(--ink);background-color:var(--paper);${t.background ? 'background-image:url(' + t.background + ');background-size:auto' : ''}}` +
    blockCSS +
    t.styles.map(([selector, body]) => root + ' ' + selector + '{' + body + '}').join('')
  );
}
