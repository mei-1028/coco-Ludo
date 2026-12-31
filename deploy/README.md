# Ludo 部署与运维说明

## 1. 一体化单端口运行（测试服默认方案）

`@ludo/server` 内置静态资源托管与 SPA 路由回退（支持 `/r/:code` 邀请链接与 `/trade` 商会入口），同一端口同时提供：
- `/`、`/r/*`、`/trade*`：Vue 3 生产静态站（`apps/web/dist`）
- `/api/*`：HTTP 房间与会话接口
- `/ws`：WebSocket 实时对局通道
- `/api/health`：健康检查

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | 监听地址 |
| `PORT` | `8088` | 监听端口 |
| `DB_PATH` | `./data/ludo.db` | SQLite 数据库路径（使用 Node 24+ 内置 `node:sqlite`） |
| `WEB_DIST_DIR` | 自动定位 `apps/web/dist` | 前端构建产物目录 |
| `ALLOWED_ORIGINS` | 同源自动允许 | 逗号分隔的允许 Origin 列表 |
| `COOKIE_SECURE` | `false`（HTTP 测试服）/ `true`（HTTPS 生产） | 会话 Cookie Secure 标记 |

## 2. 备份与恢复

```bash
# 每日一致性备份（SQLite 在线备份）
cp /home/ppds/ludo-app/data/ludo.db /home/ppds/ludo-app/backups/ludo-$(date +%F).db
```

## 3. 公网 HTTPS 生产建议

使用 `deploy/nginx.conf` 作为反向代理并启用 TLS 证书，设置 `COOKIE_SECURE=true` 与明确的 `ALLOWED_ORIGINS=https://your-domain.com`。
