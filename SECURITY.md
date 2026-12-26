# 安全说明（SECURITY）

本文件记录 NewAPI Lucky 的安全检查结果、已实施的加固、残余风险和部署建议。

## 结论

- 未发现可直接未授权访问、越权、SQL 注入、XSS、路径穿越或文件越权读取的高危问题。
- `pnpm audit --prod`（根项目与 `web/`）未发现已知漏洞。
- 本轮检查后已追加多项纵深防御加固，见下文「本轮加固清单」。
- 运行 `pnpm test` 检查当前版本的自动化测试结果。

## 已实施的防护

### 认证与会话

- 部署时请将 `NEWAPI_BASE_URL` 设为受信任的 New API 实例地址。默认示例地址 `https://api.example.com` 不接收站点查询或登录令牌。
- 登录只接受 New API 访问令牌（`nap_`），服务端调用固定上游 `GET /api/user/self` 校验；令牌不落库、不写日志、不回传前端。
- 上游请求强制 HTTPS（仅 localhost 允许 HTTP）、身份校验 10 秒超时、站点信息 3 秒超时、`redirect: 'error'`、响应体上限 1 MB。
- 上游返回 `status != 1` 的禁用账号会被拒绝登录。
- 会话 ID 为 32 字节随机数，Cookie 使用 HMAC-SHA256 签名；`HttpOnly`、`SameSite=Lax`、`Path=/`；HTTPS 请求自动加 `Secure`。
- 会话存数据库、服务端校验过期时间；登录时清理过期会话；退出删除当前会话。
- 登录限流：每 IP 每 5 分钟最多 10 次失败尝试（进程内，带过期键清理）。
- 所有修改请求必须携带会话绑定的 `X-CSRF-Token`，服务端用 `timingSafeEqual` 比较；登录请求使用 JSON + Origin/Host + `Sec-Fetch-Site` 校验。
- 登录失败写审计日志（只记录原因和 IP，不记录令牌）；登录成功/退出也写审计。

### 授权

- `/api/admin/*` 全部经过 `requireAuth + requireAdmin + csrfProtection`；管理员由 New API `role >= 10` 或环境变量白名单在登录时判定。
- 奖品文件仅管理员或该奖品的中奖者可下载；中奖关系按 `prize_id + user_id` 校验。
- 草稿/已取消抽奖不对公众开放；已发布/已开奖抽奖才可公开访问。
- 公开接口不返回邮箱；管理员接口才返回邮箱。
- 管理员身份在登录时快照；上游角色变化或白名单变更需重新登录生效（残余风险，见下文）。

### 新增交付与外观功能

- 文本、链接、兑换码和主题配置保存在数据库。请限制数据目录访问，保护备份。公开描述、封面及奖品名不应包含领取凭据。
- 系统记录首次查看或请求下载的时间，不能确认用户是否实际使用兑换码或完成文件保存。
- 导入包通过文件白名单及受限样式解析器校验，不运行第三方代码。选择可信的发布者，启用前检查配色、可读性和图片内容。

### 输入、SQL 与文件

- 所有 SQL 使用参数化查询；动态 SQL 片段只来自固定字符串；表名来自代码常量。
- JSON 请求体限制 1 MB；JSON/表单/路径参数用 zod 或显式校验。
- 上传文件限制 50 MB、每场最多 20 个奖品；拒绝空文件；内存接收后以随机 UUID 落盘。
- 原始文件名仅用于展示/下载头，清洗控制字符和路径分隔符；存储路径从不使用用户输入。
- 下载响应：`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox; default-src 'none'; frame-ancestors 'none'`、`Cache-Control: private, no-store`。
- 只有图片、PDF、纯文本允许 `?inline=1` 预览；其余强制附件；文件名通过 RFC 5987 编码，避免响应头注入。
- CSV 导出对以 `= + - @` 等开头的单元格加 `'` 前缀，防止公式注入。
- 删除/替换奖品时清理旧文件；路径使用 UUID 正则校验。

### 浏览器侧

