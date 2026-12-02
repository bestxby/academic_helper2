import { useEffect, useRef, useState } from 'react';
import { ZoomIn, ChevronLeft, ChevronRight } from 'lucide-react';
import sample from './tutorial.json';

const STEPS = [
  {
    title: '1/5 · 提问并设定研究范围',
    summary:
      '输入科研问题（或点击快捷模板），展开「研究范围」设置年份、最大补搜轮次和精读 PDF 上限；点击「先确认子问题」可在检索前删改研究重点。',
    screenshot: '/examples/screenshots/01-workbench-home.png',
    alt: '首页提问与研究范围展开截图示范',
  },
  {
    title: '2/5 · 看懂调研报告与导出入口',
    summary:
      '报告开篇先给「已确认事实 / 关键缺口 / 建议优先精读篇目」，正文中的 [E01] 等数字角标均绑定真实文献，顶部支持导出 Word / LaTeX / Markdown / BibTeX。',
    screenshot: '/examples/screenshots/02-report-pipeline.png',
    alt: '完成态调研报告与导出按钮截图示范',
  },
  {
    title: '3/5 · 动手点一次引文 [E03]，查看原文第 2 页并返回',
    summary:
      '下面是一份本地固化示例，点击 [E03] 不调用后端模型，即可亲自体验：正文引文 → 证据详情 → 打开 PDF 第 2 页 → 焦点返回原句。',
    screenshot: '/examples/screenshots/03-evidence-drawer.png',
    alt: '真实证据抽屉详情截图示范',
  },
  {
    title: '4/5 · 检查核验审计表与自有 PDF 原文检索',
    summary:
      '切到「论断与核验表」确认每条结论是否跨场景外推；在「智能文献库」上传团队 PDF 后，1–2 秒内可混合检索命中对应页码（如 p.11）。',
    screenshot: '/examples/screenshots/04-verify-and-matrix.png',
    alt: '论断与核验审计表截图示范',
    extraScreenshot: '/examples/screenshots/05-library-search.png',
    extraAlt: '智能文献库 PDF 原文检索截图示范',
  },
  {
    title: '5/5 · 证据入稿、对照润色与科研导出',
    summary:
      '在报告、文献矩阵或摘录中点击「加入写作草稿」，系统自动带顺序编号汇入「论文写作 → 项目草稿」，支持逐句 Diff 对照采纳与带来源导出。',
    screenshot: '/examples/screenshots/06-writing-export.png',
    alt: '项目相关工作草稿与导出截图示范',
  },
];

