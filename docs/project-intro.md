# AI 学术助手 (Academic Helper)

## 项目简介

基于 Node.js 的网页端 AI 学术助手，提供文献调研、创新点分析、论文写作（写作助手/论文评审/写作润色）、知识库问答、参考文献确认、论文先修罗盘六大核心功能。集成了 academic-research-skills 和 research-writing-skill 两套专业学术 Skill 体系。

## 技术栈

| 层 | 技术 |
|---|---|
| 后端 | Node.js + Express |
| 前端 | React 18 + Vite + TailwindCSS |
| LLM | 兼容 OpenAI 格式的自定义 API |
| Embedding | 独立配置的 Embedding API |
| 向量数据库 | LanceDB（本地） |
| PDF 解析 | pdf-parse |
| 爬虫 | axios + cheerio + xml2js |

## 目录结构

```
academic_helper/
├── .env.example              # 环境变量模板（复制为 .env 使用）
├── .gitignore
├── package.json              # 后端依赖与脚本
├── docs/
│   └── project-intro.md      # 本文档
├── skills/                   # Prompt 模板（md 格式）
│   ├── research-report.md    # 调研报告生成（融合 deep-research 方法论）
│   ├── precise-research.md   # 精确调研报告（融合 FINER + CER 论证链）
│   ├── innovation-points.md  # 创新点分析（融合 argument_builder 框架）
│   ├── paper-writing-guide.md # 论文写作助手
│   ├── paper-review-guide.md  # 论文评审
│   ├── writing-polish-guide.md # 写作润色/去AI化
│   ├── rag-qa.md             # RAG 问答
│   ├── reference-check.md    # 参考文献确认
│   ├── academic-research-skills-main/  # 学术研究 Skill 体系（完整保留）
│   ├── research-writing-skill-main/    # 科研写作 Skill 体系（完整保留）
│   └── paper-compass/        # 论文先修罗盘 Skill（完整保留）
├── server/                   # Express 后端
│   ├── index.js              # 服务入口
│   ├── config/index.js       # 统一配置
│   ├── routes/               # API 路由
│   │   ├── crawl.js          # /api/crawl/*
│   │   ├── innovation.js     # /api/innovation/* (创新点分析)
│   │   ├── paper-compass.js  # /api/paper-compass/* (论文先修罗盘)
│   │   ├── paper-writing.js  # /api/paper-writing/*
│   │   ├── rag.js            # /api/rag/*
│   │   └── reference.js      # /api/reference/*
│   ├── services/             # 业务逻辑
│   │   ├── crawlers/         # 爬虫模块
│   │   │   ├── arxiv.js
│   │   │   ├── google-scholar.js
│   │   │   └── ieee.js
│   │   ├── llm.js            # LLM 调用封装
│   │   ├── embedding.js      # Embedding 调用封装
│   │   ├── pdf-parser.js     # PDF 解析 + 分块
│   │   ├── vector-db.js      # LanceDB 向量数据库
│   │   ├── innovation.js     # 创新点分析
│   │   ├── paper-writing.js  # 论文写作服务（写作助手/评审/润色）
│   │   ├── paper-compass.js  # 论文先修罗盘
│   │   └── reference-checker.js  # 参考文献校验
│   ├── utils/
│   │   ├── logger.js         # Winston 日志
│   │   └── prompt-loader.js  # Prompt 文件加载器
│   └── middleware/
│       └── upload.js         # Multer 文件上传
├── client/                   # React 前端
│   ├── package.json
│   ├── vite.config.js
│   ├── src/
│   │   ├── App.jsx           # 路由 + 侧边栏布局
│   │   ├── pages/            # 五个功能页面
│   │   ├── components/       # 通用组件
│   │   ├── utils/download.js # Markdown/文本下载工具
│   │   └── services/api.js   # 前端 API 封装
│   └── ...
└── data/                     # 运行时数据（gitignored）
    ├── uploads/              # 上传的 PDF
    └── vector-store/         # LanceDB 存储
```

## 功能模块

### 1. 文献调研 (`/api/crawl`)
- **搜索**：支持 Arxiv API、Google Scholar 镜像站、IEEE Xplore 多源并行检索
- **时间范围筛选**：支持按年份范围过滤论文
- **报告生成**：检索结果经 LLM 生成结构化调研报告
- **精确调研**：提供关键词 + 应用场景 + 研究目标，每源仅检索 5 篇高相关论文生成深度报告

### 2. 论文分析 (`/api/paper-analysis`)
#### 创新点分析
- 上传参考文献 PDF → 提取文本 → LLM 分析创新方向
- 从方法、应用、理论、数据四个维度给出建议
- 融合 Claim-Evidence-Reasoning 论证链分析

#### 论文先修罗盘
- 输入 arXiv ID/链接 或上传 PDF，生成论文阅读前的先修知识路径
- 自动识别论文的核心概念、方法和实验细节
- 支持用户 memory.md 个性化（标记已掌握/熟悉/基础/未知概念）
- 输出包含：必学先修知识、桥接知识、学习资源推荐、30分钟快速起步

### 3. 论文写作 (`/api/paper-writing`)
**写作助手**：输入论文类型/学科/题目/研究方法 → 生成论文大纲、章节写作建议、论证框架、去AI化要点
**论文评审**：上传论文 PDF → 5维度量化评分(0-100) + 逐节审查 + 修改路线图
**写作润色**：粘贴文本 → AI痕迹检测 + 学术润色 + 修改对照表

