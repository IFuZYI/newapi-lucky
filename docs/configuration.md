# 配置参考

服务启动时读取仓库根目录的 `.env`，进程环境变量优先。修改后重启生效。可从 [配置模板](../.env.example) 复制，密钥只放在私有配置中。

| 变量 | 默认值 | 用途和范围 |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | 监听地址。严格模式未指定 HOST 时使用 `127.0.0.1` |
| `PORT` | `3000` | 服务端端口，1 至 65535 的整数 |
| `NEWAPI_BASE_URL` | `https://api.example.com` | 实例根地址，允许部署子路径。禁止内嵌凭据、查询、片段和通配符 |
| `DATA_DIR` | 仓库下的 `data` | SQLite、奖品文件和自动生成的会话密钥。显式相对路径按进程工作目录解析 |
| `SESSION_SECRET` | 自动生成 | 至少 32 个字符。留空时生成随机值并持久化到 `DATA_DIR/.session-secret` |
| `SESSION_TTL_DAYS` | `7` | 固定有效天数，1 至 3650，允许小数 |
| `ADMIN_USERNAMES` | 空 | 额外管理员用户名，区分大小写 |
| `ADMIN_EMAILS` | 空 | 额外管理员邮箱，转小写后匹配 |
| `MAX_UPLOAD_MB` | `50` | 单个奖品文件限制，0.1 至 2048 MiB |
| `LOGIN_RATE_LIMIT_MAX` | `10` | 每个 IP 在 5 分钟窗口内的尝试上限，1 至 1000000 的整数 |
| `STRICT_PRODUCTION` | `false` | 启用生产启动检查及 HTTPS 请求检查 |
| `COOKIE_SECURE` | `false` | 强制会话 Cookie 携带 Secure。HTTPS 请求自动启用 |
| `TRUST_PROXY` | `false` | 信任紧邻服务的一层代理提供的协议及客户端地址。严格模式仅接受本机回环代理 |

布尔项接受 `true`、`false`、`1`、`0`。管理员名单用英文逗号分隔。上游角色值至少为 10 或命中任一名单即可成为管理员，登录时同步。

## 站点连接

上游使用 HTTPS。本地开发还可使用 `http://127.0.0.1:8080`、localhost 或 IPv6 回环地址。示例域名 `api.example.com` 不会收到站点查询和登录令牌。

站点名称与 Logo 来自 `/api/status` 的 `data.system_name` 和 `data.logo`。成功后缓存一分钟，失败时保留可用信息并等待十秒再尝试。HTML 最多等待 200 毫秒。图片可使用相对地址、HTTPS 或支持的图片数据地址。切换到新图片域名时，刷新页面以更新图片来源策略。

严格模式的运行条件和代理配置见 [生产部署](deployment.md)。
