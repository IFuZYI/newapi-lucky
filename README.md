# NewAPI Lucky

用 New API 账号参加抽奖。管理员可以创建活动、设置奖池和发放奖品，参与者可以在浏览器里复核开奖结果。服务端从 New API 读取站点名称和标志。

[参与和运营](docs/usage.md) · [生产部署](docs/deployment.md) · [配置参考](docs/configuration.md) · [安全说明](SECURITY.md)

<p>
  <img src="docs/screenshots/home.png" width="300" alt="手机首页与活动票根">
  <img src="docs/screenshots/login.png" width="300" alt="访问令牌登录页">
</p>

截图使用本地演示数据。活动支持手动、定时、满员开奖和即抽即中。可交付文件、文本、链接或独立兑换码。活动可单独指定主题和揭晓动画。

## 本地启动

准备 Node.js 22.13 或更高的受支持版本和 pnpm，在仓库根目录运行以下命令。前后端各有一份依赖锁文件。

```sh
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cp -n .env.example .env
```

在 `.env` 中将 `NEWAPI_BASE_URL` 设为自己的 New API 实例根地址，如 `https://api.your-domain.example`。不要追加 `/api`。保留占位地址可以浏览公开页面，登录会停用。只在本机试用时设置 `HOST=127.0.0.1`。

```sh
pnpm build
pnpm start
```

访问 [首页](http://localhost:3000)。在 New API 个人设置中创建有 `profile:read` 权限的访问令牌。使用角色值至少为 10 的账号登录即可进入管理后台。

## 运行与维护

应用使用 Express、SQLite 和本地文件存储，前端使用 React、TypeScript 和 Vite。按单实例、单进程运行，持久化整个 `DATA_DIR`。对外开放前请配置 HTTPS 反向代理并启用严格生产模式。

| 任务 | 指南 |
| --- | --- |
| 创建活动、设置库存、领取奖品 | [操作指南](docs/usage.md) |
| 核对承诺和中奖名单 | [开奖复核](docs/verification.md) |
| 定制页面、制作主题包 | [主题指南](docs/themes.md) |
| 健康检查、备份与恢复 | [运维手册](docs/maintenance.md) |
| 启动开发环境、运行测试 | [开发指南](docs/development.md) |

许可条款见 [LICENSE](LICENSE)。
