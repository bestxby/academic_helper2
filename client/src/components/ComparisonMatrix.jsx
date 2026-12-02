import { reproductionFields } from './Reproduction';
import { useEffect, useState } from 'react';
import { useDraft, useProject } from '../context/ProjectContext';
import { v2Api } from '../services/api';
import { downloadText } from '../utils/download';
import { AddToDraft } from './ProjectDraft';
import PaperPreview from './PaperPreview';

const methods = { year:'年份', method:'核心方法', dataset_or_scenario:'场景与数据集', key_metrics:'指标与评测条件', limitations:'局限性' };
const columns = {...methods,...reproductionFields};
function csv(value) {
  let text = String(value ?? '');
  if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"','""') + '"';
}
export default function ComparisonMatrix({ rows, evidences, job, onCitation }) {
  const { project } = useProject();
  const [visible, setVisible] = useDraft('columns:' + job, Object.keys(methods));
  const [picked, setPicked] = useDraft('matrix-picks:' + job, []);
  const [cell, setCell] = useState(null);
  const [notes, saveNotes] = useDraft('cells:' + job, {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [extractions, setExtractions] = useState({});
  const showReproduction = visible.some(k => k in reproductionFields);
  const targets = rows.map(r => {
    const sources = evidences.filter(e => r.evidence_ids?.includes(e.label) && e.source_kind === 'full_text' && e.version && (!r.paper_id || e.paper_id === r.paper_id));
    return sources[0] ? [sources[0].paper_id,sources[0].version] : null;
  });
  const signature = JSON.stringify(targets);
  useEffect(() => {
    let live = true;
    setExtractions({});
    if (project && showReproduction) {
      for (const serialized of new Set(JSON.parse(signature).filter(Boolean).map(v => JSON.stringify(v)))) {
        const [paper,version] = JSON.parse(serialized);
        v2Api.reproduction(project,paper,version).then(r => {
          if (live) setExtractions(prev => ({...prev,[serialized]:r.fields}));
        }).catch(() => { if (live) setExtractions(prev => ({...prev,[serialized]:null})); });
      }
    }
    return () => { live=false; };
  }, [signature,project,showReproduction]);
  function cellText(row,i,k) {
    if (!(k in reproductionFields)) return row[k] || '';
    if (!targets[i]) return '缺少带版本的全文证据';
    const fields = extractions[JSON.stringify(targets[i])];
    if (fields === undefined) return '正在读取…';
    if (!fields) return '该版原文不可用';
    return fields[k].map(s => s.quote+' [p.'+s.page_no+']').join(' / ') || '可解析原文中未定位到';
  }
  if (!rows.length) return <p>暂无文献矩阵记录</p>;
  const active = cell && notes[cell.id];
  const patch = delta => saveNotes({...notes,[cell.id]:{...active,...delta}});
  async function supplement() {
    if (!project) { setError('请先在顶栏选择项目'); return; }
    setBusy(true); setError('');
    try {
      const res = await v2Api.searchProjectPapers(project, cell.question, 4, cell.papers);
      patch({sources:res.evidences});
    } catch (e) {setError(e.message);} finally {setBusy(false);}
  }
  function exportRows() {
    const table = [['论文',...visible.map(k => columns[k]),'引用证据'], ...rows.flatMap((r,i) =>
      picked.length && !picked.includes(i) ? [] : [[r.paper_title,...visible.map(k => cellText(r,i,k)),(r.evidence_ids || []).join(', ')]])];
    downloadText('\uFEFF' + table.map(r => r.map(csv).join(',')).join('\r\n'),'文献比较.csv');
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-3"><button className="action" onClick={() => setVisible(Object.keys(methods))}>方法比较视图</button><button className="action" onClick={() => setVisible(Object.keys(reproductionFields))}>实验复现视图</button>{Object.entries(columns).map(([key,label]) =>
      <label key={key}><input type="checkbox" checked={visible.includes(key)} onChange={e => setVisible(e.target.checked ? [...visible,key] : visible.filter(k => k !== key))}/> {label}</label>)}
      <button className="action" disabled={showReproduction && targets.some(t => t && extractions[JSON.stringify(t)] === undefined)} onClick={exportRows}>导出{picked.length ? '所选' : '全部'}论文</button></div>
    <div className="overflow-x-auto"><table className="min-w-full text-xs"><thead><tr><th>论文</th>{visible.map(k => <th key={k}>{columns[k]}</th>)}<th>引文</th></tr></thead>
      <tbody>{rows.map((row,i) => {
        const sources = evidences.filter(e => row.evidence_ids?.includes(e.label));
        return <tr key={i} className="border-t align-top"><td className="p-2">
          <label><input type="checkbox" checked={picked.includes(i)} onChange={e => setPicked(e.target.checked ? [...picked,i] : picked.filter(n => n !== i))}/> {row.paper_title}</label></td>
          {visible.map(k => <td key={k} className="p-2"><span>{cellText(row,i,k) || (sources.some(s => s.source_kind === 'full_text') ? '原文未报告' : '仅凭摘要无法判断')}</span>
            <button className="action block" disabled={busy} aria-label={row.paper_title + ' ' + columns[k] + ' 批注或补搜'} onClick={() => {
              setError(''); setCell({ id:i + ':' + k, question:row.paper_title + ' ' + columns[k], papers:row.paper_id ? [row.paper_id] : [...new Set(sources.map(s => s.paper_id))] });
            }}>批注 / 补搜</button></td>)}
          <td>{sources[0] && <AddToDraft evidence={{...sources[0], job_id:job}}/>}{sources.map(s => <button key={s.label} className="citation" onClick={e => onCitation(s.label,e.currentTarget)}>[{s.label}]</button>)}</td></tr>;
      })}</tbody></table></div>
    {cell && <section className="card space-y-2"><h4>{cell.question}</h4>
      <button className="action" disabled={!project || busy || !cell.papers.length} onClick={supplement}>{busy ? '查找中…' : '在所引论文中定向补搜'}</button>
      {active?.sources && <p>{active.sources.length ? '以下段落与该单元格相关，请核对实验条件。' : '仍缺直接证据。'}</p>}
      {active?.sources?.map(s => <div key={s.chunk_id}><blockquote>{s.quote}</blockquote><AddToDraft evidence={s}/>
        {s.source_kind === 'full_text' && <PaperPreview project={project} paper={s.paper_id} page={s.page_no} version={s.version}/>}</div>)}
      <label className="block">批注或仍待解决的问题<textarea className="textarea-field" value={active?.text || ''} onChange={e => patch({text:e.target.value})}/></label>
      <button className="action" disabled={!project || busy} onClick={async () => {
        if (!project) { setError('请先在顶栏选择项目'); return; }
        try {
        await v2Api.addNote(project,'cell',{ job, cell:cell.id, text:cell.question + '：' + (active?.text || '待核查'), sources:active?.sources || [] }); setError('已保存到项目研究记录');
      } catch (e) {setError(e.message);}}}>保存到项目记录</button>
      <small role="status">{error}</small></section>}
  </div>;
}
