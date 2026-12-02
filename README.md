# 研途 ResearchPilot 2.0

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![LangGraph](https://img.shields.io/badge/Workflow-LangGraph%20%2B%20FastAPI-009688)](https://github.com/langchain-ai/langgraph)
[![Frontend](https://img.shields.io/badge/Frontend-React%20%2B%20Vite-61DAFB?logo=react&logoColor=black)](https://react.dev/)

研途帮助做开题、写综述和准备组会的学生与研究者回答一个核心问题：**“这条结论出自哪篇论文，原文真的支持它吗？”** 输入研究问题或上传论文 PDF，研途会自动检索、整理方法差异，并为每条结论附上可点击的引文，让你直接核对原文摘录、物理页码和实验条件，再决定将哪条证据写入草稿。

[快速开始](#快速开始) · [核心功能](#核心功能) · [工作原理与架构](#工作原理与系统架构) · [实测效果与已知局限](#实测效果与已知局限) · [开发与复现](#开发与复现) · [完整演示视频（77s）](docs/demo/researchpilot_demo_1080p.mp4)

![研途工作台界面](docs/competition-evidence/sprint-v2/workbench-1024.png)

## 核心功能

| 你手头的任务 | 从哪里开始 | 能带走什么 |
| --- | --- | --- |
| 有研究问题，准备开题 | 在「深度调研」输入问题，或选用「比较方法」等模板；直接点「开始调研」，需要调整方向时先点「先确认子问题」 | 带可点击引文的调研报告、文献对比矩阵、逐条论断的核验审计结果 |
| 有论文，想核对一个实验数字 | 在「智能文献库」新建或选中项目，上传可选中文字的 PDF，输入关键词后点「混合检索」 | 含原文摘录与物理页码的证据卡，可直跳 PDF 对应页、保存摘录或加入草稿 |
| 想比较几篇论文、决定复现哪篇 | 在「找论文」收藏到同一项目，或自行上传 PDF；勾选论文后点「比较所选」，需要核对实验设置时打开「实验复现清单」 | 可导出的比较矩阵，以及带出处的数据集、基线、指标与待补材料清单 |
| 写 Related Work、准备组会 | 在证据卡点「加入写作草稿」，到「论文写作」继续编辑与自查；做组会时在研究记录中勾选材料并打开「组会提纲与幻灯片」 | 带来源映射的草稿、可编辑的 6 页 PPTX 与演讲备注；调研报告支持 Word、Markdown、LaTeX ZIP 和 BibTeX 导出 |

- **内置教学样本**：仓库自带一份两页教学 PDF（[retrieval-note.pdf](client/public/examples/retrieval-note.pdf)），建好项目上传后搜索 `original phrase`，可直接体验跳转第 2 页核对英文原句。扫描版 PDF 需先进行 OCR；仅有摘要的检索结果会显式标注为「摘要级证据」。
- **引文排版与扩展工具**：参考文献排版基于 Citation.js 与 [CSL 样式库](https://github.com/citation-style-language/styles)，支持 GB/T 7714—2025 顺序编码与 IEEE 样式（元数据缺项时提示复核）。项目另保留论文先修罗盘、多 PDF 创新点分析、写作润色与参考文献核验等模块。

<details>
<summary>查看报告与拒答界面截图</summary>

**带可点击引文与逐条核验的调研报告（Self-RAG vs CRAG）：**

![带引文的调研报告示例](docs/competition-evidence/sprint-v2/report-positive.png)

**证据相关性不足时的显式拒答与检索诊断：**

![证据不足拒答示例](docs/competition-evidence/sprint-v2/report-abstention.png)

更多逐屏说明见 [图文操作与截图指南](docs/competition-evidence/sprint-v2/录屏脚本.md)。

</details>

## 快速开始

### 环境要求

- **操作系统**：Linux / macOS（Windows 建议使用 WSL2，启动脚本基于 Bash）
- **运行时与工具**：Node.js 22+、npm、Python 3.12、`uv`
- **网络**：首次安装依赖需要联网

### 1. 克隆并安装依赖

```bash
git clone https://github.com/jijigood/academic_helper2.git
cd academic_helper2

npm ci
npm --prefix client ci
npm --prefix client run build
(cd ai_service && uv sync --frozen --python 3.12)
test -f .env || cp .env.example .env
```

### 2. 选择运行模式

#### 模式 A：普通笔记本（OpenAI 兼容 API，无需本地 GPU）

编辑根目录 `.env`（参考 [.env.example](.env.example)），填写：

- `LLM_API_BASE_URL`：兼容 OpenAI 格式的服务地址（包含路径，如 `/v1`）
- `LLM_API_KEY`：API 密钥
- `LLM_MODEL`：服务端提供的模型名称

单模型部署时，将 `VERIFIER_LLM_API_BASE_URL`、`VERIFIER_LLM_API_KEY`、`VERIFIER_LLM_MODEL` 留空，核验阶段会自动复用主模型。

> [!NOTE]
> 使用远程 API 时，参与生成或核验的文献材料会发送至所配置的服务端。

启动服务：

```bash
./scripts/start_profile.sh laptop
```

- 打开工作台：`http://127.0.0.1:3001`（默认可在登录页自行注册；如需预设初始账号，请在首次启动空数据库前设置 `INITIAL_USERNAME` 与 `INITIAL_PASSWORD`）
- 检查健康状态：`http://127.0.0.1:8001/health`，笔记本模式使用 SQLite FTS5 关键词检索，正常应返回 `status: ok`、`retrieval_mode: sparse`

#### 模式 B：实验室私有离线部署（本地 GPU + 混合检索）

需要预先准备本地多卡大显存 GPU 环境、模型权重、CUDA 以及包含 vLLM、PyTorch、Transformers 的 Python 环境。在启动终端导出 `CUDA_VENV`、`LLM_MODEL_PATH`、`VERIFIER_MODEL_PATH`、`EMBEDDING_MODEL_PATH`、`RERANKER_MODEL_PATH`，并在 `.env` 中将各模型服务地址指向本机回环 IP、模型名与 [模型启动脚本](scripts/start_local_models.sh) 对齐：

```bash
HF_HUB_OFFLINE=1 ./scripts/start_local_models.sh
./scripts/start_profile.sh private
```

服务就绪后，`http://127.0.0.1:8001/health` 应返回 `retrieval_mode: hybrid` 与 `offline: true`。私有模式仅检索项目内材料，关闭外部学术检索与在线 DOI 查询；如需实验室本地模型配合联网学术检索，可使用 [scripts/start_all.sh](scripts/start_all.sh)。两种 profile 均可通过 `Ctrl+C` 停止网关与科研服务，独立拉起的模型进程由部署者自行管理。

#### 可选：公网分享与远程访问

如需将本机实例临时分享给团队成员或外部用户访问，可通过命名 Cloudflare Tunnel 映射网关，并在 `.env` 中开启 `PUBLIC_DEMO=1` 与 `REGISTER_INVITE_CODE` 控制注册权限。详细步骤见 [公网分享部署指南](docs/cloudflare-demo.md)。

### 3. 三分钟上手体验（无需注册或调用模型）

完成上述启动并打开 `http://127.0.0.1:3001` 后，在登录页即可体验内置历史回放（移动端向下滚动至「体验历史报告」）：

1. 点击 **「看一份有证据的报告」**，打开 Self-RAG 与 CRAG 的历史对比报告。
2. 点击报告顶部的 **`[E02]`**，在证据抽屉中查看论文标题、「全文 · 第 3 页」与英文摘录，对照 *uses reflection tokens to decide the need for retrieval* 核验论断；「公开文献来源」可直达论文页面。
3. 点击 **「返回引文」→「返回登录页」→「看系统何时拒答」**，查看面对虚构协议吞吐量提问时，系统如何展示候选证据并拒绝编造数字。

如需亲自体验 PDF 原文定位，登录工作台后选择「动手示例」第 3 步，点击 `[E03]` 即可跳转到教学 PDF 第 2 页。

### 常见问题

- **「上传 PDF 论文」按钮是灰色的**：在「智能文献库」先新建项目，或从顶部「当前项目」下拉框选中已有项目后再上传。
- **启动时提示端口已被占用**：可指定新端口启动独立实例，例如 `PORT=3101 AI_SERVICE_PORT=8101 ./scripts/start_profile.sh laptop`，随后访问 `http://127.0.0.1:3101`（数据路径仍沿用当前配置）。
- **能看历史回放，但实时调研失败**：历史回放读取随前端打包的静态数据；实时任务依赖科研服务与可用模型。请先检查 `http://127.0.0.1:8001/health`，再核对 `.env` 中的模型地址、密钥和模型名（私有部署模型日志位于 `logs/`）。

## 工作原理与系统架构

提交研究问题后，LangGraph 工作流负责子问题规划、多源论文检索与原文证据提取。系统按**相关性（0.35）**、**子问题覆盖率（0.40）**与**证据可信度（0.25）**计算充分度 `S(t)`，据此触发反思补搜、生成报告或因证据不足而拒答。报告生成后，系统分两层核验文献元数据标识与“原文能否支撑当前论断”，并通过 SSE 向工作台推送实时进度（支持断线续接）。详细接口与状态流见 [架构、流程与接口说明](docs/project-intro.md)。

![证据回溯工作流](docs/competition-evidence/sprint-v2/workflow.png)

![系统架构图](docs/competition-evidence/sprint-v2/architecture.png)

| 层次 | 技术实现 | 核心职责 |
| --- | --- | --- |
| 工作台与业务网关 | React、Vite、Express（网关默认 `3001`，Vite 开发端口 `5173`） | 鉴权、项目管理、报告回放、PDF 引文定位与多格式导出；账号与会话存于 `data/app.db` |
| 科研服务 | FastAPI、LangGraph、PyMuPDF、SQLite（默认 `8001`） | 编排深度调研、双栏 PDF 解析、记录证据与页码/字符偏移；科研库为 `data/research_v2.db` |
| 生成与异构核验 | 任意 OpenAI 兼容模型；实验室参考配置为 `Qwen3.5-122B-A10B`（`8008`）与独立裁判 `Qwen3-30B-A3B-Instruct-2507`（`8010`） | 生成候选论断；独立核对原句、实验条件、基线指标与适用场景边界 |
| 原文检索 | SQLite FTS5；实验室配置另接 `Qwen3-Embedding-4B` 与 `Qwen3-Reranker-4B`（`8009`） | 关键词检索、向量召回与精排，保留文件、物理页码、章节与字符位置 |

## 实测效果与已知局限

以下数据均来自归档实验记录。引用是否真正支持某一实验数值或结论，仍建议结合原句复核——例如在历史测试中，生成模型曾误用 Kubernetes 文档问答实验去支撑 6G 网络运维结论，经独立裁判模型复核后成功标出了场景不匹配（详见 [案例与原文对照](docs/competition-evidence/sprint-v2/案例与实测.md)）。

| 评测项 | 实测结果与实验口径 |
| --- | --- |
| 固定 16 题基准（Run 4） | 本地多卡 GPU 私有部署、单任务并发、单题预算 240s：16/16 完成，16/16 作答/拒答判断正确；中位耗时 135.1s，P95 224.0s。在 13 份未拒答报告中，引文元数据有效率 100%，论断支持率 73.91%，子问题覆盖率 84.62%。 |
| 跨学科扩展 24 题 | 原始运行中 18 题生成报告，作答/拒答判断正确 6/24；末段 3 题遭遇模型连接错误，题目跨度与服务稳定性均影响了最终表现。 |
| 大体积 PDF 入库与检索 | 单份 125 页、7.22 MB 的 PDF 入库耗时 42.469s；入库后 5 次混合检索中位耗时 0.652s。 |

评测原始记录：[评测执行记录](docs/competition-evidence/sprint-v3/执行记录.md) · [逐题对照 HTML 报告](docs/competition-evidence/eval_comparison.html)（GitHub 网页端仅显示源码，请克隆后在本地浏览器打开）

### 已知局限与待改进项

- **核验精度与时延**：固定 16 题基准上的论断支持率（73.91%）、子问题覆盖率（84.62%）和 P95 耗时（224.0s）仍有较大优化空间。
- **跨领域泛化与容错**：在跨学科开放题上的拒答校准及外部/本地模型异常重连机制仍待加强。
- **扫描版文档**：当前依赖 PDF 内嵌文本层（PyMuPDF），扫描版论文需先经外部 OCR 处理。
- **用户实证**：目前已有 [真人对照试用方案](docs/competition-evidence/sprint-v3/真人对照试用.md)，但尚未积累真实用户对照数据（当前记录参与者 0 人），欢迎试用并提交 Issue 反馈体验。

## 开发与复现

### 目录结构

```text
.
├── client/        # React + Vite 前端工作台（含内置示例与静态回放）
├── server/        # Express 业务网关、用户鉴权与导出接口
├── ai_service/    # FastAPI + LangGraph 科研工作流、PDF 解析、检索与评测 CLI
├── scripts/       # laptop / private / 本地模型启动脚本
└── docs/          # 架构说明、公网部署指南与评测归档
```

### 构建与测试

安装依赖后，从仓库根目录运行：

```bash
npm --prefix client run build
(cd ai_service && .venv/bin/ruff check app tests && .venv/bin/pytest -q)
```

### 复跑固定 16 题评测

需先启动可用的生成、检索与核验服务。以下命令以单并发复现 Run 4 配置，每次运行会创建新的归档目录保存数据集哈希、模型配置与逐题结果：

```bash
(cd ai_service && .venv/bin/python -m app.eval.cli run \
  --group Ours_full \
  --eval-set eval_data/benchmark_v1.json \
  --out ../docs/competition-evidence/eval_runs \
  --concurrency 1)
```

相关文件：[固定评测题集](ai_service/eval_data/benchmark_v1.json) · [Run 4 配置清单](docs/competition-evidence/eval_runs/20261130-152925-Ours_full-37d363/manifest.json) · [完整评测归档目录](docs/competition-evidence/)

## 项目背景与许可证

- **项目起源**：本项目最初作为 2026 年中山大学「逸仙智创杯」智能体开发竞赛科研赛道作品开发，相关归档材料见 [作品申报书](docs/competition-evidence/sprint-v2/作品申报书.md) 与 [docs/competition-evidence/](docs/competition-evidence/)。
- **许可证**：当前暂未指定开源许可证（待补充 `LICENSE` 文件）；如需分发或二次开发，请先通过 Issue 联系维护者。
