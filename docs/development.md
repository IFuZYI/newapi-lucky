# 开发指南

使用 Node.js 22.13 或更高的受支持版本和 pnpm。从项目根目录执行命令。后端使用 Node.js 内置 SQLite，测试使用临时数据目录和模拟身份。

```sh
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
cp -n .env.example .env
pnpm dev
```

打开 [Vite 开发页面](http://localhost:5173)。`/api` 转发到本机服务端，端口跟随 `PORT`。本地 HTTP 调试使用 `STRICT_PRODUCTION=false`、`COOKIE_SECURE=false`、`TRUST_PROXY=false`，数据目录与生产隔离。

## 代码地图

| 目录 | 职责 |
| --- | --- |
| `server/` | 配置、SQLite、认证、开奖、文件与主题处理 |
| `server/routes/` | 登录、活动、个人记录、奖品和主题接口 |
| `server/routes/admin/` | 后台活动、奖品、开奖与导出、统计和审计 |
| `shared/` | 前后端共用的即抽即中规则与兑换码解析 |
| `web/src/pages/` | 页面入口和页面级状态 |
| `web/src/components/` | 活动向导、奖品编辑、参与者列表、操作确认和复核面板 |
| `web/src/styles/` | 基础、页面、后台、反馈和响应式样式，加载顺序由 `styles.css` 指定 |
| `web/public/themes/` | 内置主题清单和 ZIP 素材 |
| `test/` | Node.js 测试与隔离上下文 |

后台业务路由通过统一入口注册。写操作沿用权限校验和会话 CSRF 校验。关联的数据变更和审计记录使用事务。文件写入独立于 SQLite，注意提交与失败清理的顺序。

## 提交前检查

```sh
pnpm check
```

该命令依次运行 `pnpm test`、`pnpm typecheck` 和 `pnpm build`，任一步出错即停止。单独开发后端时可使用 `pnpm test:watch`。修改依赖时同步对应的锁文件。构建输出为 `web/dist/`。

涉及页面交互时，至少在手机和桌面尺寸检查活动创建、草稿保存、发布确认、参与和领奖。使用键盘确认对话框焦点可恢复，断开本地测试请求后验证重试。涉及抽奖或库存时，覆盖库存不足、未中奖、重复参与和事务回滚。不要将真实令牌、生产数据或运行截图放进测试夹具。
