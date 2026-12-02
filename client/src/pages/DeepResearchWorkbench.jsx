import { runtimeEstimate } from '../utils/runtimeEstimate';
import ResearchReplay from '../components/ResearchReplay';
import ComparisonMatrix from '../components/ComparisonMatrix';
import { SaveExcerpt } from '../components/ProjectNotebook';
import { AddToDraft } from '../components/ProjectDraft';
import { useSearchParams } from 'react-router-dom';
import { useDraft, useProject } from '../context/ProjectContext';
import PaperPreview from '../components/PaperPreview';
import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Square,
  Download,
  RefreshCw,
  CheckCircle2,
  Circle,
  Loader2,
  AlertTriangle,
  ShieldCheck,
  FileText,
  Table2,
  BookOpen,
  History,
  ExternalLink,
  Sparkles,
} from 'lucide-react';
import { v2Api } from '../services/api';
import MarkdownRenderer from '../components/MarkdownRenderer';
import { WorkbenchOverview } from '../components/ProductGuide';
import { downloadBlob } from '../utils/download';

const STARTER_PROMPTS = [
  '调研面向 6G 网络智能运维的自适应 RAG 方法，比较技术路线、实验评价和研究空白',
  '梳理学术问答中论断核验方法的研究现状与证据缺口',
  '对比近两年长文档学术 PDF 解析与混合检索重排方案的精度与延迟权衡',
];

const stageAction = {
  queued: '正在排队', router: '选择调研方式', planner: '把问题拆为可检索的子问题',
  retriever: '查找论文和原文段落', analyst: '比较方法、数据与实验条件',
  judge: '判断材料能否回答问题', reflect: '为证据缺口寻找补充材料',
  writer: '把已有证据写成报告', verifier: '逐句核对论断和引用',
};

const PIPELINE_STAGES = [
  { key: 'planner', label: '任务规划', desc: '拆解子问题与检索词' },
  { key: 'retriever', label: '多源检索', desc: 'arXiv/OpenAlex + 项目库' },
  { key: 'analyst', label: '证据分析', desc: '抽取文献矩阵与论断' },
  { key: 'judge', label: '充分度评估', desc: '计算 S(t)=αR+βC+γE' },
  { key: 'reflect', label: '反思补搜', desc: '缺口定位与定向补搜' },
  { key: 'verifier', label: '报告与双层核验', desc: '元数据 + 论断语义核验' },
];

const activeStatus = status => ['queued', 'running'].includes(status);
const statusName = { queued: '排队中', running: '进行中', finished: '已完成', cancelled: '已取消', failed: '失败' };

function isAbstention(job, events) {
  return job?.status === 'finished' && (['insufficient_relevance','no_evidence'].includes(job.stop_reason)
    || events.some(e => e.type === 'artifact.ready' && e.payload?.abstained));
}
export function stageStatus(key, job, events, traces) {
  const stageEvents = events.filter(e => e.stage === key);
  const completed = traces.some(t => t.stage === key) ||
    stageEvents.some(e => !e.type.endsWith('.started'));
  if (key === 'verifier' && isAbstention(job, events)) return '证据不足';
  if (completed) return '已执行';
  if (key === 'reflect' && job.status === 'finished' && !stageEvents.length &&
      events.some(e => e.type === 'decision.made')) return '跳过';
  if (job.status === 'cancelled') return '已取消';
  if (job.status === 'failed') return '未完成';
  if (activeStatus(job.status)) return stageEvents.length || job.current_stage === key ? '进行中' : '等待';
  return '无阶段记录';
}

function verdictBadge(verdict) {
  const styles = {
    supported: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    partial: 'bg-amber-50 text-amber-700 border-amber-200',
    refuted: 'bg-red-50 text-red-700 border-red-200',
    insufficient: 'bg-gray-100 text-gray-700 border-gray-300',
    unverified: 'bg-slate-100 text-slate-600 border-slate-200',
  };
  const labels = {
    supported: '完全支持',
    partial: '部分支持',
    refuted: '存在冲突',
    insufficient: '证据不足',
    unverified: '待核验',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${
        styles[verdict] || styles.unverified
      }`}
    >
      {labels[verdict] || verdict}
    </span>
  );
}

function metaStatusBadge(status) {
  const ok = ['verified_doi', 'verified_arxiv', 'verified_title_match'].includes(status);
  const labelMap = {
    verified_doi: 'DOI 已核验',
    verified_arxiv: 'arXiv 已核验',
    verified_title_match: 'Crossref 标题匹配',
    network_error: '核验网络异常',
    not_found: '元数据未找到',
    unverified: '未核验',
    metadata_grounded: '元数据已关联',
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${
        ok
          ? 'bg-emerald-50 text-emerald-700'
          : status === 'network_error'
            ? 'bg-amber-50 text-amber-700'
            : 'bg-gray-100 text-gray-600'
      }`}
    >
      {labelMap[status] || status || '未核验'}
    </span>
  );
}

