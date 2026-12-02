import { useState } from 'react';
import { briefing, exportBriefing } from '../utils/briefing';
import { downloadBlob } from '../utils/download';
import { useDraft } from '../context/ProjectContext';

export default function BriefingEditor({ chosen }) {
  const [outline, save] = useDraft('briefing-outline', []);
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  function edit(i,key,value) { save(outline.map((s,j) => i === j ? {...s,[key]:value} : s)); }
  return <details><summary>组会提纲与幻灯片</summary><p>勾选上方项目记录，生成六页提纲。可逐页编辑内容和演讲备注。</p>
    <button className="action" disabled={!chosen.length} onClick={() => save(briefing(chosen))}>{outline.length ? '用所选记录重新生成提纲' : '生成提纲'}</button>
    {outline.map((s,i) => <details key={i}><summary>{i+1}. {s.title}</summary>{[['title','标题'],['body','页面内容'],['notes','演讲备注']].map(([key,label]) => <label key={key} className="block">{label}<textarea className="textarea-field" value={s[key]} onChange={e => edit(i,key,e.target.value)}/></label>)}</details>)}
    {outline.length > 0 && <button className="action" disabled={busy} onClick={async () => {
      setBusy(true); try { downloadBlob(await exportBriefing(outline),'项目组会汇报.pptx'); setMessage('已生成六页幻灯片与演讲备注。'); } catch(e) { setMessage(e.message); } finally {setBusy(false);}
    }}>下载可编辑 PPTX</button>}<small role="status">{message}</small></details>;
}
