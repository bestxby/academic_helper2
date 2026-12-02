import { useEffect, useState } from 'react';
import { useProject } from '../context/ProjectContext';
import { v2Api } from '../services/api';

export default function ReferenceFormats({ sources }) {
  const { project } = useProject();
  const [style, setStyle] = useState('gb');
  const [papers, setPapers] = useState([]);
  const [output, setOutput] = useState('');
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    setPapers([]);
    if (open && project) v2Api.listProjectPapers(project).then(r => live && setPapers(r.papers)).catch(() => {});
    return () => { live = false; };
  }, [open, project]);
  const signature = JSON.stringify(sources);
  useEffect(() => {
    let live = true;
    setOutput(''); setMessage('');
    if (open && sources.length) import('../citations/format').then(({ bibliography }) => {
      const result = bibliography(JSON.parse(signature), papers, style);
      if (live) { setOutput(result.text); setMessage(result.warning); }
    }).catch(() => live && setMessage('格式生成失败，请检查题录字段。'));
    return () => { live = false; };
  }, [open, signature, papers, style]);
  if (!sources.length) return null;
  return <details onToggle={e => setOpen(e.currentTarget.open)}><summary>参考文献格式与复制</summary>
    <label>格式 <select aria-label="引用格式" value={style} onChange={e => setStyle(e.target.value)}><option value="gb">GB/T 7714—2025（顺序编码）</option><option value="ieee">IEEE</option><option value="bibtex">BibTeX</option></select></label>
    <textarea aria-label="已排版参考文献" className="textarea-field" rows={5} readOnly value={output} onFocus={e => e.target.select()}/>
    <button className="action" disabled={!output} onClick={async e => {
      const box = e.currentTarget.previousElementSibling;
      try {
        if (navigator.clipboard) await navigator.clipboard.writeText(output);
        else { box.focus(); box.select(); if (!document.execCommand('copy')) throw Error(); }
        setMessage('已复制到剪贴板。');
      } catch { box.focus(); box.select(); setMessage('已选中全文，请按 Ctrl+C 或 Command+C。'); }
    }}>复制参考文献</button><p role="status">{message}</p></details>;
}
