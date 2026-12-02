import { runtimeEstimate, runtimeHardware } from '../utils/runtimeEstimate';
import { useEffect, useRef, useState } from 'react';
import {
  Search,
  Database,
  ShieldCheck,
  FileEdit,
  ArrowRight,
  BookOpen,
  HelpCircle,
  CheckCircle2,
  PlayCircle,
  X,
  ZoomIn,
} from 'lucide-react';

const CAPABILITIES = [
  {
    icon: Search,
    title: '多源深度文献调研',
    desc: '输入研究问题后自动拆解子问题，并联检 arXiv、OpenAlex 与项目自有 PDF，按充分度 S(t) 自主触发多轮反思补搜。',
    output: '输出：带 [E01] 引文角标的结构化调研报告 + 文献比较矩阵',
  },
  {
    icon: Database,
    title: '自有 PDF 原文混合检索',
    desc: 'PyMuPDF 双栏阅读序解析与 Parent-Child 分片，结合 FTS5 关键词、Qwen3-Embedding-4B 向量检索与 Qwen3-Reranker-4B 精排。',
    output: '输出：精确到页码、章节与字符偏移的原文证据卡片',
  },
  {
    icon: ShieldCheck,
    title: '异构双层可信核验',
    desc: 'Layer 1 核查 DOI / arXiv / Crossref 元数据；Layer 2 由独立裁判模型逐条核对论断的实验条件、基线、指标与适用场景边界。',
    output: '输出：核验审计表（越界引文显式标示、无依据自动拒答）',
  },
  {
    icon: FileEdit,
    title: '证据入稿与多格式导出',
    desc: '从报告、矩阵或摘录一键「加入写作草稿」，支持对照润色逐项采纳（数值/因果改动提醒）与研究笔记跨周续写。',
    output: '输出：Word (.docx) / LaTeX (.zip) / Markdown / BibTeX',
  },
];

const WORKFLOW_STEPS = [
  { num: '1', title: '提问并定范围', detail: '选择模式、年份与论文范围，可先确认子问题' },
  { num: '2', title: '多源检索与精读', detail: '检索 arXiv/OpenAlex 并下载或检索项目 PDF 全文' },
  { num: '3', title: 'S(t) 评估与反思', detail: '覆盖率/相关性不足时自动改写检索词补搜' },
  { num: '4', title: '矩阵梳理与写作', detail: '生成文献比较矩阵与四节结构化中文调研报告' },
  { num: '5', title: '双层可信核验', detail: '元数据核验 + 独立 Verifier 跨场景边界检查' },
  { num: '6', title: '原文溯源与导出', detail: '点 [E01] 直达 PDF 原页，一键入稿并导出成果' },
];

const DELIVERABLES = [
  '带 [E01] 原文依据角的中文深度调研报告（开篇先列已确认事实、关键缺口与建议精读篇目）',
  '支持筛选列、单元格定向补搜与 CSV 导出的多篇论文方法对比矩阵',
  '显式标示「完全支持 / 部分支持 / 冲突 / 证据不足」及适用边界的论断核验审计表',
  '一键导出 Word (.docx)、LaTeX 源码包 (.zip)、Markdown (.md) 与真实元数据 BibTeX (.bib)',
];

