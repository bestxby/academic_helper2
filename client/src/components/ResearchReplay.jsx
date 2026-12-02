import { useEffect, useRef, useState } from 'react';
import reports from './replays.json';
import MarkdownRenderer from './MarkdownRenderer';

export default function ResearchReplay({ returnLabel = '返回工作台' }) {
  const [report, setReport] = useState(null);
  const [selected, setSelected] = useState(null);
  const dialog = useRef(null);
  const evidenceDialog = useRef(null);
  useEffect(() => { if (report) dialog.current.showModal(); }, [report]);
  useEffect(() => { if (selected) evidenceDialog.current.showModal(); }, [selected]);
  const inspect = id => setSelected(report.evidences.find(e => e.label === id));
  return <section aria-label="历史报告回放" className="flex flex-wrap gap-2 items-center text-sm">
    <span className="text-slate-600">体验历史报告</span>
    {reports.map((r,i) => <button className="action border" key={r.id} onClick={() => setReport(r)}>
      {i === 0 ? '看一份有证据的报告' : '看系统何时拒答'}</button>)}
    <dialog className="tutorial w-full" ref={dialog} onClose={() => setReport(null)} aria-label="历史报告回放">
      {report && <><header className="flex justify-between gap-2 sticky top-0 bg-white py-2">
        <strong>{report.title}</strong><button className="action" onClick={() => dialog.current.close()}>{returnLabel}</button></header>
        <p className="text-sm my-2">{report.reason === 'sufficient_evidence'
          ? '历史核验结果：' + report.supported + '/' + report.total + ' 条论断获支持，引文元数据有效率 ' + Math.round(report.validity*100) + '%。'
          : '证据相关性不足。以下论文命中了检索词，无法证明题目中的协议或吞吐量。'}</p>
        <div className="flex flex-wrap gap-1">{report.evidences.map(e => <button key={e.label} className="citation" onClick={() => inspect(e.label)}>[{e.label}]</button>)}</div>
        <MarkdownRenderer content={report.report} evidences={report.evidences} onCitation={inspect}/>
        <small>历史任务 {report.id}</small></>}
    </dialog>
    <dialog className="tutorial space-y-3" ref={evidenceDialog} onClose={() => setSelected(null)} aria-label="历史引文依据">
      {selected && <><strong>[{selected.label}] {selected.title}</strong><p>{selected.kind === 'full_text' ? '全文 · 第 ' + selected.page + ' 页' : '摘要级证据'}</p>
        <blockquote>{selected.excerpt}…</blockquote>
        {selected.url && <a href={selected.url} className="action" target="_blank" rel="noreferrer">公开文献来源</a>}
        <button className="action" onClick={() => evidenceDialog.current.close()}>返回引文</button></>}
    </dialog>
  </section>;
}