export default function Tutorial({ onExit }) {
  const [step, setStep] = useState(0);
  const [openedCitation, setOpenedCitation] = useState(false);
  const [preview, setPreview] = useState(false);
  const [zoomSrc, setZoomSrc] = useState(null);
  const dialog = useRef(null);
  const citation = useRef(null);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal();
    }
  }, []);

  const current = STEPS[step];

  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (zoomSrc) setZoomSrc(null);
        else onExit('skipped');
      }}
      aria-labelledby="tutorial-title"
      className="tutorial space-y-4"
    >
      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-200 pb-3">
        <div>
          <small className="text-xs text-slate-500">
            历史示例与图文引导（0 模型额度消耗）· {step + 1} / {STEPS.length}
          </small>
          <h2 id="tutorial-title" className="text-lg font-bold text-slate-900 mt-0.5">
            {current.title}
          </h2>
        </div>
        <button className="action" onClick={() => onExit('skipped')}>
          跳过并返回
        </button>
      </div>

      {/* Step selector pills */}
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="教程步骤切换">
        {STEPS.map((st, idx) => (
          <button
            key={st.title}
            type="button"
            onClick={() => setStep(idx)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
              idx === step
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            步骤 {idx + 1}
          </button>
        ))}
      </div>

      <p className="text-sm text-slate-700 leading-relaxed">{current.summary}</p>

      {/* Step 3 preserves the real interactive PDF p.2 citation drill */}
      {step === 2 ? (
        <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/40 p-4">
          <div className="text-xs font-semibold text-blue-900">{sample.title}</div>
          <p className="text-sm text-slate-800">
            {sample.conclusion}{' '}
            <button
              ref={citation}
              className="citation"
              onClick={() => setOpenedCitation(true)}
            >
              [{sample.label}]
            </button>
          </p>
          {!openedCitation ? (
            <p className="text-xs text-blue-700">
              👆 请亲自点击上面蓝色的 <strong>[{sample.label}]</strong> 按钮查看原文依据。
            </p>
          ) : (
            <section className="space-y-3 bg-white rounded-lg border border-slate-200 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-xs text-slate-900">全文证据 · 第 {sample.page} 页</strong>
                <span className="text-[11px] text-amber-800 bg-amber-50 px-2 py-0.5 rounded">
                  示例说明：摘要级证据 vs 全文定位边界
                </span>
              </div>
              <blockquote className="text-xs text-slate-700 border-l-2 border-blue-400 pl-3 py-1 bg-slate-50">
                {sample.quote}
              </blockquote>
              <details className="text-xs text-slate-600">
                <summary className="font-medium text-slate-800">
                  对比说明：如果只有「摘要级证据」能证明什么？
                </summary>
                <p className="mt-1 leading-relaxed">{sample.abstract}</p>
              </details>
              <div className="flex flex-wrap items-center gap-2">
                <button className="action" onClick={() => setPreview(!preview)}>
                  {preview ? '收起示例 PDF' : `打开 PDF 第 ${sample.page} 页`}
                </button>
                <button
                  className="action"
                  onClick={() => {
                    setPreview(false);
                    citation.current?.focus();
                  }}
                >
                  返回原句（焦点回定位）
                </button>
              </div>
              {preview && (
                <iframe
                  title="示例原文第 2 页"
                  className="w-full h-64 rounded border border-slate-200"
                  src={`${sample.file}#page=${sample.page}`}
                />
              )}
            </section>
          )}
        </div>
      ) : null}

      {/* Real UI Screenshots Demonstration */}
      <div className={`grid gap-3 ${current.extraScreenshot ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
        <button
          type="button"
          onClick={() => setZoomSrc({ src: current.screenshot, alt: current.alt })}
          className="screenshot-frame text-left"
          title="点击放大截图"
        >
          <img
            src={current.screenshot}
            alt={current.alt}
            className="w-full h-auto rounded-lg border border-slate-200"
          />
          <span className="inline-flex items-center gap-1 text-[11px] text-blue-700 mt-1">
            <ZoomIn className="w-3.5 h-3.5" />
            实际界面示范（点击放大）
          </span>
        </button>

        {current.extraScreenshot && (
          <button
            type="button"
            onClick={() => setZoomSrc({ src: current.extraScreenshot, alt: current.extraAlt })}
            className="screenshot-frame text-left"
            title="点击放大截图"
          >
            <img
              src={current.extraScreenshot}
              alt={current.extraAlt}
              className="w-full h-auto rounded-lg border border-slate-200"
            />
            <span className="inline-flex items-center gap-1 text-[11px] text-blue-700 mt-1">
              <ZoomIn className="w-3.5 h-3.5" />
              智能文献库检索定位示范（点击放大）
            </span>
          </button>
        )}
      </div>

      {/* Footer Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
        <button
          type="button"
          className="action inline-flex items-center gap-1 disabled:opacity-40"
          disabled={step === 0}
          onClick={() => setStep((s) => Math.max(0, s - 1))}
        >
          <ChevronLeft className="w-4 h-4" />
          上一步
        </button>

        <div className="flex items-center gap-2">
          {step < STEPS.length - 1 ? (
            <button
              type="button"
              className="btn-primary text-xs inline-flex items-center gap-1"
              onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
            >
              下一步
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary text-xs"
              onClick={() => onExit('completed')}
            >
              完成并返回我的项目
            </button>
          )}
        </div>
      </div>

      {zoomSrc && (
        <div
          className="lightbox-overlay"
          role="dialog"
          aria-label="放大查看截图"
          onClick={() => setZoomSrc(null)}
        >
          <div
            className="bg-white rounded-xl p-3 max-w-5xl w-full space-y-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-end">
              <button type="button" className="action" onClick={() => setZoomSrc(null)}>
                关闭预览
              </button>
            </div>
            <img src={zoomSrc.src} alt={zoomSrc.alt} className="w-full h-auto rounded border" />
          </div>
        </div>
      )}
    </dialog>
  );
}
