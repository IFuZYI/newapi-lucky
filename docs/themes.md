# 制作与使用主题

## 选择外观

在管理后台打开「外观管理」，预览并启用全站主题。创建活动时可以选择独立主题，或选择「跟随全站」。内置主题包含 3 套常规外观和 10 套节日外观。

![节日主题预览](holidays.png)

要制作自定义主题，可下载[海风票根示例](../web/public/themes/lagoon.zip)并解压。使用独立的主题 ID 进行预览。上传同一 ID 的不同包会立即切换该主题使用的资源。已被全站或活动引用的主题不能卸载。卸载同时删除主题资源和个性化配置。

## 打包

将 `theme.json`、`settings.json`、`styles.css`、预览图和 `layouts/` 直接置于 ZIP 根目录。文本使用 UTF-8，文件名使用小写字母、数字、下划线和连字符。每个文件最多 1 MiB，最多 64 个条目，压缩包与解压总量各限 4 MiB。不要包含加密文件、符号链接或系统隐藏文件。

`theme.json` 示例中的 `version` 是包标识的一部分，`themeApiVersion` 是必填协议字段。ID 以小写字母开头，最长 40 个字符，可包含小写字母、数字及连字符，不能与内置主题重名。

```json
{
  "id": "summer-ticket",
  "version": "1.0.0",
  "themeApiVersion": 1,
  "name": "夏日票根",
  "author": "Studio",
  "preview": "preview.png",
  "styles": "styles.css",
  "settings": "settings.json",
  "layouts": {
    "home": "layouts/home.json",
    "lottery": "layouts/lottery.json",
    "login": "layouts/login.json",
    "profile": "layouts/profile.json"
  }
}
```

可选字段包括 `description`、`logo`、`banner`、`background`。使用 PNG、JPEG 或 WebP 图片，放在根目录或 `assets/`。

## 配色与布局

`settings.json` 必须完整填写。颜色采用六位十六进制，字体支持 `sans`、`serif`，动画支持 `rise`、`pop`、`float`、`none`。后台可以覆盖配色，也可重置为包内默认值。

```json
{
  "paper": "#eafaf7", "surface": "#ffffff", "ink": "#103643",
  "accent": "#066c70", "line": "#94c6c5", "muted": "#426267",
  "font": "sans", "animation": "rise"
}
```

为清单中的四个页面分别创建布局文件。最简内容为 `{"variant":"normal"}`。宽屏下，`reverse` 交换两栏，`stack` 纵向排列。指定 `order` 时须将该页面所有组件各列一次。

| 页面 | 组件 |
| --- | --- |
| home | intro、featured |
| lottery | reveal、reward、prizes、rules、winners、proof |
| login | help、form |
| profile | rewards、entries |

## 样式与预览

`styles.css` 可留空，也可添加 `animations/effects.css`。每份文件最多 50 条规则，每条只使用一个类选择器，限定为 `.hero`、`.ticket`、`.lottery-card`、`.panel`、`.prize-card`、`.stage`。支持下例中的属性，圆角范围为 0 至 32px。不要添加注释、远程引用、脚本或 HTML。

```css
.ticket { border-radius: 16px; border-color: #94c6c5; }
.stage { color: #103643; background-color: #ffffff; animation-name: pop; }
```

上传后先预览首页、登录、详情和个人记录，确认文字对比度、窄屏排版、表单和领奖按钮可用，再启用。

## 生成内置素材

仅维护内置素材时需要 Python 3 和 Node.js 的 sharp 模块。在仓库根目录执行以下命令会重新生成主题包和节日预览图。

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" sharp@0.35.5
NODE_PATH="$tools/node_modules" python3 -B scripts/themes.py
pnpm check
```