const SCREENSHOT_LESSONS = [
  {
    step: '第一步 · 发起调研并确认子问题范围',
    route: '左侧导航 → 深度调研',
    image: '/examples/screenshots/01-workbench-home.png',
    alt: '研途 ResearchPilot 深度调研工作台首页截图，展示研究问题输入框、快速示例标签、研究范围设置与开始调研按钮',
    actions: [
      '在顶部「当前项目」下拉框选定项目（不选则自动新建独立项目空间，跨页始终同步）。',
      '输入科研问题或点击「比较方法 / 梳理现状 / 核查实验结果」快捷模板，展开「研究范围」设置年份、最大补搜轮次（建议 1-2）和精读 PDF 上限。',
      '推荐先点击「先确认子问题」审阅或删改跑偏的子问题，再点击「开始调研」触发实时推理。',
    ],
    outcome: '系统按确认的子问题启动检索与 SSE 实时事件流，刷新页面也能从中断处续读而不重复扣费。',
  },
  {
    step: '第二步 · 阅读四节调研报告并一键导出',
    route: '深度调研 → 调研报告标签页',
    image: '/examples/screenshots/02-report-pipeline.png',
    alt: '深度调研完成后的报告界面截图，包含 13 条可点击证据按钮、四格式导出栏和分节综述正文',
    actions: [
      '报告顶部优先展示「已确认事实」「关键缺口」「建议优先精读篇目」，正文用 [E01]–[E13] 标注每一条结论来源。',
      '顶部「Markdown / Word / LaTeX ZIP / BibTeX」按钮随时可导出与核验修订后一致的终稿；BibTeX 均由真实 DOI/arXiv 元数据生成。',
      '下方的「任务进度 · 已完成」可展开查看 6 个节点实际状态（已执行 / 跳过 / 证据不足）与完整 SSE 事件时间线。',
    ],
    outcome: '几分钟内获得可直接用于开题、组会或论文 Related Work 的结构化底稿。',
  },
  {
    step: '第三步 · 点击正文引文 [E01]，直达原句与 PDF 页码',
    route: '点击正文或顶部任意 [E01] 按钮 → 右侧证据抽屉',
    image: '/examples/screenshots/03-evidence-drawer.png',
    alt: '点击正文引文后弹出的右侧证据溯源抽屉截图，展示 arXiv 已核验徽章、全文定位页码、Rerank 分数与原文命中片段',
    actions: [
      '用鼠标或键盘聚焦并点击正文中的任意 [E05] 按钮，右侧弹出「证据检查与动态决策」抽屉。',
      '核对顶部标签区分「全文 PDF 定位（含页码与字符偏移）」与「仅摘要级证据」，点击「打开 PDF 第 X 页」可携带鉴权直达原文档目标页。',
      '看到关键原句后可点击「保存摘录或批注」标记为方法/结果/局限，或直接「加入写作草稿」；按 Esc 或「关闭并返回原句」焦点精准回到原引用位置。',
    ],
    outcome: '每条结论 3 秒内查清原文出处，彻底避免“只看综述二手转述导致引用失真”。',
  },
  {
    step: '第四步 · 检查论断核验审计表与跨场景适用边界',
    route: '报告上方标签 → 「论断与核验表」 / 「文献矩阵」',
    image: '/examples/screenshots/04-verify-and-matrix.png',
    alt: '论断与核验表截图，显示引用元数据有效率 100%、核心论断支持率 100% 以及逐条论断置信度与核验说明',
    actions: [
      '切换「论断与核验表」，顶部卡片汇总引用元数据有效率、核心论断支持率以及需要留意的降级/冲突条数。',
      '若某个结论仅在 A 场景有实验却被外推到 B 场景，核验器会将其标为「部分支持」或「证据不足」，并保留修正前原句供你对照检查。',
      '切换到「文献矩阵」可自由勾选对比列、对缺失指标的单元格发起「所引论文内定向补搜」并导出 CSV 对比表。',
    ],
    outcome: '所有未证实或跨场景外推都会被显式标出，不会用全绿标记误导研究者。',
  },
  {
    step: '第五步 · 在智能文献库上传自有 PDF 并跨页精准定位',
    route: '左侧导航 → 智能文献库（或「找论文」批量收藏加入）',
    image: '/examples/screenshots/05-library-search.png',
    alt: '智能文献库混合检索结果截图，展示命中项目 PDF 第 11 页原文、Sparse/Dense/Rerank 耗时与打开 PDF 第 11 页按钮',
    actions: [
      '点击「上传 PDF 论文」导入团队自己的论文（单篇上限 30 MB），后台自动完成双栏重排与 FTS5 + Qwen3 向量双路索引。',
      '在检索框输入中英文研究问题，系统 1–2 秒返回按 Qwen3-Reranker-4B 精排的结果，标明命中页码（如 p.11）、章节与偏移量。',
      '勾选下方已入库文献里的 3 篇重点论文并点击「比较所选 3 篇」，即可跳回调研工作台只围绕这 3 篇生成方法对比报告。',
    ],
    outcome: '零网络环境下也能对本地文献库执行跨语言精准查句，并串通「找论文 → 选 3 篇 → 比较」流程。',
  },
  {
    step: '第六步 · 用带编号证据撰写相关工作、对照润色并导出',
    route: '左侧导航 → 论文写作 → 项目草稿标签页',
    image: '/examples/screenshots/06-writing-export.png',
    alt: '论文写作页面项目草稿截图，展示自动保存状态、对照润色、导出 Word/LaTeX 按钮以及关联的引用来源列表',
    actions: [
      '从报告、文献矩阵或摘录点「加入写作草稿」的句子会自动带顺序编号 [1]、[2] 汇总到「项目相关工作草稿」，切换页面或刷新均自动保存在浏览器中。',
      '点击「对照润色」后采用逐句差异对比（删除线/绿色新增），且当修改涉及数值、指标或因果词时自动提醒你复核原文。',
      '满意后点击「导出 Word」或「导出 LaTeX」，导出的文档会自动附带关联页码、DOI/arXiv 标识与来源版本。',
    ],
    outcome: '形成可随时中断恢复、引用来源清晰可控的科研写作终稿。',
  },
];

