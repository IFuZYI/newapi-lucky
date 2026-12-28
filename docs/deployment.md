# 生产部署

以下示例使用同机 Nginx 终止 HTTPS，Node.js 仅监听回环地址。为服务建立独立的非特权账号，授予代码读取权限和专用数据目录的读写权限。每个数据目录只启动一个服务进程。

## 准备服务

在项目根目录安装依赖并构建前端。保留 `server/`、`shared/`、`web/dist/` 及 `web/public/themes/`，后端启动时会读取主题包。

```sh
pnpm install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
pnpm check
cp -n .env.example .env
chmod 600 .env
```

编辑 `.env`。替换示例域名，确保服务账号拥有 `/var/lib/newapi-lucky`。密钥可由程序生成并保存在持久化目录。

```dotenv
HOST=127.0.0.1
PORT=3000
NEWAPI_BASE_URL=https://api.your-domain.example
DATA_DIR=/var/lib/newapi-lucky
STRICT_PRODUCTION=true
COOKIE_SECURE=true
TRUST_PROXY=true
```

严格模式要求配置真实 HTTPS 上游、同机单层代理和安全 Cookie。配置无效时启动失败。服务按代理传入的协议判断请求，非 HTTPS 请求返回 403，包括健康检查。严格模式只信任来自回环地址的代理。代理与后端须共享本机网络，独立容器网络不能直接套用此配置。

## Nginx

在配置好证书的 HTTPS 站点中加入以下区块。另在 HTTP 站点配置 HTTPS 跳转。覆盖客户端提供的转发头，保留外部 Host。示例给默认的 50 MiB 奖品和表单字段预留了空间。

```nginx
location / {
    client_max_body_size 55m;
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

使用 `nginx -t` 验证配置，再让代理加载配置。不要把数据目录或项目根目录映射成静态网站。

## 启动与验收

以服务账号在项目根目录运行 `pnpm start`。使用进程管理器时将工作目录设为项目根目录，启动命令为 `node server/index.js`，停止信号使用 SIGTERM。

1. 访问 `https://你的抽奖域名/api/health`，检查 `ok` 为 `true`。该接口只说明应用能响应。
2. 打开首页和登录页，核对站点名称。使用测试账号登录并退出，验证 Cookie 能正常写入和清除。
3. 用管理员账号保存一场草稿，确认奖品上传、预览和删除正常。测试时不要发布真实奖品。
4. 配置[备份和监控](maintenance.md)，记录数据目录与密钥的保管位置。