- React 默认转义所有文本；项目未使用 `dangerouslySetInnerHTML`、`innerHTML`、`eval` 或内联事件。
- 全局响应头：
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: same-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Cross-Origin-Resource-Policy: same-origin`
  - `Strict-Transport-Security: max-age=31536000`
- `/api/*` 响应统一 `Cache-Control: no-store`，避免敏感数据被浏览器/代理缓存。
- 登录后的 `next` 跳转只允许站内路径，防止开放重定向。

### 运行环境

- `server/index.js` 启动时设置 `umask(077)`；`data/`、`data/uploads/` 权限收紧到 `700`；会话密钥文件 `600`；SQLite 与上传文件权限 `600`。
- 生产构建不生成 sourcemap；未启用 CORS；静态资源仅来自 `web/dist`。
- 服务端未记录请求体或令牌；错误响应不返回堆栈。

## 本轮加固清单

1. 上游校验强制 HTTPS、禁止重定向、响应体 1 MB 上限、禁用账号拦截。
2. 收紧 CSP：移除 `style-src 'unsafe-inline'`，新增 `object-src 'none'`、`frame-ancestors 'none'`；新增 HSTS、Permissions-Policy、COOP、CORP。
3. API 响应 `Cache-Control: no-store`；HTTPS 请求自动设置 `Secure` Cookie。
4. 数据目录/数据库/上传文件/会话密钥权限收紧；进程 `umask(077)`。
5. 登录失败审计（不记录令牌）；限流器内存清理；登录时清理过期会话。
6. 公共抽奖列表最多返回 200 条。
7. 奖品文件响应 CSP 加强为 `sandbox; default-src 'none'; frame-ancestors 'none'`。
8. 新增安全回归测试：禁用账号、跨站登录请求、HTTPS Secure Cookie、安全响应头、弱密钥/不安全上游配置、失败登录审计不泄露令牌。
9. 评审后修复：开奖证明绑定开奖前承诺、抽奖 ID、奖品列表与中奖名单（公开 API 增加 `entryId`）；数值型环境变量严格校验；非法/极端时间戳拒绝入库；管理后台增加全部抽奖分页/筛选/搜索；补齐奖品编辑/替换/删除、抽奖编辑、Cookie/CSRF 篡改、证明篡改与数量上限测试。

## 残余风险与部署建议

- **管理员降权/禁用后的旧会话**：管理员身份在登录时快照，已登录会话在过期前（默认 7 天）仍保留管理员权限。要立即失效旧会话，请清空 `sessions` 表（`DELETE FROM sessions;`，不是 DROP 表）或轮换 `SESSION_SECRET` 并重启；修改 `SESSION_TTL_DAYS` 只影响新会话，重启不会让现有会话失效。
- **开奖种子信任边界**：seed 在创建时由服务器生成并存库，拥有数据库权限的运营方可在开奖前读取 seed 并预知结果；承诺值只能防止发布后替换 seed 或篡改排序。如需更强保证，应引入外部随机信标、第三方托管 seed 或参与者共同贡献随机数。
- **单实例限流**：登录限流在进程内，重启清零；多实例部署需改用共享存储。
- **反向代理**：放在 Nginx/Caddy 后时设置 `TRUST_PROXY=true` 和 `COOKIE_SECURE=true`；不要在未受信任代理的情况下开启 `TRUST_PROXY`，否则客户端可伪造 `X-Forwarded-For` 绕过限流。
- **奖品文件内容**：管理员可上传任意文件，中奖者下载/预览时由浏览器处理；仅安全类型允许内联预览，但请只信任管理员账号。
- **无应用级 2FA**：登录安全性依赖 New API 访问令牌；请妥善保管令牌，泄露后立即在 New API 撤销。
- **本地磁盘与数据库**：拥有服务器 root/文件读取权限的人可以读取数据库和种子；请限制主机访问并做好备份加密。
- **备份**：备份 `data/` 时注意其包含用户邮箱、抽奖记录和奖品文件，按敏感数据管理。

## 应急响应

- **访问令牌泄露**：在 New API 撤销该访问令牌；如怀疑会话被利用，清空 `sessions` 表并轮换 `SESSION_SECRET`（所有会话立即失效）。
- **管理员账号异常**：在 New API 调整角色或修改 `ADMIN_*` 白名单，重启服务并让相关用户重新登录；如需立即下线旧会话，清空 `sessions` 表或轮换 `SESSION_SECRET`；检查 `/admin/audit`。
- **依赖漏洞**：运行 `pnpm audit --prod` 与 `pnpm --dir web audit --prod`，升级后重新执行 `pnpm test` 和 `pnpm build`。
- **检查命令**：
  ```bash
  pnpm test
  pnpm build
  pnpm --dir web exec tsc --noEmit
  pnpm audit --prod
  curl -sI http://127.0.0.1:3000/ | grep -iE 'content-security-policy|x-frame|strict-transport|permissions-policy'
  ```