const FAQ_ITEMS = [
  {
    q: '「找论文」和「深度调研」分别什么时候用？',
    a: '当你还在广泛搜集某方向的候选论文、想按年份/相关性筛选并批量点击「纳入项目 / 稍后读 / 排除」时，先用「找论文」；当你已经明确研究问题或选定了 3 篇重点论文，希望产出对比矩阵、核验表和调研报告时，使用「深度调研」。',
  },
  {
    q: '怎样只针对我自己上传的 PDF 论文做比较和回答？',
    a: '先在顶部选择目标项目 → 进入「智能文献库」上传 PDF（或在「找论文」将候选文献纳入该项目）→ 回到「深度调研」展开「研究范围」勾选「只用本项目材料」，或在文献库勾选目标论文点击「比较所选 N 篇」。',
  },
  {
    q: '为什么有时会返回「证据不足（已拒答）」？这正常吗？',
    a: '这是系统的可信科研保护机制。当针对虚构术语、极偏门课题或严苛年份限制检索不到高相关文献（重排相关性 R 或充分度 S 低于可信阈值）时，系统会如实报告「已拒答」并展示诊断与检索词记录，绝不靠大模型记忆编造论文或实验数字。',
  },
  {
    q: '报告、矩阵与写作页面中的项目选择和草稿会互相串掉吗？',
    a: '不会。顶部栏统一管理当前选中的项目并在所有页面共享；写作草稿、矩阵批注和研究笔记全部按「当前登录账号 + 当前项目」隔离保存，退出账号或切换项目不会混用，也不用担心误操作丢失半段草稿。',
  },
  {
    q: '快检和深度调研要等多久？',
    a: '快检：' + runtimeEstimate('fast') + '。深度：' + runtimeEstimate('deep') + '。' + runtimeHardware,
  },
  {
    q: '深度调研中途关闭或刷新网页怎么办？',
    a: '后端任务已在独立引擎持久运行并实时写入事件流。重新打开对应任务（URL 含 ?job=xxx 或从左侧「任务历史」点选）即可通过 Last-Event-ID 断点续传最新进度，不会新建重复任务，也不会重复消耗模型推理。',
  },
];

