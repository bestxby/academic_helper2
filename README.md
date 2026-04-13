# Academic Helper (学术助手)

An AI-powered academic assistant web application built with Node.js + Express backend and React + Vite + TailwindCSS frontend.

## Features

- **Literature Survey** — Multi-source search (arXiv, Google Scholar, IEEE) with structured report generation
- **Innovation Analysis** — Upload reference papers to analyze research innovation directions
- **Paper Reading Compass** — Generate prerequisite learning paths from arXiv ID/URL/PDF
- **Paper Writing Assistant** — Outline planning, paper review, and AI-detector-aware polishing
- **RAG Q&A** — Build local knowledge base from PDFs and chat with retrieved context
- **Reference Verification** — Validate reference lists via Google Scholar mirror

## Tech Stack

| Layer | Technology |
|-------|------------|
| Backend | Node.js + Express |
| Frontend | React 18 + Vite + TailwindCSS |
| LLM | OpenAI-compatible API |
| Vector DB | LanceDB (local) |
| PDF Parsing | pdf-parse |

## Quick Start

```bash
# 1. Install dependencies
npm run install:all

# 2. Configure environment variables
cp .env.example .env
# Edit .env with your API keys

# 3. Start development servers (backend + frontend concurrently)
npm run dev
```

After startup:
- Frontend: http://localhost:5173
- Backend API: http://localhost:3000

To start backend or frontend separately:
```bash
npm run dev:server   # Backend only (port 3000)
npm run dev:client  # Frontend only (port 5173)
```

## Project Structure

```
academic_helper/
├── server/               # Express backend
│   ├── index.js          # Entry point
│   ├── routes/           # API routes
│   └── services/         # Business logic
├── client/               # React frontend
│   └── src/
│       ├── pages/        # Feature pages
│       └── services/     # API client
├── skills/               # Prompt templates
└── data/                 # Runtime data (uploads, vector store)
```

---

# 学术助手 (Academic Helper)

基于 Node.js + Express 后端和 React + Vite + TailwindCSS 前端的 AI 学术助手网页应用。

## 功能模块

- **文献调研** — 多源检索（arXiv、Google Scholar、IEEE）并生成结构化调研报告
- **创新点分析** — 上传参考文献 PDF，分析研究创新方向
- **论文先修罗盘** — 从 arXiv ID/链接/PDF 生成先修知识学习路径
- **论文写作助手** — 大纲规划、论文评审、AI痕迹感知的润色
- **知识库问答** — 上传 PDF 构建本地知识库，基于检索结果问答
- **参考文献确认** — 通过 Google Scholar 镜像站验证参考文献

## 技术栈

| 层级 | 技术 |
|------|------|
| 后端 | Node.js + Express |
| 前端 | React 18 + Vite + TailwindCSS |
| LLM | 兼容 OpenAI 格式的自定义 API |
| 向量数据库 | LanceDB（本地） |
| PDF 解析 | pdf-parse |

## 快速开始

```bash
# 1. 安装依赖
npm run install:all

# 2. 配置环境变量
cp .env.example .env
# 编辑 .env 填入 API 配置

# 3. 启动开发服务器（前后端同时运行）
npm run dev
```

启动后：
- 前端：http://localhost:5173
- 后端 API：http://localhost:3000

单独启动：
```bash
npm run dev:server   # 仅后端（端口 3000）
npm run dev:client   # 仅前端（端口 5173）
```

## 项目结构

```
academic_helper/
├── server/               # Express 后端
│   ├── index.js          # 入口文件
│   ├── routes/           # API 路由
│   └── services/         # 业务逻辑
├── client/               # React 前端
│   └── src/
│       ├── pages/        # 功能页面
│       └── services/      # API 封装
├── skills/               # Prompt 模板
└── data/                 # 运行时数据（上传文件、向量库）
```