function MetricBar({ label, value }) {
  const pct = Math.max(0, Math.min(100, Math.round((Number(value) || 0) * 100)));
  return (
    <div>
      <div className="flex justify-between text-xs text-slate-600 mb-1">
        <span>{label}</span>
        <span className="font-mono font-semibold text-slate-800">{pct}%</span>
      </div>
      <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
        <div
          className="h-full bg-blue-600 rounded-full transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export default function DeepResearchWorkbench({ showTutorial, openGuide, guideStatus }) {
  const { project: selectedProjectId, selectProject, refresh } = useProject();
  const [params, setParams] = useSearchParams();
  const jobId = params.get('job');
  const [lastJob, rememberJob] = useDraft('lastJob', null);
  const [historyOpen, setHistoryOpen] = useState(() => window.innerWidth >= 1280);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1280px)');
    const update = () => setHistoryOpen(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [traces, setTraces] = useState([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [noteMessage, setNoteMessage] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const dialog = useRef(null);
  const opener = useRef(null);

  const paperIds = (params.get('papers') || '').split(',').filter(Boolean);
  const [planText, setPlanText] = useState(null);
  const [planning, setPlanning] = useState(false);
  const [projectOnly, setProjectOnly] = useState(false);
  const [jobs, setJobs] = useState([]);

  // Composer state
  const [query, setQuery, saveStatus] = useDraft('question', paperIds.length ? '比较所选论文的方法、实验条件和主要局限，并给出原文依据。' : '');
  const [mode, setMode] = useState('deep');
  const [yearFrom, setYearFrom] = useState('2023');
  const [yearTo, setYearTo] = useState('2026');
  const [maxIterations, setMaxIterations] = useState(2);
  const [maxPdfs, setMaxPdfs] = useState(3);

  // Active job / replay state
  const [activeJob, setActiveJob] = useState(null);
  const [events, setEvents] = useState([]);
  const [artifacts, setArtifacts] = useState([]);
  const [evidences, setEvidences] = useState([]);
  const [claims, setClaims] = useState([]);
  const [selectedEvLabel, setSelectedEvLabel] = useState(null);
  const [activeTab, setActiveTab] = useDraft('tab:' + jobId, 'report');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [exporting, setExporting] = useState('');

  const loadSidebarData = () => v2Api.listJobs().then(setJobs).catch(err => setError(err.message));
  useEffect(() => { loadSidebarData(); }, []);
  useEffect(() => {
    if (!jobId) { setActiveJob(null); setError(''); return; }
    const ac = new AbortController();
    let timer;
    let stream;
    let following = false;
    let attempt = 0;
    const valid = () => !ac.signal.aborted;
    setActiveJob(null);
    setArtifacts([]); setEvents([]); setTraces([]); setClaims([]); setEvidences([]);
    setSelectedEvLabel(null); setError(''); setComposerOpen(false);
    const reconnect = () => {
      if (!valid()) return;
      setError('实时连接中断，正在恢复任务…');
      clearTimeout(timer);
      timer = setTimeout(restore, 1200);
    };
    async function restore() {
      const current = ++attempt;
      try {
        const data = await v2Api.getJobArtifacts(jobId);
        if (!valid() || current !== attempt) return;
        const job = data.job;
        if (job.project_id !== selectedProjectId) { selectProject(job.project_id); return; }
        rememberJob({ id: jobId, project: job.project_id });
        setActiveJob(job);
        setArtifacts(data.artifacts || []); setEvidences(data.evidences || []);
        setClaims(data.claims || []); setTraces(data.traces || []); setEvents(data.events || []);
        setError('');
        following = activeStatus(job.status);
        if (!following) return;
        stream = new AbortController();
        const connection = stream;
        const interrupted = () => { if (!connection.signal.aborted) reconnect(); };
        await v2Api.streamJobEvents(jobId, {
          signal: connection.signal, lastEventId: data.events?.at(-1)?.seq,
          onEvent: ev => {
            if (!valid() || connection.signal.aborted) return;
            setEvents(prev => prev.some(p => p.seq === ev.seq) ? prev : [...prev, ev]);
            setActiveJob(prev => ({ ...prev, current_stage: ev.stage }));
          },
          onClose: interrupted,
          onError: interrupted,
        });
      } catch (err) {
        if (!valid() || current !== attempt) return;
        if (!err.status || err.status >= 500) reconnect();
        else setError('加载任务失败：' + err.message);
      }
    }
    function offline() {
      if (!following) return;
      ++attempt;
      stream?.abort();
      clearTimeout(timer);
      setError('网络已断开。恢复连接后将继续接收任务进度。');
    }
    function online() {
      if (!following) return;
      stream?.abort();
      clearTimeout(timer);
      restore();
    }
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    restore();
    return () => {
      ac.abort(); stream?.abort(); clearTimeout(timer);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
    };
  }, [jobId, retry, selectedProjectId, rememberJob, selectProject]);

  const openEvidence = (label, trigger = document.activeElement) => {
    opener.current = trigger;
    setSelectedEvLabel(label);
    if (!dialog.current.open) dialog.current.showModal();
  };
  const openJob = id => { setParams({ job: id }); if (window.innerWidth < 1280) setHistoryOpen(false); };

  const handleStartJob = async (e) => {
    e?.preventDefault();
    if (!query.trim()) {
      setError('请输入研究问题');
      return;
    }

    setError('');
    setSubmitting(true);

    setSelectedEvLabel(null);


    try {
      const payload = {
        query: query.trim(),
        mode,
        project_id: selectedProjectId || null,
        scope: { sub_questions: planText === null ? [] : planText.split('\n').map(x => x.trim()).filter(Boolean),
          project_only: projectOnly || paperIds.length > 0, paper_ids: paperIds },
        year_from: yearFrom ? Number(yearFrom) : null,
        year_to: yearTo ? Number(yearTo) : null,
        budget: {
          max_iterations: mode === 'fast' ? 0 : Number(maxIterations),
          max_pdfs: mode === 'fast' ? 0 : Number(maxPdfs),
          timeout_seconds: mode === 'deep' ? 600 : 300,
        },
      };
      if (planText !== null && (!payload.scope.sub_questions.length || payload.scope.sub_questions.length > 5)) {
        throw new Error('请保留 1–5 条子问题，每行一条。');
      }
      const job = await v2Api.createJob(payload);
      if (!mounted.current) return;
      openJob(job.job_id);
      refresh().catch(() => {});
      loadSidebarData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelJob = async () => {
    if (!activeJob?.job_id) return;
    try {
      await v2Api.cancelJob(activeJob.job_id);
      setActiveJob((prev) => (prev ? { ...prev, cancel_requested: true } : prev));
    } catch (err) {
      setError(`取消失败：${err.message}`);
    }
  };

  const handleExport = async (format) => {
    if (!activeJob?.job_id) return;
    setExporting(format);
    setError('');
    try {
      const { blob, filename } = await v2Api.exportJob(activeJob.job_id, format);
      downloadBlob(blob, filename);
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting('');
    }
  };

  // Derive structured views from artifacts & live SSE events
  const reportArtifact = artifacts.find((a) => a.type === 'report_markdown');
  const matrixArtifact = artifacts.find((a) => a.type === 'literature_matrix');
  const summaryArtifact = artifacts.find((a) => a.type === 'sufficiency_summary');
  const verifyArtifact = artifacts.find((a) => a.type === 'verification_summary');

  let matrixRows = [];
  try {
    matrixRows = matrixArtifact ? JSON.parse(matrixArtifact.content || '[]') : [];
  } catch {
    matrixRows = [];
  }

  let sufficiencySummary = {};
  try {
    sufficiencySummary = summaryArtifact ? JSON.parse(summaryArtifact.content || '{}') : {};
  } catch {
    sufficiencySummary = {};
  }

  let verifySummary = {};
  try {
    verifySummary = verifyArtifact ? JSON.parse(verifyArtifact.content || '{}') : {};
  } catch {
    verifySummary = {};
  }

  // Fallback to latest live SSE decision event while running
  const lastDecisionEvt = [...events].reverse().find((e) => e.type === 'decision.made');
  const liveSufficiency =
    sufficiencySummary?.sufficiency?.score_s !== undefined
      ? sufficiencySummary.sufficiency
      : lastDecisionEvt?.payload?.sufficiency || null;
  const missingGaps =
    sufficiencySummary?.missing_gaps || lastDecisionEvt?.payload?.missing_gaps || [];
  const planEvt = events.find((e) => e.type === 'plan.ready');
  const subQuestions =
    sufficiencySummary?.sub_questions || planEvt?.payload?.sub_questions || [];


  const isRunning = activeJob && ['queued', 'running'].includes(activeJob.status);
  useEffect(() => {
    if (!isRunning) return;
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - Date.parse(activeJob.created_at)) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isRunning, activeJob?.created_at]);
  const lastStageEvent = [...events].reverse().find(event => PIPELINE_STAGES.some(st => st.key === event.stage));
  const lastStageLabel = PIPELINE_STAGES.find(st => st.key === lastStageEvent?.stage)?.label || '排队';
  const selectedEvidence = evidences.find(ev => ev.label === selectedEvLabel);
  const reportReady = Boolean(reportArtifact);
  const [scrollPosition, saveScroll] = useDraft('position:' + jobId, 0);
  const restorePosition = useRef(scrollPosition);
  if (!reportReady) restorePosition.current = scrollPosition;
  useEffect(() => {
    if (!jobId || !reportReady) return;
    const main = document.getElementById('workspace-main');
    main.scrollTop = restorePosition.current;
    const record = () => saveScroll(main.scrollTop);
    main.addEventListener('scroll', record, { passive: true });
    return () => main.removeEventListener('scroll', record);
  }, [jobId, reportReady, saveScroll]);
  return (
    <div className="research-layout bg-slate-50 flex relative min-h-full">
      {/* Left History & Project Rail */}
      {historyOpen && <aside className="history-rail w-64 bg-white border-r border-slate-200 flex flex-col shrink-0">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
            <History className="w-4 h-4 text-blue-600" />
            <span>调研任务历史</span><button className="action" onClick={() => setHistoryOpen(false)}>收起</button>
          </div>
          <button
            onClick={loadSidebarData}
            title="刷新任务列表"
            className="text-slate-400 hover:text-blue-600"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {jobs.length === 0 ? (
            <p className="text-xs text-slate-400 p-3 text-center">
              暂无历史调研任务
            </p>
          ) : (
            jobs.filter(j => !selectedProjectId || j.project_id === selectedProjectId).map((j) => {
              const active = activeJob?.job_id === j.job_id;
              return (
                <button
                  key={j.job_id}
                  onClick={() => openJob(j.job_id)}
                  className={`w-full text-left p-2.5 rounded-lg border text-xs transition-colors ${
                    active
                      ? 'bg-blue-50 border-blue-200 text-blue-900'
                      : 'bg-white border-slate-100 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="font-medium line-clamp-2">{j.query}</div>
                  <div className="flex items-center justify-between mt-1.5 text-[11px] text-slate-500">
                    <span className="uppercase">{j.mode}</span>
                    <span
                      className={
                        j.status === 'finished'
                          ? 'text-emerald-600 font-medium'
                          : j.status === 'failed'
                            ? 'text-red-600'
                            : 'text-blue-600'
                      }
                    >
                      {statusName[j.status] || j.status}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>}

      {/* Center Main Workbench */}
      <div className="flex-1 min-w-0 p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <button className="action" aria-expanded={historyOpen} onClick={() => setHistoryOpen(!historyOpen)}>任务历史</button>
          <button className="action" onClick={showTutorial}>{guideStatus ? '重看示例' : '查看已完成示例'}</button>
          {!jobId && lastJob?.project === selectedProjectId && <button className="action" onClick={() => openJob(lastJob.id)}>继续上次项目</button>}
          {activeJob && !isRunning && <button className="action" onClick={() => setComposerOpen(!composerOpen)}>{composerOpen ? '收起提问' : '发起新调研'}</button>}
        </div>
        <h1 className="text-2xl font-bold text-slate-900">{activeJob?.query || '你想研究什么问题？'}</h1>
        {!activeJob && <p className="text-sm text-slate-600">围绕一个研究问题，整理相关论文、比较研究方法，并查看结论的原文依据。</p>}
        {!jobId && <ResearchReplay />}
        {(!jobId || composerOpen) &&
        <form
          onSubmit={handleStartJob}
          className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3"
        >
          <textarea
            aria-label="研究问题" rows={2}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPlanText(null); }} disabled={planning}
            placeholder="输入你的科研调研问题（例如：调研面向 6G 网络智能运维的自适应 RAG 方法，比较技术路线、实验评价和研究空白）"
            className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />

          <div className="flex flex-wrap gap-1.5">
            {STARTER_PROMPTS.map((sp, i) => (
              <button
                key={sp}
                type="button"
                onClick={() => { setQuery(sp); setPlanText(null); }} disabled={planning}
                className="text-xs px-2.5 py-1 rounded-full bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-600 transition-colors"
              >
                {['比较方法', '梳理现状', '核查实验结果'][i]}
              </button>
            ))}
          </div>

          {paperIds.length > 0 && <p>仅比较本项目选中的 {paperIds.length} 篇论文</p>}
          {planText !== null && <label className="block text-sm">确认子问题，每行一条
            <textarea className="textarea-field mt-1" rows={4} value={planText} onChange={e => setPlanText(e.target.value)} />
            <button type="button" className="action" onClick={() => setPlanText(null)}>恢复自动规划</button>
          </label>}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
              <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setMode('fast')}
                  className={`px-3 py-1 rounded-md font-medium ${
                    mode === 'fast'
                      ? 'bg-white text-blue-700 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  快速调研（摘要级）
                </button>
                <button
                  type="button"
                  onClick={() => setMode('deep')}
                  className={`px-3 py-1 rounded-md font-medium ${
                    mode === 'deep'
                      ? 'bg-white text-blue-700 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  深度调研（全文+反思+核验）
                </button>
              </div>

              <details><summary>研究范围</summary><div className="grid gap-2 mt-2"><div className="flex items-center gap-1.5">
                <span>年份</span>
                <input
                  type="number"
                  aria-label="起始年份" value={yearFrom}
                  onChange={(e) => setYearFrom(e.target.value)}
                  className="w-16 border border-slate-200 rounded px-1.5 py-1 text-xs"
                />
                <span>-</span>
                <input
                  type="number"
                  aria-label="结束年份" value={yearTo}
                  onChange={(e) => setYearTo(e.target.value)}
                  className="w-16 border border-slate-200 rounded px-1.5 py-1 text-xs"
                />
              </div>

              {mode === 'deep' && (
                <>
                  <label className="flex items-center gap-1">
                    <span>最大补搜轮次</span>
                    <select
                      value={maxIterations}
                      onChange={(e) => setMaxIterations(Number(e.target.value))}
                      className="border border-slate-200 rounded px-1.5 py-1 text-xs"
                    >
                      <option value={0}>0</option>
                      <option value={1}>1</option>
                      <option value={2}>2</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-1">
                    <span>精读 PDF 上限</span>
                    <select
                      value={maxPdfs}
                      onChange={(e) => setMaxPdfs(Number(e.target.value))}
                      className="border border-slate-200 rounded px-1.5 py-1 text-xs"
                    >
                      <option value={0}>0（仅摘要）</option>
                      <option value={3}>3 篇</option>
                      <option value={5}>5 篇</option>
                    </select>
                  </label>
                </>
              )}</div>{selectedProjectId && <label><input type="checkbox" checked={projectOnly || paperIds.length > 0} disabled={paperIds.length > 0} onChange={e => setProjectOnly(e.target.checked)} /> 只用本项目材料</label>}</details>
            </div>

            <div className="flex items-center gap-2"><small>{query && saveStatus}</small>
              <button type="button" className="action" disabled={!query.trim() || planning || submitting} onClick={async () => {
                setPlanning(true); setError('');
                try { const data = await v2Api.previewPlan({ query, year_from: Number(yearFrom) || null, year_to: Number(yearTo) || null }); setPlanText(data.sub_questions.join('\n')); }
                catch (err) { setError(err.message); } finally { setPlanning(false); }
              }}>{planning ? '正在规划…' : '先确认子问题'}</button>
              {isRunning && (
                <button
                  type="button"
                  onClick={handleCancelJob}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-red-50 text-red-700 hover:bg-red-100 border border-red-200"
                >
                  <Square className="w-3.5 h-3.5" />
                  停止任务
                </button>
              )}
              <button
                type="submit"
                disabled={planning || submitting || isRunning}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {submitting || isRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                {isRunning ? '调研执行中…' : '开始调研'}
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-500">{runtimeEstimate(mode)}。本次时间上限 {mode === "deep" ? "10" : "5"} 分钟。</p>
        </form>}
        {!activeJob && !jobId && (
          <WorkbenchOverview onStartTutorial={showTutorial} onOpenGuide={openGuide} />
        )}

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span role="alert">{error}</span>{jobId && <button className="action" onClick={() => setRetry(v => v + 1)}>重试</button>}
          </div>
        )}

        {isRunning && <div role="status" className="card flex flex-wrap gap-3 items-center"><strong>{stageAction[activeJob.current_stage] || "正在处理任务"} · 已用 {elapsed} 秒</strong>
          <span>{runtimeEstimate(activeJob.mode)}</span>
          <span>{events.filter(ev => ev.type === 'evidence.updated').at(-1)?.payload?.papers_count ?? 0} 篇论文</span>
          <span>{lastDecisionEvt?.payload?.reason || '等待检索结果'}</span>
          <button className="action" disabled={activeJob.cancel_requested} onClick={handleCancelJob}>停止任务</button></div>}
        {activeJob?.status === 'failed' && <p role="alert" className="card">调研未完成。{activeJob.error_message || '服务暂时不可用。'} 已有记录可在任务进度中查看，可从「发起新调研」重试。</p>}
        {activeJob?.status === 'cancelled' && <p role="status" className="card">已停止调研。最后记录的阶段为 {lastStageLabel}。</p>}
        {isAbstention(activeJob, events) && <p role="status" className="card">证据不足。当前材料无法直接回答这个问题，可以缩小研究范围或补充项目 PDF。</p>}
        {/* Deliverables Tabs */}
        {activeJob && (reportArtifact || matrixRows.length > 0 || claims.length > 0) && (
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  onClick={() => setActiveTab('report')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                    activeTab === 'report'
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  调研报告
                </button>
                <button
                  onClick={() => setActiveTab('matrix')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                    activeTab === 'matrix'
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  文献矩阵 ({matrixRows.length})
                </button>
                <button
                  onClick={() => setActiveTab('claims')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                    activeTab === 'claims'
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  论断与核验表 ({claims.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { fmt: 'md', label: 'Markdown' },
                  { fmt: 'docx', label: 'Word' },
                  { fmt: 'latex', label: 'LaTeX ZIP' },
                  { fmt: 'bibtex', label: 'BibTeX' },
                ].map(({ fmt, label }) => (
                  <button
                    key={fmt}
                    onClick={() => handleExport(fmt)}
                    disabled={!!exporting}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-xs text-slate-700"
                  >
                    <Download className="w-3 h-3" />
                    {exporting === fmt ? '导出中…' : label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-5">
              {activeTab === 'report' && (
                <div className="space-y-4">
                  {evidences.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pb-3 border-b border-slate-100">
                      <span className="text-xs text-slate-500 mr-1">快速查看原文证据：</span>
                      {evidences.map((ev) => (
                        <button
                          key={ev.evidence_id}
                          onClick={() => openEvidence(ev.label)}
                          className={`px-2 py-0.5 rounded text-xs font-mono border transition-colors ${
                            selectedEvidence?.label === ev.label
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
                          }`}
                        >
                          [{ev.label}]
                        </button>
                      ))}
                    </div>
                  )}
                  <MarkdownRenderer evidences={evidences} onCitation={openEvidence} content={reportArtifact?.content || '暂无报告内容'} />
                </div>
              )}

              {activeTab === 'matrix' && <ComparisonMatrix key={jobId} rows={matrixRows} evidences={evidences}
                job={jobId} onCitation={openEvidence} />}
              {activeTab === 'claims' && (
                <div className="space-y-4">
                  {verifySummary.total_claims !== undefined && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-xs text-slate-500">引用元数据有效率</div>
                        <div className="text-xl font-bold text-slate-900 mt-0.5">
                          {Math.round((verifySummary.citation_validity_rate || 0) * 100)}%
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                        <div className="text-xs text-emerald-700">核心论断支持率</div>
                        <div className="text-xl font-bold text-emerald-800 mt-0.5">
                          {Math.round((verifySummary.claim_support_rate || 0) * 100)}%
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
                        <div className="text-xs text-amber-700">部分支持 / 需降级</div>
                        <div className="text-xl font-bold text-amber-800 mt-0.5">
                          {verifySummary.partial_count || 0}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-red-50 border border-red-200">
                        <div className="text-xs text-red-700">冲突 / 证据不足</div>
                        <div className="text-xl font-bold text-red-800 mt-0.5">
                          {(verifySummary.refuted_count || 0) +
                            (verifySummary.insufficient_count || 0)}
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {claims.map((cl) => (
                      <div
                        key={cl.full_claim_id || cl.claim_id}
                        className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-slate-700">
                              {cl.claim_id}
                            </span>
                            {verdictBadge(cl.verdict)}
                            <span className="text-slate-400">
                              置信度 {Math.round((cl.confidence || 0) * 100)}%
                            </span>
                          </div>
                          <div className="flex gap-1">
                            {(cl.evidence_ids || []).map((eid) => (
                              <button
                                key={eid}
                                onClick={() => openEvidence(eid)}
                                className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-mono hover:bg-blue-100"
                              >
                                [{eid}]
                              </button>
                            ))}
                          </div>
                        </div>
                        <p className="text-sm text-slate-800">{cl.text}</p>
                        {cl.revised_from && (
                          <p className="text-xs text-amber-700 bg-amber-50 px-2.5 py-1 rounded">
                            修正前原句：{cl.revised_from}
                          </p>
                        )}
                        {cl.notes && <p className="text-slate-500">核验说明：{cl.notes}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        {/* Execution Stepper & Live Events */}
        {activeJob && (
          <details key={activeJob.status} open={Boolean(isRunning)} className="bg-white rounded-xl border p-4 space-y-3"><summary className="cursor-pointer">任务进度 · {isAbstention(activeJob, events) ? "证据不足" : statusName[activeJob.status]}</summary>
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-semibold text-slate-800">
                {isRunning ? "已用 " + elapsed + " 秒" : "执行记录"}

              </span>
              <span>任务编号 {activeJob.job_id}</span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2">
              {PIPELINE_STAGES.map(st => {
                const state = stageStatus(st.key, activeJob, events, traces);
                const done = state === '已执行';
                const current = state === '进行中';
                return (
                  <div
                    key={st.key}
                    className={`p-2.5 rounded-lg border text-xs ${
                      done
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                        : current
                          ? 'bg-blue-50 border-blue-300 text-blue-900'
                          : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-medium">
                      {done ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : current ? (
                        <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                      )}
                      <span className="truncate">{st.label}</span>
                    </div>
                    <p className="text-[11px] opacity-75 mt-0.5 truncate">{state}</p>
                  </div>
                );
              })}
            </div>

            {subQuestions.length > 0 && (
              <div className="bg-slate-50 rounded-lg p-3 text-xs">
                <div className="font-medium text-slate-700 mb-1">拆解研究子问题：</div>
                <ul className="list-disc pl-4 space-y-0.5 text-slate-600">
                  {subQuestions.map((sq, i) => (
                    <li key={i}>{sq}</li>
                  ))}
                </ul>
              </div>
            )}

            {events.length > 0 && (
              <details className="text-xs text-slate-600">
                <summary className="cursor-pointer text-blue-700 font-medium">
                  查看实时结构化事件日志（{events.length} 条）
                </summary>
                <div className="mt-2 max-h-40 overflow-y-auto space-y-1 bg-slate-900 text-slate-100 rounded-lg p-3 font-mono text-[11px]">
                  {events.map((ev) => (
                    <div key={ev.seq}>
                      <span className="text-slate-400">#{ev.seq}</span>{' '}
                      <span className="text-sky-300">[{ev.type}]</span>{' '}
                      <span>{JSON.stringify(ev.payload)}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </details>
        )}

      </div>

      {/* Right Evidence & Decision Drawer */}
      <dialog ref={dialog} aria-label="原文证据" onClose={() => { setSelectedEvLabel(null); opener.current?.focus(); }} className="evidence-dialog space-y-4"><button className="action" onClick={() => dialog.current.close()}>关闭并返回原句</button>
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <BookOpen className="w-4 h-4 text-blue-600" />
          <span>证据检查与动态决策</span>
        </div>

        {/* Selected Evidence Details */}
        {selectedEvidence ? (
          <div className="p-3.5 rounded-xl border border-slate-200 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-mono font-bold text-blue-700 text-sm">
                原文证据 [{selectedEvidence.label}]
              </span>
              {metaStatusBadge(selectedEvidence.verified_status)}
            </div>

            <div className="font-semibold text-slate-900 text-sm leading-snug">
              {selectedEvidence.paper_title || '未命名文献'}
            </div>

            <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600">
              <span className="px-2 py-0.5 rounded bg-slate-100">
                {selectedEvidence.source_kind === 'full_text' ? '全文 PDF 定位' : '摘要级证据'}
              </span>
              {selectedEvidence.paper_year && (
                <span className="px-2 py-0.5 rounded bg-slate-100">
                  {selectedEvidence.paper_year}
                </span>
              )}
              {selectedEvidence.page_no && (
                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
                  第 {selectedEvidence.page_no} 页
                </span>
              )}
              {selectedEvidence.char_end > selectedEvidence.char_start && (
                <span className="px-2 py-0.5 rounded bg-slate-100 font-mono">
                  offset {selectedEvidence.char_start}–{selectedEvidence.char_end}
                </span>
              )}
            </div>

            {selectedEvidence.section && (
              <div className="text-slate-600">
                <span className="font-medium text-slate-700">章节：</span>
                {selectedEvidence.section}
              </div>
            )}

            <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200 text-slate-800 leading-relaxed">
              <div className="text-[11px] font-semibold text-amber-800 mb-1">原文命中片段</div>
              {selectedEvidence.quote}
            </div>

            <SaveExcerpt key={selectedEvidence.evidence_id} evidence={{...selectedEvidence, job_id: jobId, version: selectedEvidence.version || reportArtifact?.citation_map?.[selectedEvidence.label]?.version}}/>
            <AddToDraft evidence={{...selectedEvidence, job_id: jobId, version: selectedEvidence.version || reportArtifact?.citation_map?.[selectedEvidence.label]?.version}}/>
            {selectedEvidence.source_kind === 'full_text' && <PaperPreview key={selectedEvidence.evidence_id} project={activeJob?.project_id} paper={selectedEvidence.paper_id} page={selectedEvidence.page_no} version={selectedEvidence.version || reportArtifact?.citation_map?.[selectedEvidence.label]?.version} />}
            {!selectedEvidence.source_url && selectedEvidence.source_kind !== 'full_text' && <p>仅有摘要片段，暂无可打开的全文来源。</p>}
            {selectedEvidence.context &&
              selectedEvidence.context !== selectedEvidence.quote && (
                <details className="text-slate-600">
                  <summary className="cursor-pointer font-medium text-blue-700">
                    展开上下文（父块/邻块）
                  </summary>
                  <p className="mt-1.5 p-2 rounded bg-slate-50 border border-slate-200 whitespace-pre-wrap">
                    {selectedEvidence.context}
                  </p>
                </details>
              )}

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <span>
                RRF: {Number(selectedEvidence.retrieval_score || 0).toFixed(4)}
                {selectedEvidence.rerank_score !== null &&
                selectedEvidence.rerank_score !== undefined
                  ? ` · Rerank: ${Number(selectedEvidence.rerank_score).toFixed(3)}`
                  : ''}
              </span>
              {selectedEvidence.source_url && (
                <a
                  href={selectedEvidence.source_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                >
                  来源链接 <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-xl border border-dashed border-slate-200 text-xs text-slate-400 text-center">
            运行调研任务或选择历史任务后，可在此检查每条引用的原文页码、偏移位置与核验状态。
          </div>
        )}
        {/* Sufficiency Panel */}
        <details><summary>查看证据覆盖情况</summary><div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">综合充分度 S(t)</span>
            <span className="text-sm font-mono font-bold text-blue-700">
              {liveSufficiency?.score_s !== undefined
                ? `${Math.round(liveSufficiency.score_s * 100)}%`
                : '--'}
            </span>
          </div>
          {liveSufficiency ? <><p className="text-xs">已找到材料的子问题</p><ul className="list-disc pl-4 text-xs">{(liveSufficiency.covered_sub_questions || []).map(i => <li key={i}>{subQuestions[i]}</li>)}</ul>
          <MetricBar label="相关性 R(t)" value={liveSufficiency?.relevance_r} />
          <MetricBar label="子问题覆盖率 C(t)" value={liveSufficiency?.coverage_c} />
          <MetricBar label="证据可信度 E(t)" value={liveSufficiency?.credibility_e} /></> : <p>等待检索</p>}

          {liveSufficiency?.decision_reason && (
            <div className="pt-2 border-t border-slate-200 text-xs text-slate-600">
              <span className="font-semibold text-slate-800">当前决策：</span>
              {liveSufficiency.decision_reason}
            </div>
          )}

          {missingGaps.length > 0 && (
            <div className="pt-2 border-t border-slate-200 text-xs">
              <div className="font-semibold text-amber-700 mb-1">已识别证据缺口：</div>
              <small role="status">{noteMessage}</small>
              <ul className="list-disc pl-4 space-y-0.5 text-slate-600">
                {missingGaps.slice(0, 4).map((g, idx) => (
                  <li key={idx}>{g} <button className="action" onClick={async () => {
                    try { await v2Api.addNote(selectedProjectId, 'gap', {text:g,job:jobId}); setNoteMessage('已保存到项目研究记录'); }
                    catch (err) { setNoteMessage(err.message); }
                  }}>记为待办</button></li>
                ))}
              </ul>
            </div>
          )}
        </div></details>
      </dialog>
    </div>
  );
}
