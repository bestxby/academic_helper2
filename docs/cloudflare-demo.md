# 用 Cloudflare Tunnel 发布研途

未登录访客可在登录页看两份历史报告。注册需要体验邀请码。登录后可运行调研、核对引文、管理项目文献、检查草稿和导出组会材料。

## 本机配置

已有数据库的部署，在项目根目录执行一次以下命令。命令轮换初始管理员密码，撤销该管理员的旧登录会话，并启用 `PUBLIC_DEMO=1`。新密码和邀请码保存在当前系统账号的 `~/.config/researchpilot/public-demo.json`，文件权限为 `600`。数据库、原有项目和文献继续使用原记录。

```bash
node scripts/prepare_public_demo.js
npm --prefix client run build
```

使 8001 后端和 3001 网关重新加载配置，再检查五个服务。

```bash
./scripts/start_cloudflare_tunnel.sh --check
```

体验站默认允许全站两项调研同时处于排队或运行状态，每个账号最多一项。满额时返回 HTTP 429，用户稍后可再试。公开模式使用站点统一管理的本机模型，开放的论文检索使用固定学术源，报告可使用摘要及项目上传的 PDF。上传后请从项目文献库进入原文核对。

## Cloudflare 配置

在账户内创建命名 Tunnel，添加一个归属该账户域名的公开主机名，服务类型选 HTTP，目标只填写 `http://127.0.0.1:3001`。把该 Tunnel 的 token 保存到本机只有当前账号可读的文件中。[Cloudflare Tunnel 设置](https://developers.cloudflare.com/tunnel/get-started/)

```bash
./scripts/start_cloudflare_tunnel.sh ~/.config/cloudflared/researchpilot.token
```

启动脚本默认使用 `~/.local/bin/cloudflared`，用 token 文件启动。终端进程保持运行时可以从公网访问。Cloudflare 的 Quick Tunnel 不支持 SSE，正式体验使用命名 Tunnel。研途进度流每 15 秒发一条注释心跳，并保留 Last-Event-ID 续接。[Cloudflare Quick Tunnel 限制](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) · [token 文件参数](https://developers.cloudflare.com/tunnel/reference/run-parameters/#token-file)

