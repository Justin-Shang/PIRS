---
name: A股数据源 Provider 架构
description: 可插拔数据源系统，支持5种提供商，通过settings配置
---

## 架构

`artifacts/api-server/src/lib/providers/` 下实现了完整的 provider 抽象层：
- `types.ts` — `IStockDataProvider` 接口 + `DataSourceConfig` 类型
- `tushare.ts` — HTTP REST API (https://api.tushare.pro)
- `akshare.ts` / `baostock.ts` — 调用 Python venv subprocess
- `custom.ts` — 通用 HTTP endpoint，支持 Bearer Token + metrics path
- `hermes.ts` — 向 Hermes Agent 发 prompt 要求返回 JSON 指标
- `index.ts` — `getActiveProvider()` factory，读 DB settings 决定用哪个

## DataSourceConfig (JSONB in settings table)
```json
{ "type": "tushare|akshare|baostock|custom_api|hermes|none",
  "tushare_token": "...",
  "custom_endpoint": "https://../{code}/...",
  "custom_token": "...",
  "custom_method": "GET|POST",
  "custom_metrics_path": "data.metrics" }
```

## Python venv
- 路径：`/home/runner/.pirs-venv/`
- 包：`akshare`, `baostock`
- 恢复脚本：`artifacts/api-server/scripts/ensure-venv.sh`（API server dev 脚本已加入此步骤）
- 标记文件：`/home/runner/.pirs-venv/.installed-ok`（存在则跳过安装）
- Python 脚本：`artifacts/api-server/src/python/akshare_fetch.py` / `baostock_fetch.py`

## 同步 API
- `POST /api/stocks/:code/sync` — 单股同步，更新 stock_metrics 表
- `POST /api/stocks/sync/batch` — 批量同步，body `{codes: [...]}` 或空=全部

## 前端
- `lib/api-client-react/src/stock-sync.ts` — `useSyncStock`, `useBatchSyncStocks` hooks
- Watchlist 页：行内刷新按钮 + 顶部"同步数据"批量按钮

**Why:** 原系统只有本地种子数据，无法获取实时行情。Provider 抽象层允许按需配置数据源而不改动其他代码。

**How to apply:** 调用时用 `getActiveProvider()` 获取当前配置的 provider 实例，null 表示未配置。路由级别统一处理 null 返回 400。
