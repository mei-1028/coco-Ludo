# Ludo · 云海邮局 & 空港商会

手机端优先的 Web 飞行棋双主题合集，采用 **Vue 3 + Vite + TypeScript + Fastify + WebSocket + SQLite**。

## 主题概览

- **一期 ·《云海邮局》（`/`）**：2～4 人公网好友私房 + 本地 AI 练习，支持「借风快递（双机 + 风票 ±1 + 首送补票）」与「经典邮路（四机）」，规则版本 `islands-2`。
- **二期 ·《空港商会》（`/trade`）**：独立懒加载入口，32 格 9×9 四向对称大格环道，1 名真人对 3 名 AI 的快速飞行经营局，规则版本 `trade-2`，支持本地存档续玩。

## 本地开发

```bash
pnpm install
pnpm build:packages
pnpm dev:server   # 默认 http://127.0.0.1:8088
pnpm dev:web      # 默认 http://127.0.0.1:5173 (自动代理 /api 与 /ws)
```

## 测试与构建

```bash
pnpm test
pnpm typecheck
pnpm build
```

## 部署至测试服务器

```powershell
./deploy/deploy-test-server.ps1 -RemoteHost 10.71.218.53 -Port 8088
```
