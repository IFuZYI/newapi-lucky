# CATCAT 抽奖

用你自己的 New API 访问令牌登录的抽奖系统。管理员创建抽奖并上传奖品文件，用户参与后等待开奖；中奖者可以查看/下载奖品，开奖过程使用 seed 承诺 + HMAC-SHA256 排序，结果可复核（信任边界见下文）。

## 功能

- **令牌登录**：粘贴 New API 访问令牌（`nap_` 开头），服务端调用 `GET /api/user/self` 验证；以 `username + email` 作为用户唯一主键（邮箱归一化为小写，**邮箱可以为空**：未绑定邮箱的账号以 `username + 空邮箱` 识别，同样可以登录）。令牌不落库、不写日志、不回传前端。
- **管理员**：New API `role >= 10`，或 `ADMIN_USERNAMES` / `ADMIN_EMAILS` 白名单。可创建/编辑抽奖、添加多个奖品（每个奖品一个上传文件）、发布、取消、删除、开奖；全部抽奖列表支持分页、状态筛选与搜索；查看参与者与中奖者（含邮箱）、下载任意奖品、导出 CSV、查看审计日志和用户列表。
- **用户**：浏览已发布抽奖、参与（每人每场 1 次）、查看自己的参与记录；中奖后在「我的」或抽奖页查看/下载奖品文件。
- **开奖证明（运营方可信）**：创建时生成 32 字节随机种子并公示 `sha256(seed)`；开奖后公开种子和完整证明，前端可用 WebCrypto 复算，并核对开奖前承诺、抽奖 ID、奖品列表与中奖名单。种子由服务器生成并存库，运营方在开奖前可读，详见下文信任边界。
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

# 2. 可选：复制并修改环境变量
cp .env.example .env

# 3. 构建前端并启动
pnpm build
pnpm start
```

访问 `http://localhost:8787`。

开发模式（后端 8787 + Vite 5173，Vite 代理 `/api` 到后端）：

```bash
pnpm dev
```

生产环境建议使用 HTTPS 反向代理，并设置 `COOKIE_SECURE=true`、`TRUST_PROXY=true`。

## 登录

1. 打开 `https://api.catcat.top`，进入个人设置 → 安全设置 → 访问令牌。
2. 创建访问令牌，勾选「个人资料」读取（`profile:read`）即可登录。
3. 在 `/login` 粘贴 `nap_` 开头的令牌。

注意：

- 模型 API Key（`sk-` 开头）不能用于登录。
- 登录成功后服务端只保存 `username`、`email`、显示名、分组、角色等快照；令牌本身不保存。
- 上游修改了 `username` 或 `email` 会被视为新用户（这是「username + email 作为主键」的直接结果）。
- 管理员角色在登录时快照，角色变化后需要重新登录才会生效。

## 使用流程

1. 管理员登录 → 「管理后台」→「创建抽奖」，填写标题、描述、规则、开始/结束时间、人数上限（可选）。
2. 在抽奖管理页添加奖品：名称、描述、数量、排序、一个奖品文件。可添加多个奖品。
3. 点击「发布抽奖」（至少一个奖品、结束时间晚于当前时间）。
4. 用户在抽奖页点击「参与抽奖」。
5. 管理员在抽奖管理页点击「开奖」。未到结束时间会要求确认「提前开奖」；开奖后不可撤销、不可再改。
6. 中奖者在抽奖页或「我的」查看/下载奖品；管理员可在后台查看中奖名单（含邮箱）并导出 CSV。
7. 草稿或已取消的抽奖可以删除，删除时会清理对应的奖品文件。

## 开奖算法与可验证性（运营方可信）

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
| `PORT` | `8787` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `NEWAPI_BASE_URL` | `https://api.catcat.top` | New API 上游地址 |
| `DATA_DIR` | `./data` | SQLite、上传文件、会话密钥目录 |
| `SESSION_SECRET` | 自动生成 | 会话 Cookie HMAC 密钥；缺省写入 `data/.session-secret` |
| `ADMIN_USERNAMES` | 空 | 额外管理员用户名白名单（逗号分隔） |
| `ADMIN_EMAILS` | 空 | 额外管理员邮箱白名单（逗号分隔） |
| `MAX_UPLOAD_MB` | `50` | 单个奖品文件大小上限 |
| `COOKIE_SECURE` | `false` | HTTPS 部署时设为 `true` |
| `TRUST_PROXY` | `false` | 反向代理后设为 `true` |
| `SESSION_TTL_DAYS` | `7` | 会话有效期（天） |
| `LOGIN_RATE_LIMIT_MAX` | `10` | 每 IP 每 5 分钟登录尝试上限 |

`pnpm start` 会自动读取项目根目录的 `.env`（如果存在）。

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
- 抽奖由管理员手动开奖（可强制提前）；用户只参与，不自行开奖。
- 每个奖品必须有一个文件；一场抽奖最多 20 个奖品。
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
