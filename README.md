# NewAPI Lucky

配置上游后，站点名称、导航栏 Logo、首页票根标志和浏览器标签页图标跟随 `NEWAPI_BASE_URL` 指向的 New API 实例。服务端从 `/api/status` 读取 `data.system_name` 和 `data.logo`，缓存一分钟。Logo 支持相对路径、HTTPS 图片和常见 Base64 图片。首次加载失败时依次使用主题 Logo 和内置猫头，图片加载失败后每分钟重试。更换图片时优先显示已加载的标志，避免新图片加载期间出现空白。

页面最多等待上游站点信息 200 毫秒。超时后会沿用缓存并在后台继续刷新。首次加载较慢时，来自上游本身的相对路径图片仍可正常显示。若图片指向新的外部域名，需要刷新页面才能更新允许加载的图片来源。上游暂时不可用时沿用最近一次成功读取的名称，首次读取失败时显示上游域名。

使用 New API 令牌登录，支持统一开奖和即抽即中。管理员可以发放共享文本、文件、链接和独立兑换码，安装前台主题，配置六种互动揭晓方式。默认监听 `0.0.0.0:3000`。

## 功能

- **令牌登录**：粘贴 New API 访问令牌（`nap_` 开头），服务端调用 `GET /api/user/self` 验证；以 `username + email` 作为用户唯一主键（邮箱归一化为小写，**邮箱可以为空**：未绑定邮箱的账号以 `username + 空邮箱` 识别，同样可以登录）。令牌不落库、不写日志、不回传前端。
- **管理员**：New API `role >= 10`，或 `ADMIN_USERNAMES` / `ADMIN_EMAILS` 白名单。可创建/编辑抽奖、添加多个奖品、发布、取消、删除、开奖；全部抽奖列表支持分页、状态筛选与搜索；查看参与者与中奖者（含邮箱）、下载任意奖品、导出 CSV、查看审计日志和用户列表。
- **用户**：浏览已发布抽奖、参与（每人每场 1 次）、查看自己的参与记录；中奖后在「我的」或抽奖页领取奖品。
- **开奖证明（运营方可信）**：创建时生成 32 字节随机种子并公示 `sha256(seed)`；活动结束后公开种子和完整证明，前端可用 WebCrypto 复算，并核对开奖前承诺、抽奖 ID、奖品列表与中奖名单。种子由服务器生成并存库，运营方在开奖前可读，详见下文信任边界。
- **完整流程**：`draft → published → drawn`，可取消为 `cancelled`；草稿/已取消可删除并清理文件；发布后基础信息与奖品锁定。

## 技术栈

- 后端：Node.js（要求 `>= 22.13`，使用内置 `node:sqlite`；22.5–22.12 需要额外的 `--experimental-sqlite` 标志）、Express 5、multer 2、zod 4
- 前端：React 19、React Router 7、Vite 8、TypeScript
- 存储：SQLite（`data/catcat.db`）+ 本地文件（`data/uploads/prizes/`）
- 测试：`node:test` + supertest

## 快速开始

```bash
# 1. 安装依赖
pnpm install
pnpm install:web

# 2. 首次部署时创建配置文件，保留已有配置
cp -n .env.example .env
```

编辑 `.env`，将 `NEWAPI_BASE_URL` 替换为你自己的 New API 实例根地址。也可以直接在部署环境中设置同名变量。默认配置如下。

```dotenv
PORT=3000
NEWAPI_BASE_URL=https://api.example.com
```

`https://api.example.com` 仅为占位地址。保留该值时可以浏览公开页面，登录页会提示管理员完成配置，服务端不会向示例域名发送请求。填写实际地址时使用 HTTPS，本地开发可以使用 `http://127.0.0.1:8080`。请勿在地址末尾追加 `/api` 或 `/api/user/self`。

```bash
# 3. 构建前端并启动
pnpm build
pnpm start
```

访问 `http://localhost:3000`。

开发模式下访问 `http://localhost:5173`。Vite 将 `/api` 请求代理到本机后端，端口跟随 `PORT`，默认为 `3000`。

```bash
pnpm dev
```

生产环境建议使用 HTTPS 反向代理，并设置 `COOKIE_SECURE=true`、`TRUST_PROXY=true`。

## 登录

1. 打开配置的 New API 站点，进入个人设置 → 安全设置 → 访问令牌。
2. 创建访问令牌，勾选「个人资料」读取（`profile:read`）即可登录。
3. 在 `/login` 粘贴 `nap_` 开头的令牌。

注意：

- 模型 API Key（`sk-` 开头）不能用于登录。
- 登录成功后服务端只保存 `username`、`email`、显示名、分组、角色等快照；令牌本身不保存。
- 上游修改了 `username` 或 `email` 会被视为新用户（这是「username + email 作为主键」的直接结果）。
- 管理员角色在登录时快照，角色变化后需要重新登录才会生效。

