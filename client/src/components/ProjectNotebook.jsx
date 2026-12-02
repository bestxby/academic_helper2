import BriefingEditor from './BriefingEditor';
import { useEffect, useState } from 'react';
import { useDraft, useProject } from '../context/ProjectContext';
import { v2Api } from '../services/api';
import { AddToDraft } from './ProjectDraft';
import PaperPreview from './PaperPreview';
import { downloadMarkdown } from '../utils/download';

async function persist(project, kind, body) {
  await v2Api.addNote(project, kind, body);
  window.dispatchEvent(new Event('project-notes'));
}
export function SaveExcerpt({ evidence }) {
  const { project } = useProject();
  const [tag, setTag] = useState('方法');
  const [comment, setComment] = useState('');
  const [status, setStatus] = useState('');
  return <details className="text-sm"><summary>保存摘录或批注</summary><label>类型
    <select value={tag} onChange={e => setTag(e.target.value)}>{['方法','结果','局限'].map(t => <option key={t}>{t}</option>)}</select></label>
    <label>批注 <input value={comment} onChange={e => setComment(e.target.value)} /></label>
    <button className="action" disabled={!project} onClick={async () => {
      if (!project) { setStatus('请先在顶栏选择项目'); return; }
      try { await persist(project,'excerpt',{text:comment,tag,sources:[evidence]}); setStatus('已保存到项目记录'); }
      catch (e) { setStatus(e.message); }
    }}>保存摘录</button><small role="status">{status}</small>
  </details>;
}

