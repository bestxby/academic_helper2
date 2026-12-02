const sourceKey = s => JSON.stringify([s.paper_id,s.version,s.page_no,s.quote]);
export function briefing(notes) {
  const refs = new Map();
  const records = notes.map(({kind,body}) => {
    const cites = (body.sources || []).map(s => {
      const key = sourceKey(s);
      if (!refs.has(key)) refs.set(key,{...s, mark:'E' + String(refs.size + 1).padStart(2,'0')});
      const ref = refs.get(key);
      return '[' + ref.mark + '] ' + (ref.page_no ? 'p.' + ref.page_no : '摘要或无页码');
    });
    const lines = [body.text, ...['dataset','baseline','metric'].filter(k => body[k]).map(k => body[k]), !body.text && body.sources?.[0]?.quote].filter(Boolean);
    return {kind, text:lines.join('\n'), cites};
  });
  const slide = (title,items,empty) => ({
    title, body:items.map(r => r.text + ' ' + r.cites.join(' ')).join('\n') || empty,
    notes:items.map(r => r.text + '\n' + r.cites.join(' ')).join('\n\n') || empty
  });
  const select = (...kinds) => records.filter(r => kinds.includes(r.kind));
  const references = [...refs.values()].map(s => '['+s.mark+'] '+s.paper_title+' · '+(s.page_no ? 'PDF p.'+s.page_no : '摘要或无页码') + (s.version ? ' · 版本 '+s.version.slice(0,8) : '') + (s.source_url ? ' · '+s.source_url : ''));
  return [
    {title:'本周研究进展',body:'本次讨论选取了 '+notes.length+' 条项目记录，关联 '+refs.size+' 段证据。',notes:'介绍本次汇报的研究问题和材料范围。'},
    slide('方法比较与进展',select('weekly','update','excerpt','hypothesis'),'尚未选入方法或进展记录。'),
    slide('原文依据',records.filter(r => r.cites.length),'当前记录缺少原文依据。'),
    slide('分歧与待证问题',select('gap','cell','feedback'),'尚未记录分歧，可在组会上补充。'),
    slide('下一步实验',select('hypothesis','feedback'),'待补充实验计划与比较基线。'),
    {title:'来源索引',body:references.join('\n') || '未关联来源。',notes:[...refs.values()].map((s,i) => references[i]+'\n'+s.quote+'\n'+[s.paper_id,s.version,s.job_id,s.label].filter(Boolean).join(' · ')).join('\n\n') || '请补充原文摘录。'}
  ];
}

export async function exportBriefing(outline) {
  const {default:PptxGenJS} = await import('pptxgenjs');
  const deck = new PptxGenJS();
  deck.layout = 'LAYOUT_WIDE'; deck.title = '项目组会汇报'; deck.author = '研途 ResearchPilot';
  for (const [i,item] of outline.entries()) {
    const slide = deck.addSlide();
    slide.background = {color:'F8FAFC'};
    slide.addText(item.title,{x:0.7,y:0.6,w:12,h:0.8,fontFace:'Noto Sans CJK SC',fontSize:30,bold:true,color:'173E50',fit:'shrink'});
    const lines = item.body.split('\n');
    let shown = lines.slice(0,7).map(l => l.length > 135 ? l.slice(0,132)+'…' : l).join('\n');
    const shortened = shown !== item.body;
    if (shortened) shown += '\n完整记录见本页演讲备注。';
    slide.addText(shown,{x:0.75,y:1.65,w:11.85,h:4.85,fontFace:'Noto Sans CJK SC',fontSize:21,color:'183645',breakLine:false,fit:'shrink',valign:'top',paraSpaceAfterPt:10});
    slide.addText('研途  ·  组会记录                                      '+(i+1)+' / '+outline.length,{x:0.75,y:6.9,w:12,h:0.3,fontSize:12,color:'527578'});
    slide.addNotes([item.notes,shortened ? item.body : ''].filter(Boolean).join('\n\n') || item.title);
  }
  return deck.write({outputType:'blob'});
}