export function WorkbenchOverview({ onStartTutorial, onOpenGuide }) {
  return (
    <section className="space-y-5 pt-2" aria-label="功能介绍与科研流程概览">
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              从提问到带引文终稿：系统能帮你完成什么？
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              专为科研选题调研、PDF 原文精读核对与 Related Work 撰写设计的全流程可信工作台
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenGuide?.('tutorial')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700"
            >
              <BookOpen className="w-3.5 h-3.5" />
              查看完整图文教程
            </button>
            <button
              type="button"
              onClick={onStartTutorial}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-50 hover:bg-blue-100 text-blue-700"
            >
              <PlayCircle className="w-3.5 h-3.5" />
              3 分钟动手示例
            </button>
          </div>
        </div>

        {/* 4 Core Capabilities */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {CAPABILITIES.map(({ icon: Icon, title, desc, output }) => (
            <div
              key={title}
              className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-2"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 font-semibold text-sm text-slate-800">
                  <Icon className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>{title}</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{desc}</p>
              </div>
              <p className="text-[11px] font-medium text-blue-700 bg-blue-50/90 px-2 py-1 rounded">
                {output}
              </p>
            </div>
          ))}
        </div>

        {/* 6-Step Research Pipeline */}
        <div className="pt-2 border-t border-slate-100 space-y-2">
          <div className="text-xs font-semibold text-slate-700">
            执行流程一览（点击「开始调研」后自动经历以下 6 个可追溯阶段）：
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {WORKFLOW_STEPS.map((st, idx) => (
              <div
                key={st.num}
                className="relative p-2.5 rounded-lg border border-slate-200 bg-white text-xs space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-blue-600 text-white text-[11px] font-bold">
                    {st.num}
                  </span>
                  {idx < WORKFLOW_STEPS.length - 1 && (
                    <ArrowRight className="w-3.5 h-3.5 text-slate-300 hidden lg:block" />
                  )}
                </div>
                <div className="font-semibold text-slate-800">{st.title}</div>
                <p className="text-[11px] text-slate-500 leading-snug">{st.detail}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Expected Deliverables */}
        <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-lg p-3.5 space-y-1.5">
          <div className="text-xs font-semibold text-emerald-900 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            完成后你将直接获得：
          </div>
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-xs text-emerald-900/90">
            {DELIVERABLES.map((item) => (
              <li key={item} className="flex items-start gap-1.5">
                <span className="text-emerald-600 font-bold">•</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

export function GuideModal({ close, onStartTutorial, initialTab = 'intro' }) {
  const [tab, setTab] = useState(initialTab);
  const [zoomImg, setZoomImg] = useState(null);
  const dialogRef = useRef(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (dlg && !dlg.open) dlg.showModal();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="guide-dialog"
      aria-label="产品介绍与图文使用教程"
      onCancel={(e) => {
        e.preventDefault();
        if (zoomImg) setZoomImg(null);
        else close();
      }}
    >
      {/* Sticky Header */}
      <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            研途 ResearchPilot 2.0 · 产品介绍与使用教程
          </h2>
          <p className="text-xs text-slate-500">
            所有示例截图均取自本地真实科研任务运行现场，教程本身不消耗模型额度
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-50 text-blue-700 hover:bg-blue-100"
            onClick={() => {
              close();
              onStartTutorial?.();
            }}
          >
            <PlayCircle className="w-3.5 h-3.5" />
            开始动手示例
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 border border-slate-200"
            onClick={close}
          >
            <X className="w-3.5 h-3.5" />
            返回工作
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-5 pt-3 border-b border-slate-200 flex flex-wrap gap-2 bg-slate-50/70">
        {[
          { key: 'intro', label: '项目介绍与工作流程', icon: ShieldCheck },
          { key: 'tutorial', label: '图文教程（含 6 张真实截图）', icon: BookOpen },
          { key: 'faq', label: '常见场景速查', icon: HelpCircle },
        ].map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition-colors ${
              tab === key
                ? 'border-blue-600 text-blue-700 bg-white'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="p-5 space-y-5 text-sm text-slate-700">
        {tab === 'intro' && (
          <div className="space-y-5">
            <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 space-y-2">
              <h3 className="text-base font-bold text-blue-950">这是什么项目？能解决什么科研痛点？</h3>
              <p className="text-xs leading-relaxed text-blue-900">
                传统大模型直接问答容易编造文献或脱离实验条件瞎下结论，而通用检索列表又只给出一堆链接。
                <strong>研途 ResearchPilot 2.0</strong> 把「文献搜集 → 原文精读 → 方法比较 → 事实核验 → 带引文写作」
                打通成同一个项目空间内的连续科研闭环：每一条论断都绑定可回跳原文页码的真实文献证据，遇到无依据或跨场景外推时显式降级或如实拒答。
              </p>
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-bold text-slate-900">四大核心模块与预期交付效果</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {CAPABILITIES.map(({ icon: Icon, title, desc, output }) => (
                  <div key={title} className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
                      <Icon className="w-4 h-4 text-blue-600" />
                      {title}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{desc}</p>
                    <p className="text-xs font-medium text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded">
                      {output}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-bold text-slate-900">六步端到端处理流程</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {WORKFLOW_STEPS.map((st) => (
                  <div key={st.num} className="p-3 rounded-lg border border-slate-200 bg-slate-50 flex gap-2.5">
                    <span className="w-6 h-6 rounded-full bg-blue-600 text-white text-xs font-bold flex items-center justify-center shrink-0">
                      {st.num}
                    </span>
                    <div>
                      <div className="font-semibold text-slate-800 text-xs">{st.title}</div>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{st.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-slate-900 text-slate-100 rounded-xl p-4 space-y-2">
              <h3 className="text-sm font-bold text-white">可信核验与本地双卡异构引擎保障</h3>
              <ul className="text-xs text-slate-300 space-y-1.5 leading-relaxed">
                <li>
                  • <strong className="text-white">生成与核验模型解耦</strong>：由 GPU 1 上的
                  <code className="text-sky-300 mx-1">Qwen3.5-27B</code>负责规划分析与综述撰写，再交由 GPU 0 上的独立异构裁判模型与 Layer 1 元数据核验器逐条检查，避免同源偏差。
                </li>
                <li>
                  • <strong className="text-white">三大硬约束</strong>：① 非法编号（如 [E99]）永不静默删除，强制显式标为未核实引用；② 跨场景外推（如用文档问答结论外推到 6G 现网）自动降级或标示证据不足；③ 所有用户上传 PDF 与写作草稿严格按账号 + 项目物理隔离。
                </li>
              </ul>
            </div>
          </div>
        )}

        {tab === 'tutorial' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs text-slate-600">
              <span>以下按真实科研任务顺序示范，点击任意截图可放大全屏查看细节。</span>
              <button
                type="button"
                className="text-blue-700 font-semibold hover:underline"
                onClick={() => {
                  close();
                  onStartTutorial?.();
                }}
              >
                想边点边学？打开 5 步交互式动手示例 →
              </button>
            </div>

            {SCREENSHOT_LESSONS.map((lesson, idx) => (
              <article
                key={lesson.step}
                className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm"
              >
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-900 text-sm">{lesson.step}</div>
                  <span className="text-[11px] font-mono bg-white border border-slate-200 text-slate-600 px-2 py-0.5 rounded">
                    {lesson.route}
                  </span>
                </div>
                <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  <div className="lg:col-span-5 space-y-2.5">
                    <ol className="space-y-1.5 text-xs text-slate-700 list-decimal pl-4 leading-relaxed">
                      {lesson.actions.map((act) => (
                        <li key={act}>{act}</li>
                      ))}
                    </ol>
                    <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-3 py-2">
                      <strong>预期效果：</strong>
                      {lesson.outcome}
                    </div>
                  </div>
                  <div className="lg:col-span-7">
                    <button
                      type="button"
                      onClick={() => setZoomImg({ src: lesson.image, alt: lesson.alt, title: lesson.step })}
                      className="screenshot-frame group w-full text-left"
                      title="点击查看大图"
                    >
                      <img
                        src={lesson.image}
                        alt={lesson.alt}
                        loading={idx > 1 ? 'lazy' : 'eager'}
                        className="w-full h-auto rounded-lg border border-slate-200"
                      />
                      <span className="inline-flex items-center gap-1 text-[11px] text-blue-700 mt-1.5">
                        <ZoomIn className="w-3.5 h-3.5" />
                        点击放大查看界面截图示范
                      </span>
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {tab === 'faq' && (
          <div className="space-y-3">
            {FAQ_ITEMS.map((item) => (
              <details
                key={item.q}
                open
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-1.5"
              >
                <summary className="font-semibold text-slate-900 text-sm">{item.q}</summary>
                <p className="text-xs text-slate-600 leading-relaxed pt-1">{item.a}</p>
              </details>
            ))}
            <div className="pt-2 flex justify-end">
              <button
                type="button"
                className="btn-primary text-xs"
                onClick={() => {
                  close();
                  onStartTutorial?.();
                }}
              >
                跟着交互式教程亲自点一次 [E03] 看原文
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Lightbox Overlay inside modal */}
      {zoomImg && (
        <div
          className="lightbox-overlay"
          role="dialog"
          aria-label="放大查看截图"
          onClick={() => setZoomImg(null)}
        >
          <div
            className="bg-white rounded-xl p-3 max-w-6xl w-full space-y-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-slate-800">{zoomImg.title}</span>
              <button
                type="button"
                className="action"
                onClick={() => setZoomImg(null)}
              >
                关闭预览
              </button>
            </div>
            <img src={zoomImg.src} alt={zoomImg.alt} className="w-full h-auto rounded border border-slate-200" />
          </div>
        </div>
      )}
    </dialog>
  );
}