## 使用流程

1. 管理员登录 → 「管理后台」→「创建抽奖」，填写标题、首页简述、详细描述、规则、开始/结束时间、人数上限（可选）。首页简述最多 200 字，留空时首页不显示介绍。详细描述在活动详情页展示。首页简述、详细描述和奖品公开说明都保留段落内的换行。
2. 逐项录入奖品。公开说明中不要填写私密内容。独立兑换码支持直接粘贴、UTF-8 TXT 和单列 CSV，CSV 首行可为 `code` 或「兑换码」。每个奖品最多 10000 份。导入会去重，编辑已有奖品时追加库存，发布时检查有效库存。
3. 选择手动、定时、满员或即时开奖。满员模式需要人数上限，截止时按实际参与者开奖。服务启动时及之后每 5 秒检查到期活动。手动模式允许管理员确认后提前开奖。
4. 即时模式可选择固定奖池或自定义概率。固定奖池必须设置名额，奖品总份数不能超过名额，差额为未中奖名额。每人抽取后不放回，提前截止可能剩余奖品。概率模式为每个奖品填写百分比，最多四位小数，总和不超过 100%。库存耗尽的概率区间转为未中奖，所有奖品发完时结束。
5. 选择经典、转盘、九宫格、刮刮乐、翻牌或宝箱，并指定活动主题或跟随全站。预览后发布。转盘扇区和九宫格仅用于揭晓，不表示中奖概率。
6. 每人每场一次。即时模式在参与事务中确定结果，可以当场领奖。重复请求返回同一结果。已有参与者的即时活动只能结束，不能取消删除。统一开奖活动在开奖后揭晓。用户可以在活动页或「我的」中领取，管理员可以查看库存和领取记录。
7. 「外观管理」支持安装、预览、启用和回滚 ZIP 主题，详见 [主题开发说明](docs/themes.md)。后台独立于前台主题。

## 旧版升级

停服并备份整个 `DATA_DIR` 后安装后端和前端依赖，重新构建并启动。升级前检查 `PORT` 和 `NEWAPI_BASE_URL`。如旧部署依赖内置默认值，请显式填写原监听端口和实际的 New API 地址。如改用默认端口 `3000`，请同步更新反向代理或端口映射。首次启动自动执行尚未应用的 SQLite 迁移。v2 为旧活动保留手动开奖方式，历史文件、下载地址、中奖关系和证明不变。v3 为已发布和已开奖的活动取原描述的前 200 字作为首页简述，完整描述不变。旧草稿的简述默认为空，可在发布前填写。回退程序时同步还原备份。部署时保留 `shared/` 与 `web/public/themes/`。文本、兑换码、链接和用户数据保存在 SQLite 中，备份需按敏感数据保管。

## 即时开奖复核（证明 v2）

发布时按固定字段顺序对 `{pool,limit,prizes:[{id,quantity,probability}]}` 的紧凑 JSON 计算 SHA-256，公开规则摘要和种子承诺。概率单位为万分之一个百分点。每次使用 HMAC-SHA256 计算 `instant:活动ID:从1开始的参与序号:条目ID`，将结果按无符号大整数对剩余总名额或 1000000 取余。按奖品顺序匹配区间。结束后浏览器按参与顺序回放，核对规则、种子、参与数量、分配记录及中奖名单。复核依赖运营方如实记录参与者和预先公示的承诺，无法排除运营方提前知晓结果。公开证明不包含交付内容。

## 统一开奖算法与可验证性（运营方可信）

- 创建抽奖时生成 32 字节随机种子 `seed`（hex），并公示 `seedCommitment = sha256(seed 原始字节)`。
- 开奖时对每个参与条目计算：

  ```
  score = HMAC-SHA256(key = seed 原始字节, message = "<lotteryId>:<entryId>")
  ```

