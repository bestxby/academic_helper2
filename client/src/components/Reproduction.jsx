import { useState } from 'react';
import PaperPreview from './PaperPreview';
import { v2Api } from '../services/api';

export const reproductionFields = {dataset:'数据集与划分',baseline:'对比基线',metric:'评价指标',compute:'超参与算力',code:'开源代码线索',risk:'复现前提与局限'};
export default function Reproduction({project,paper}) {
  const [data,setData] = useState(null);
  const [message,setMessage] = useState('');
  const [busy,setBusy] = useState(false);
  async function run(importPlan) {
    setBusy(true); setMessage('');
    try {
      if (!importPlan) setData(await v2Api.reproduction(project,paper.paper_id,paper.document_hash));
      else {
        const sources = Object.values(data.fields).flat().map(s => ({...s,paper_id:paper.paper_id,paper_title:paper.title,version:data.version,source_kind:'full_text'}));
        const entry = {text:'复核《'+paper.title+'》的实验设置并测试其适用范围。',sources};
        for(const key of ['baseline','dataset','metric']) entry[key]=data.fields[key].map(s => s.quote+' [p.'+s.page_no+']').join('\n');
        await v2Api.addNote(project,'hypothesis',entry);
        window.dispatchEvent(new Event('project-notes')); setMessage('已导入本页下方的实验计划卡。');
      }
    } catch(e) {setMessage(e.message);} finally {setBusy(false);}
  }
  return <details><summary>实验复现清单</summary><button className="action" disabled={busy} onClick={() => run(false)}>抽取实验复现清单</button>
    {data && <><p>已检查 {data.readable}/{data.pages} 页可读取文字。{data.readable ? '以下为原文候选摘录，请核对上下文。' : '这份 PDF 可能是扫描件，请先做 OCR，再上传可选中文字的版本。'}</p>
      {Object.entries(reproductionFields).map(([k,label]) => <details key={k}><summary>{label} · {data.fields[k].length} 条</summary>{data.fields[k].map((s,i) => <div key={i}><blockquote>{s.quote}</blockquote><PaperPreview project={project} paper={paper.paper_id} page={s.page_no} version={data.version}/></div>)}{!data.fields[k].length && <p>可解析原文中未定位到披露内容。</p>}</details>)}
      <button className="action" disabled={busy || !Object.values(data.fields).some(v => v.length)} onClick={() => run(true)}>导入实验计划卡</button></>}
    <small role="status">{message}</small></details>;
}
