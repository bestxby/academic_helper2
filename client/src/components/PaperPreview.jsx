import { useEffect, useState } from 'react';
import { v2Api } from '../services/api';

export default function PaperPreview({ project, paper, page, version }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    let objectUrl;
    v2Api.paperFile(project, paper, ac.signal, version).then(blob => {
      if (ac.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl + (page > 0 ? '#page=' + page : ''));
    }).catch(err => { if (!ac.signal.aborted) setError(err.message); });
    return () => { ac.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [project, paper, page, open, version]);
  return <div className="space-y-2">
    <button className="action" onClick={() => { setOpen(!open); setError(''); setUrl(''); }}>
      {open ? '收起原文' : page > 0 ? '打开 PDF 第 ' + page + ' 页' : '打开原 PDF'}
    </button>
    {open && (error ? <p role="alert">{error}</p> : url ? <>
      <iframe title="PDF 原文" className="w-full h-96 border" src={url} />
      <a href={url} target="_blank" rel="noreferrer">在新标签页阅读</a>
    </> : <p role="status">正在读取原文…</p>)}
  </div>;
}