### 4. 知识库问答 (`/api/rag`)
- **建库**：上传 PDF → 文本分块 → Embedding → 存入 LanceDB
- **问答**：用户提问 → 向量检索 Top-K → LLM 基于检索结果回答
- 支持多知识库集合管理

### 5. 参考文献确认 (`/api/reference`)
- 手动输入或从 PDF 自动提取参考文献
- 通过 Google Scholar 镜像站 (scholar.lanfanshu.cn) 逐条验证
- 返回验证状态 + 标准引用格式（GB/T 7714、BibTeX）

### 6. 论文先修罗盘 (`/api/paper-compass`)
- 输入 arXiv ID/链接/PDF，生成论文阅读前的先修知识路径
- 自动识别论文的核心概念、方法和实验细节
- 提供按依赖排序的学习顺序（基础→桥接→论文特有）
- 支持用户 memory.md 个性化（标记已掌握/熟悉/基础/未知概念）
- 输出包含：必学先修知识、桥接知识、学习资源推荐、30分钟快速起步

### 7. 通用功能
- **下载功能**：所有生成的调研报告、创新点分析、知识库回答、参考文献验证结果均可下载为 Markdown/文本文件
- **局域网访问**：服务器绑定 `0.0.0.0`，同一局域网内的设备可通过 IP 地址访问

## 快速开始

```bash
# 1. 安装依赖
npm run install:all

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env 填入 API 配置

# 3. 启动开发服务器（前后端同时）
npm run dev
```

## API 端点一览

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/crawl/search` | 多源论文搜索（支持时间范围） |
| POST | `/api/crawl/report` | 生成调研报告（支持时间范围） |
| POST | `/api/crawl/precise-report` | 精确调研报告 |
| POST | `/api/innovation/analyze` | 创新点分析（上传 PDF） |
| POST | `/api/paper-compass/analyze` | 论文先修罗盘（arXiv ID/链接/PDF） |
| POST | `/api/paper-writing/plan` | 论文写作规划 |
| POST | `/api/paper-writing/review` | 论文评审（上传 PDF） |
| POST | `/api/paper-writing/polish` | 写作润色/去AI化 |
| POST | `/api/rag/upload` | 上传文档到知识库 |
| POST | `/api/rag/ask` | 知识库问答 |
| GET | `/api/rag/collections` | 列出知识库集合 |
| DELETE | `/api/rag/collections/:name` | 删除知识库集合 |
| POST | `/api/reference/check` | 验证参考文献列表 |
| POST | `/api/reference/check-pdf` | 从 PDF 提取并验证参考文献 |
| POST | `/api/paper-compass/analyze` | 生成论文先修罗盘 |
| GET | `/api/health` | 健康检查 |

## 更新日志

- **v1.0.0** (2026-03-29)：初始版本，包含四大核心功能模块
- **v1.1.0** (2026-03-30)：
  - 文献调研增加时间范围筛选
  - 新增精确调研模式（关键词 + 应用场景 + 研究目标）
  - 所有生成内容支持下载为文件
  - 支持局域网访问（HOST=0.0.0.0）
- **v1.2.0** (2026-03-31)：
  - 集成 academic-research-skills-main，强化文献调研和创新点分析的方法论
  - 集成 research-writing-skill-main，新增「论文写作」模块（写作助手/论文评审/写作润色）
  - 文献调研报告融入 Deep Research 6阶段方法论（研究问题界定、来源可信度评估、Gap Analysis）
  - 创新点分析融入 Claim-Evidence-Reasoning 论证链框架
  - 论文写作助手支持 7 种论文类型 × 18 个学科领域
  - 论文评审支持 5 维度量化评分（原创性/方法/证据/论证/写作）
  - 写作润色支持去AI化检测（25个AI高频词 + 结构模式检测）
- **v1.3.0** (2026-04-13)：
  - 新增论文先修罗盘功能（paper-compass）
  - 输入 arXiv ID/链接/PDF，自动生成先修知识学习路径
  - 支持用户 memory.md 个性化定制学习路径
  - 支持中英文输出

## Skill 体系说明

本项目集成了两套专业学术 Skill：

### academic-research-skills-main
- **deep-research**：13-agent 深度研究流程，用于强化调研报告质量
- **academic-paper**：12-agent 论文写作流程，提供论证构建（CER）、结构设计等方法论
- **academic-paper-reviewer**：7-agent 多视角评审，提供量化评分框架
- 原始文件完整保留在 `skills/academic-research-skills-main/`

### research-writing-skill-main
- **brainstorming-research**：7轮对话式头脑风暴
- **writing-core**：去AI化写作规范
- **peer-review**：投稿前自审检查
- **writing-humanities/medical/law**：学科专业化写作模块
- 原始文件完整保留在 `skills/research-writing-skill-main/`

### paper-compass
- **user_invocable**: true，可作为斜杠命令直接调用
- **输入**：arXiv ID/链接/本地 PDF
- **输出**：先修知识学习路径报告
- **特色**：证据锚点、难度星级、memory.md 个性化、多源资源推荐
- 原始文件完整保留在 `skills/paper-compass/`
