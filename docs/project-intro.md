# AI 学术助手 (Academic Helper)

## 项目简介

基于 Node.js 的网页端 AI 学术助手，提供文献调研、创新点分析、知识库问答、参考文献确认四大核心功能。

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
│   ├── research-report.md    # 调研报告生成
│   ├── precise-research.md   # 精确调研报告
│   ├── innovation-points.md  # 创新点分析
│   ├── rag-qa.md             # RAG 问答
│   └── reference-check.md    # 参考文献确认
├── server/                   # Express 后端
│   ├── index.js              # 服务入口
│   ├── config/index.js       # 统一配置
│   ├── routes/               # API 路由
│   │   ├── crawl.js          # /api/crawl/*
│   │   ├── innovation.js     # /api/innovation/*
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
│   │   ├── pages/            # 四个功能页面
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

### 2. 创新点分析 (`/api/innovation`)
- 上传参考文献 PDF → 提取文本 → LLM 分析创新方向
- 从方法、应用、理论、数据四个维度给出建议

### 3. 知识库问答 (`/api/rag`)
- **建库**：上传 PDF → 文本分块 → Embedding → 存入 LanceDB
- **问答**：用户提问 → 向量检索 Top-K → LLM 基于检索结果回答
- 支持多知识库集合管理

### 4. 参考文献确认 (`/api/reference`)
- 手动输入或从 PDF 自动提取参考文献
- 通过 Google Scholar 镜像站 (scholar.lanfanshu.cn) 逐条验证
- 返回验证状态 + 标准引用格式（GB/T 7714、BibTeX）

### 5. 通用功能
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
| POST | `/api/rag/upload` | 上传文档到知识库 |
| POST | `/api/rag/ask` | 知识库问答 |
| GET | `/api/rag/collections` | 列出知识库集合 |
| DELETE | `/api/rag/collections/:name` | 删除知识库集合 |
| POST | `/api/reference/check` | 验证参考文献列表 |
| POST | `/api/reference/check-pdf` | 从 PDF 提取并验证参考文献 |
| GET | `/api/health` | 健康检查 |

## 更新日志

- **v1.0.0** (2026-03-29)：初始版本，包含四大核心功能模块
- **v1.1.0** (2026-03-30)：
  - 文献调研增加时间范围筛选
  - 新增精确调研模式（关键词 + 应用场景 + 研究目标）
  - 所有生成内容支持下载为文件
  - 支持局域网访问（HOST=0.0.0.0）