- 所有条目按 `score` 升序排列（相同则按 `entryId` 升序）。
- 按奖品 `sortOrder` 依次取 `quantity` 个未中奖条目，每个条目最多中一个奖；参与人数不足时记录未送出的名额。
- 开奖后公开 `proof`：`version / algorithm / seed / seedCommitment / lotteryId / drawnAt / entries[{entryId, score}] / prizes[{prizeId, quantity, winnerEntryIds}]`。
- 前端「开奖证明」面板会用 WebCrypto 重新计算 `sha256(seed)`、每个条目的 HMAC，并核对开奖前公示的承诺、抽奖 ID、奖品列表、中奖分配与中奖名单；验证结果会显示「验证通过」。
- **信任边界**：seed 由服务器在创建时生成并存入数据库，拥有数据库权限的运营方可在开奖前读取 seed、预知结果。承诺值证明的是「发布后没有替换 seed 或篡改排序」，不能证明运营方事先不知道结果。如需更强的公平性保证，应引入外部随机信标、第三方托管 seed，或让参与者在截止后共同贡献随机数。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `NEWAPI_BASE_URL` | `https://api.example.com` | 示例地址，启用登录前请替换为实际的 New API 实例根地址 |
| `DATA_DIR` | `./data` | SQLite、上传文件、会话密钥目录 |
| `SESSION_SECRET` | 自动生成 | 会话 Cookie HMAC 密钥；缺省写入 `data/.session-secret` |
| `ADMIN_USERNAMES` | 空 | 额外管理员用户名白名单（逗号分隔） |
| `ADMIN_EMAILS` | 空 | 额外管理员邮箱白名单（逗号分隔） |
| `MAX_UPLOAD_MB` | `50` | 单个奖品文件大小上限 |
| `COOKIE_SECURE` | `false` | HTTPS 部署时设为 `true` |
| `TRUST_PROXY` | `false` | 反向代理后设为 `true` |
| `SESSION_TTL_DAYS` | `7` | 会话有效期（天） |
| `LOGIN_RATE_LIMIT_MAX` | `10` | 每 IP 每 5 分钟登录尝试上限 |

`pnpm start` 和 `pnpm dev` 启动的后端会读取项目根目录的 `.env`，同名系统环境变量优先。修改配置后请重启服务。

## 测试

```bash
pnpm test                       # 后端单元/集成测试（node:test + supertest）
pnpm build                      # 前端生产构建
pnpm --dir web exec tsc --noEmit  # 前端类型检查
```

测试覆盖：上游令牌校验、`username + email` 身份、管理员判定、会话与 CSRF、Cookie/CSRF 篡改、限流、会话过期、开奖算法确定性与证明绑定/篡改校验、抽奖生命周期、抽奖编辑锁定、奖品编辑/替换/删除、奖品数量上限、管理列表分页筛选、参与限制、文件权限/清洗/大小限制、公开接口隐私、CSV 导出与审计。

## 数据与备份

- 数据库：`data/catcat.db`（WAL 模式）。
- 奖品文件：`data/uploads/prizes/<uuid>`，原文件名只保存在数据库中用于下载头。
- 会话密钥：`data/.session-secret`（首次启动自动生成，权限 0600）。
- 备份时请整体复制 `data/` 目录；恢复时保持目录结构。

## 安全说明

- 访问令牌只用于登录时的一次上游校验，不写入数据库、审计日志或应用日志。
- 上游校验强制 HTTPS（仅 localhost 允许 HTTP）、禁止重定向、10 秒超时、响应体上限 1 MB；上游 `status != 1` 的禁用账号会被拒绝。
- 会话 Cookie：`HttpOnly`、`SameSite=Lax`、`Path=/`，HTTPS 请求自动带 `Secure`；会话存于数据库，默认 7 天过期。
- 所有修改请求要求 `X-CSRF-Token`（登录请求用 `Content-Type: application/json` + Origin/Host 校验）。
- 上传：内存接收后落盘到随机 UUID 文件名，限制大小、每场最多 20 个奖品；文件名清洗，拒绝空文件；路径从不来自用户输入。
- 下载：仅管理员或该奖品中奖者可访问；仅图片/PDF/纯文本允许 `?inline=1` 预览，其余强制附件；响应带 `X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox`、`Cache-Control: private, no-store`。
- 公开接口不返回邮箱；管理员接口才返回邮箱。
- CSV 导出对以 `= + - @` 等开头的单元格做了公式注入防护。
- 全局安全响应头：CSP（无 `unsafe-inline`）、HSTS、`X-Frame-Options: DENY`、`Permissions-Policy`、COOP/CORP；`/api/*` 响应 `Cache-Control: no-store`。
- 登录限流（带内存清理）与登录失败审计（不记录令牌）；进程 `umask(077)`，`data/`、数据库、上传文件、会话密钥权限收紧。
- 详细检查结果与残余风险见 [SECURITY.md](./SECURITY.md)。

## 已知边界

- 单机单进程 SQLite + 本地文件存储，不支持多实例横向扩展。
- 不含邮件通知、支付、短信验证。
- 每场活动最多 20 个奖品，每个奖品选择一种交付方式。
- 管理员身份依赖 New API 角色/白名单，登录时快照。

## 目录结构

```
server/
  index.js            启动入口（读取 .env、监听端口）
  app.js              createApp：中间件、静态文件、错误处理
  config.js           环境变量与默认配置
  db.js               SQLite schema / 迁移 / 事务
  auth.js             上游校验、会话、CSRF、限流
  draw.js             开奖算法与证明校验
  files.js            上传落盘、安全下载
  views.js            API 序列化
  audit.js            审计日志
  routes/             auth / lotteries / me / files / admin
web/
  src/                React SPA（页面、组件、样式）
  dist/               构建产物（由 pnpm build 生成）
test/                 node:test 测试
data/                 运行时数据（gitignore）
```