const names = { excerpt:'原文摘录', gap:'证据缺口', feedback:'导师反馈', update:'增量核查', weekly:'组会一页摘要', hypothesis:'实验计划', cell:'矩阵补搜' };
export default function ProjectNotebook({ papers }) {
  const { project } = useProject();
  const [notes, setNotes] = useState([]);
  const [kind, setKind] = useState('gap');
  const [drafts, saveDrafts] = useDraft('notebook-input', {});
  const draft = drafts[kind] || {};
  const field = (key,value) => saveDrafts({...drafts,[kind]:{...draft,[key]:value}});
  const [selected, setSelected] = useState([]);
  const [newPaper, setNewPaper] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      if (!project) { if (active) setNotes([]); return; }
      try { const rows = await v2Api.notes(project); if (active) setNotes(rows); }
      catch (e) { if (active) setMessage(e.message); }
    }
    load(); window.addEventListener('project-notes',load);
    return () => { active = false; window.removeEventListener('project-notes',load); };
  }, [project]);
  const chosen = notes.filter(n => selected.includes(n.note_id));
  const sources = chosen.flatMap(n => n.body.sources || []);
  async function checkNewPaper() {
    if (!project) { setMessage('请先在顶栏选择项目'); return; }
    setBusy(true); setMessage('');
    try {
      const query = chosen.map(n => n.body.text || n.body.sources?.[0]?.quote).filter(Boolean).join(' ').slice(0,1900);
      const result = await v2Api.searchProjectPapers(project, query, 3, [newPaper]);
      saveDrafts({...drafts,update:{ ...draft, text: '原问题：' + query + '\n新材料：' + (result.evidences.length ? '找到相关段落，需核对是否补强或修订结论。' : '尚未找到直接证据。'), sources: result.evidences }});
    } catch (e) { setMessage(e.message); } finally { setBusy(false); }
  }
  function composeWeekly() {
    const facts = chosen.filter(n => n.kind === 'excerpt').map(n => n.body.sources?.[0]?.quote).filter(Boolean);
    const gaps = chosen.filter(n => ['gap','feedback','cell'].includes(n.kind)).map(n => n.body.text);
    const text = ['本周进展', '整理了 ' + chosen.length + ' 条项目记录。','可确认结论',
      ...(facts.length ? facts.map(t => t + ' [' + (sources.findIndex(s => s.quote === t)+1) + ']') : ['尚缺可核查的摘录。']),
      '分歧与缺口', ...gaps, '下一步验证', gaps[0] || '复核原文中的条件和指标。'].join('\n');
    saveDrafts({...drafts, weekly:{...draft, text, sources, related:selected}});
  }
  async function save() {
    if (!project) { setMessage('请先在顶栏选择项目'); return; }
    setBusy(true); setMessage('');
    try {
      const materials = kind === 'weekly' && draft.sources ? draft.sources : [...sources,...(draft.sources || [])];
      await persist(project,kind,{...draft, sources:materials, related:draft.related || selected});
      saveDrafts({...drafts,[kind]:{}}); setSelected([]); setMessage('已保存，可在下次登录后继续。');
    } catch (e) { setMessage(e.message); } finally { setBusy(false); }
  }
  return <section className="card space-y-4"><h2 className="text-lg font-semibold">项目研究记录</h2>
    {notes.map(n => <details key={n.note_id} className="border-b py-1">
      <summary>{names[n.kind]} · {(n.body.text || n.body.sources?.[0]?.paper_title || '').slice(0,60)}</summary>
      <label><input type="checkbox" checked={selected.includes(n.note_id)} onChange={e => setSelected(e.target.checked ? [...selected,n.note_id] : selected.filter(x => x !== n.note_id))}/> 用于下次核查或组会</label>
      <p className="whitespace-pre-wrap">{n.body.text}</p>
      {['tag','assessment','baseline','dataset','metric','inference','author'].map(k => n.body[k] && <p key={k}>{({tag:'标签',assessment:'核查结论',baseline:'基线',dataset:'数据',metric:'指标',inference:'系统推断',author:'作者想法'})[k]} · {n.body[k]}</p>)}
      {(n.body.sources || []).map((s,i) => <div key={i} className="border-l pl-3 my-2"><b>[{i+1}] {s.paper_title}</b>
        <blockquote>{s.quote}</blockquote>
        {s.source_kind === 'full_text' && <PaperPreview project={project} paper={s.paper_id} page={s.page_no} version={s.version}/>}
        {s.source_url && <a href={s.source_url} target="_blank" rel="noreferrer">查看来源</a>} <AddToDraft evidence={s}/></div>)}
      {n.kind === 'weekly' && <button className="action" onClick={() => downloadMarkdown(n.body.text + '\n\n' + (n.body.sources || []).map((s,i) => '['+(i+1)+'] '+s.paper_title+' '+(s.page_no || '')+' '+(s.source_url || s.version || '')).join('\n'),'组会摘要.md')}>下载一页摘要</button>}
    </details>)}
    <BriefingEditor chosen={chosen}/>
    <label>新记录 <select value={kind} onChange={e => setKind(e.target.value)}>{['gap','feedback','update','weekly','hypothesis'].map(k => <option key={k} value={k}>{names[k]}</option>)}</select></label>
    {kind === 'weekly' && <button className="action" disabled={!chosen.length} onClick={composeWeekly}>用已选记录生成可编辑摘要</button>}
    {kind === 'update' && <div><label>新加入的论文 <select value={newPaper} onChange={e => setNewPaper(e.target.value)}><option value="">请选择</option>{papers.map(p => <option key={p.paper_id} value={p.paper_id}>{p.title}</option>)}</select></label>
      <button className="action" disabled={!project || busy || !chosen.length || !newPaper} onClick={checkNewPaper}>对照已选记录查找新增证据</button></div>}
    {kind === 'update' && <label className="block">对原结论的影响 <select value={draft.assessment || '待核查'} onChange={e => field('assessment',e.target.value)}>
      {['待核查','得到补强','需要修订','尚无新增支撑'].map(a => <option key={a}>{a}</option>)}</select></label>}
    {kind === 'hypothesis' && <div className="grid sm:grid-cols-2 gap-2">{[['inference','系统推断'],['author','作者想法'],['baseline','比较基线'],['dataset','实验数据'],['metric','评价指标']].map(([key,label]) =>
      <label key={key}>{label}<input className="input-field" value={draft[key] || ''} onChange={e => field(key,e.target.value)}/></label>)}</div>}
    {kind === 'hypothesis' && !sources.length && <p>勾选包含原文摘录的项目记录，将假设关联到事实依据。</p>}
    <label className="block">{kind === 'hypothesis' ? '待实验验证的假设' : '记录内容'}<textarea className="textarea-field mt-1" rows={4} value={draft.text || ''} onChange={e => field('text',e.target.value)}/></label>
    {!project && <p className="text-sm text-amber-700">请先在顶栏选择项目后再保存研究记录。</p>}
    <button className="action" disabled={!project || busy || !draft.text?.trim() || (kind === 'hypothesis' && !sources.length)} onClick={save}>保存项目记录</button>
    <p role="status" className="text-sm">{message}</p>
  </section>;
}
