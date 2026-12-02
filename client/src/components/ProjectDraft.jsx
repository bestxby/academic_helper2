import { useAuth } from '../context/AuthContext';
import ReferenceFormats from './ReferenceFormats';
import { useMemo, useState } from 'react';
import { diffArrays } from 'diff';
import { useNavigate } from 'react-router-dom';
import { useDraft } from '../context/ProjectContext';
import { paperWritingApi, v2Api } from '../services/api';
import { downloadBlob } from '../utils/download';
import PaperPreview from './PaperPreview';
import { useProject } from '../context/ProjectContext';

export function AddToDraft({ evidence, passage }) {
  const [draft, save] = useDraft('evidence-draft', { text: '', sources: [] });
  const [, setTab] = useDraft('writing-tab');
  const navigate = useNavigate();
  function add() {
    const sources = [...draft.sources];
    let index = sources.findIndex(s => s.paper_id === evidence.paper_id && s.quote === evidence.quote && s.version === evidence.version);
    if (index < 0) { index = sources.length; sources.push(evidence); }
    const sentence = (passage || evidence.quote) + ' [' + (index + 1) + ']';
    save({ text: draft.text ? draft.text + '\n\n' + sentence : sentence, sources });
    setTab('draft');
    navigate('/paper-writing');
  }
  return <button className="action" onClick={add}>加入写作草稿</button>;
}

export function RevisionReview({ original, suggested, apply, title = "逐项采纳润色" }) {
  const [chosen, setChosen] = useState([]);
  const pieces = useMemo(() => {
    const split = str => str.match(/[^。！？.!?\n]+[。！？.!?]*|[\s\S]/g) || [];
    const result = [];
    for (const part of diffArrays(split(original), split(suggested))) {
      if (!part.added && !part.removed) { result.push({ same: part.value.join('') }); continue; }
      if (!result.length || result.at(-1).same !== undefined) result.push({ before: '', after: '' });
      result.at(-1)[part.added ? 'after' : 'before'] += part.value.join('');
    }
    return result;
  }, [original, suggested]);
  return <fieldset className="rounded border p-3 space-y-2"><legend>{title}</legend>
    {pieces.map((p, i) => p.same !== undefined ? null : <label key={i} className="block">
      <input type="checkbox" checked={chosen.includes(i)} onChange={e => setChosen(e.target.checked ? [...chosen, i] : chosen.filter(n => n !== i))}/>
      <del className="bg-red-50 mx-1">{p.before}</del> <ins className="bg-green-50">{p.after}</ins>
      {/[\d%]|导致|因果|证明|显著|指标|accuracy|latency|caus/i.test(p.before + p.after) && <small className="block text-amber-800">请核对指标、数值或因果措辞的原文依据。</small>}
    </label>)}
    <button className="action" disabled={!chosen.length} onClick={() => apply(pieces.map((p,i) => p.same ?? (chosen.includes(i) ? p.after : p.before)).join(''))}>应用所选修改</button>
  </fieldset>;
}

export default function ProjectDraft() {
  const { site } = useAuth();
  const { project } = useProject();
  const [draft, save, status] = useDraft('evidence-draft', { text: '', sources: [] });
  const [proposal, setProposal] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const signature = JSON.stringify(draft.sources);
  const current = proposal && proposal.project === project && proposal.original === draft.text && proposal.signature === signature;
  async function run(action) {
    setMessage(''); setBusy(true);
    try {
      if (action === 'review') {
        const report = await v2Api.review(project, draft.text, draft.sources);
        setProposal({original:draft.text, project, signature, ...report});
      } else if (action === 'polish') {
        const data = await paperWritingApi.polishWriting(draft.text, 'academic', 'word');
        setProposal({ project, signature, original: draft.text, suggested: data.polished });
      } else {
        const refs = draft.sources.map((s,i) => '[' + (i+1) + '] ' + [s.paper_title, s.page_no && '第 ' + s.page_no + ' 页', s.version, s.doi || s.arxiv_id || s.source_url, s.job_id && s.job_id + '/' + s.label].filter(Boolean).join(' · '));
        const out = await paperWritingApi.exportDoc({ title: '相关工作', format: action, content: draft.text + '\n\n## 引用来源\n' + refs.join('\n\n') });
        downloadBlob(out.blob, out.filename);
      }
    } catch (e) { setMessage(e.message); } finally { setBusy(false); }
  }
  return <section className="card space-y-3"><h3 className="font-semibold">项目相关工作草稿</h3>
    <label className="block">正文<textarea className="textarea-field mt-1" rows={7} value={draft.text} onChange={e => save({ ...draft, text: e.target.value })}/></label>
    <small role="status">{status}</small>
    <div className="flex flex-wrap gap-2">{[['review','投稿前自查'],['polish','对照润色'],['docx','导出 Word'],['latex','导出 LaTeX']].filter(([key]) => !site?.publicDemo || key !== 'polish').map(([key,label]) =>
      <button key={key} disabled={busy || !draft.text.trim() || (key === "review" && !project)} className="action" onClick={() => run(key)}>{label}</button>)}</div>
    {message && <p role="alert">{message}</p>}
    {current && proposal.issues && <section aria-live="polite"><h4>投稿自查 · {proposal.mode}</h4>{proposal.issues.length ? proposal.issues.map((issue,i) => <p key={i}><b>{issue.risk}</b> · {issue.sentence} — {issue.reason}</p>) : <p>本次检查未标出风险句。</p>}</section>}
    {current && proposal.suggested !== draft.text && <RevisionReview title={proposal.issues ? "逐项采纳自查建议" : "逐项采纳润色"} key={proposal.suggested} original={proposal.original} suggested={proposal.suggested} apply={text => { save({...draft,text}); setProposal(null); }}/>}
    <ReferenceFormats sources={draft.sources}/>
    {draft.sources.map((s,i) => <details key={i}><summary>[{i+1}] {s.paper_title}</summary>
      <blockquote>{s.quote}</blockquote>
      {s.source_kind === 'full_text' && <PaperPreview project={project} paper={s.paper_id} page={s.page_no} version={s.version}/>}
      {s.source_url && <a className="action" href={s.source_url} target="_blank" rel="noreferrer">查看来源</a>}
    </details>)}
  </section>;
}
