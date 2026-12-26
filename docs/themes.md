# 编写与安装前台主题

在管理后台打开「外观管理」，下载「海风票根」示例并上传，就能在不更改全站外观的情况下预览。也可以直接使用仓库中的 [lagoon.zip](../web/public/themes/lagoon.zip)。编辑包时将文件放在 ZIP 根目录，不要额外包一层文件夹。

## 清单

`theme.json` 的最小示例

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

可以添加 `description`、`logo`、`banner` 和 `background`。后三者指向包内图片，例如 `assets/logo.webp`。图片放在根目录或 `assets/`，可用 PNG、JPEG、WebP。文件名使用小写英文字母、数字、下划线和连字符。所有 JSON 使用 UTF-8。压缩文件和解压内容各不超过 4 MiB，单文件不超过 1 MiB，最多 64 个条目。导入器在内存中校验并将可用配置和图像存入 SQLite，不在服务器解压执行文件。

## 配色与布局

`settings.json` 需要提供全部字段，颜色为六位十六进制。

```json
{
  "paper": "#eafaf7", "surface": "#ffffff", "ink": "#103643",
  "accent": "#066c70", "line": "#94c6c5", "muted": "#426267",
  "font": "sans", "animation": "rise"
}
```

字体可选 `sans` 或 `serif`。动画可选 `rise`、`pop`、`float`、`none`。管理员可以在后台覆盖这些设置，切换版本后保留覆盖值，点击重置恢复包中默认值。

四个页面布局文件均支持 `{"variant":"normal"}`。`reverse` 在宽屏交换两栏，`stack` 在宽屏纵向排列。可选的 `order` 按指定顺序排列系统组件，需包含对应页面的全部标识各一次。

| 页面 | 可排列组件 |
| --- | --- |
| home | intro、featured |
| lottery | reveal、reward、prizes、rules、winners、proof |
| login | help、form |
| profile | rewards、entries |

例如 `layouts/lottery.json` 可以将规则放在奖品前面。

```json
{"variant":"normal","order":["reveal","reward","rules","prizes","winners","proof"]}
```

## 样式约束

`styles.css` 可以留空。另可提供 `animations/effects.css`。两者使用同一套受限语法。允许的单类选择器为 `.hero`、`.ticket`、`.lottery-card`、`.panel`、`.prize-card`、`.stage`。每条规则只能指定一个选择器，最多 50 条。仅允许下列样式和值的形式。

```css
.ticket { border-radius: 16px; border-color: #94c6c5; }
.stage { color: #103643; background-color: #ffffff; animation-name: pop; }
```

圆角范围为 0 至 32px。动画名称与配色设置一致。不要包含注释、远程引用、自定义脚本、HTML、额外选择器或其他属性。登录表单、抽奖结果、奖品交付由系统组件控制。

## 发布和回滚

主题 ID 以小写字母开头，只用小写字母、数字及连字符，最长 40 字符。内置主题的 ID 不可覆盖。自制主题首次安装后手动启用。升级时使用相同 ID 和新的三段数字版本，上传成功后会立即切换该主题的版本，影响正在使用它的页面。建议先使用独立 ID 预览。可从版本列表选择旧版本回滚。全站或活动仍在使用的主题不可卸载。卸载会移除该主题的所有版本和个性化配置。

## 内置节日主题

默认提供 13 个内置主题，包括 3 个常规主题和 10 个节日主题。可在外观管理中按名称搜索或选择「节日」，也可在创建抽奖的「活动主题」步骤单独指定。开启「跟随全站」后，活动会随全站设置变化。

![元旦、春节、元宵节、清明节、劳动节、端午节、中秋节、国庆节、万圣节和圣诞节的主题预览](holidays.png)

部署时保留 web/public/themes 下的清单和 ZIP 文件，重新构建前端并重启服务。仅在重新生成素材时需要 Python 3 和 Node.js 的 sharp 模块。在项目根目录执行以下命令。

    npm install --prefix /tmp/lucky-art sharp@0.35.5
    NODE_PATH=/tmp/lucky-art/node_modules python3 -B scripts/themes.py
