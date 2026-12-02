# 研途 ResearchPilot 2.0 (Academic Helper) 工程与架构文档

> 本文档与当前代码库实际实现及 `docs/competition-evidence/` 中的实测落盘数据严格保持同步。

## 1. 系统定位与总体架构

**研途 ResearchPilot 2.0** 在完整保留 V1 多用户科研工具箱的基础上，通过 Express 网关安全透传（`X-User-Id` + 用户级模型凭证），新增独立 Python FastAPI + LangGraph 科研智能体引擎（`ai_service/`），构建“**规划拆解 → 多源学术检索与 PDF 原文入库 → 混合检索精排 → 充分度定量决策与反思补搜 → 证据绑定写作 → 两层可信核验 → 多格式导出**”的端到端可信科研工作流。

### 单写者持久化设计（零 Docker）
- **`data/app.db`**：仅由 Node.js Express (`better-sqlite3`) 读写，存储用户账号、登录会话、用户级 LLM 配置与 V1 历史记录。
- **`data/research_v2.db`**：仅由 Python `ai_service/` (`aiosqlite` + WAL + FTS5) 读写，存储 V2 `projects`、`papers`、`chunks`、`chunks_fts`、`jobs`、`job_events`、`evidences`、`claims`、`artifacts`、`traces`。
- 两个数据库物理隔离、严格按 `owner_id` 过滤，避免跨进程 SQLite 锁竞争，同时满足纯本地轻量化部署要求。

## 2. 技术栈与双卡模型拓扑

| 层 | 实现技术 | 绑定地址 / 设备 |
| :--- | :--- | :--- |
| 前端工作台 | React 18 + Vite + TailwindCSS（含 `DeepResearchWorkbench`、`LibraryPage` 与 Keep-Alive 路由） | `http://localhost:3001`（Express 托管 `client/dist/`） |
| 业务网关 | Node.js v24 + Express + `better-sqlite3` + `docx` + `jszip` | `http://0.0.0.0:3001` |
| AI 微服务 | Python 3.12 (`uv`) + FastAPI + LangGraph + PyMuPDF + `jieba` + NumPy + `aiosqlite` + `sse-starlette` | `http://127.0.0.1:8001` |
| 本地主 LLM | `RedHatAI/Qwen3-30B-A3B-Instruct-2507-quantized.w4a16` (vLLM 0.19.1, Marlin MoE, FlashAttention 2) | `http://127.0.0.1:8008`（GPU 1，15.59 GiB 权重 + 68,640 tokens KV Cache） |
| 本地 Embedding / Reranker | `Qwen3-Embedding-4B` (MRL 1024-dim, last-token pool) + `Qwen3-Reranker-4B` (yes/no logit) | `http://127.0.0.1:8009`（GPU 0，`bfloat16`） |

## 3. 目录结构

```text
academic_helper2/
├── .env.example                       # 环境变量模板（PORT=3001, LOCAL_LLM=8008, EMBED/RERANK=8009）
├── scripts/
│   ├── start_local_models.sh          # 启动 GPU 0 (8009) 与 GPU 1 (8008) 本地开源模型服务
│   └── start_all.sh                   # 一键拉起 ai_service (8001) 与 Express (3001)
├── server/                            # Express 网关与 V1 业务服务
│   ├── index.js                       # 服务入口（先挂载 v2-export，再挂载 v2-proxy）
│   ├── routes/
│   │   ├── v2-export.js               # GET /api/v2/research/jobs/:jobId/export?format=md|docx|latex|bibtex
│   │   ├── v2-proxy.js                # /api/v2/* SSE 与 Multipart 流式反向代理
│   │   └── auth.js, settings.js, crawl.js, innovation.js, paper-compass.js, paper-writing.js, reference.js
│   └── services/                      # V1 业务服务 + document-format.js（复用 docx/LaTeX 导出）
├── ai_service/                        # V2 Python FastAPI + LangGraph 科研引擎
│   ├── model_server.py                # GPU 0 Qwen3-Embedding-4B + Qwen3-Reranker-4B 推理服务
│   ├── app/
│   │   ├── main.py, config.py, db.py, deps.py, models.py
│   │   ├── routers/{health,projects,jobs,evidence}.py
│   │   ├── sources/academic.py        # arXiv + OpenAlex + Crossref + SSRF 防护 PDF 下载
│   │   ├── retrieval/                 # pdf_parser, splitter, tokenizer, clients, indexer, searcher
│   │   ├── workflow/                  # llm, state, prompts, graph, runner
│   │   ├── evidence/verifier.py       # Layer 1 元数据核验 + Layer 2 Claim-Evidence NLI 核验
│   │   └── eval/                      # models, runner, report_html, cli
│   ├── eval_data/benchmark_v1.json    # 16 题固定竞赛评测集（含 3 题不可答拒答题）
│   └── tests/                         # 14 项端到端与模块级自动化测试
├── client/                            # React 前端（DeepResearchWorkbench, LibraryPage, V1 页面）
└── docs/
    ├── project-intro.md               # 本文档
    └── competition-evidence/          # 竞赛实测评测目录、门禁对比与离线 HTML 报告
```

## 4. 实际 API 端点一览

### V2 深度调研与文献证据接口（经 Express `/api/v2/*` 鉴权透传）

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| GET | `/api/v2/health` | AI 微服务健康状态与模型配置 |
| POST / GET | `/api/v2/projects` | 创建 / 列出用户项目文献空间 |
| POST / GET | `/api/v2/projects/:id/papers` | 上传 PDF（PyMuPDF 双栏解析 + Parent-Child 入库）/ 列出文献 |
| POST | `/api/v2/projects/:id/search` | 项目内混合检索（FTS5 + Dense + RRF + Reranker） |
| POST / GET | `/api/v2/research/jobs` | 发起深度调研任务 / 列出历史任务（支持回放） |
| GET | `/api/v2/research/jobs/:id` | 查询任务状态与阶段 |
| GET | `/api/v2/research/jobs/:id/events` | SSE 实时事件流（支持 `Last-Event-ID` 断线重连） |
| POST | `/api/v2/research/jobs/:id/cancel` | 协同取消运行中任务 |
| GET | `/api/v2/research/jobs/:id/artifacts` | 获取报告、文献矩阵、BibTeX、证据列表、核验论断与执行追踪 |
| GET | `/api/v2/research/jobs/:id/export?format=` | 导出 `md` / `docx` / `latex` (.zip) / `bibtex` (.bib) |
| GET | `/api/v2/evidence/:evidenceId` | 证据溯源抽屉详情（含页码、章节、字符偏移、原文高亮与核验状态） |

### V1 兼容接口
- 认证与配置：`/api/auth/{login,register,logout,me}`、`/api/settings/llm`
- 科研工具：`/api/crawl/*`、`/api/innovation/analyze`、`/api/paper-compass/analyze`、`/api/paper-writing/*`、`/api/reference/*`

## 5. V1 基线安全与缺陷修复记录（Day 1）
- 修复 `AgentExecutor.js` 正则字段错误及非法 `\Z` 锚点；
- 修复 `innovation.js` 将 PDF 文本误作路径传入 `referenceFiles` 的问题；
- 为 `paper-compass.js` 增加 `memoryPath` 目录越界校验；
- 为 `llm.js` 关闭伪造 `web_search` 桩函数、为网络拉取加入内网 IP/SSRF 拦截与 15s 超时及工具递归深度上限（`MAX_TOOL_DEPTH=5`）；
- 修复 `reference.js` 在每条文献上重复挂载整份格式化报告的冗余输出。
