import { useAuth } from '../context/AuthContext';
import { useEffect, useState } from 'react';
import { useProject, useDraft } from '../context/ProjectContext';
import { crawlApi, v2Api } from '../services/api';
import { Link } from 'react-router-dom';
import { Search, FileText, AlertCircle, Download, Target } from 'lucide-react';
import { downloadMarkdown } from '../utils/download';
import LoadingSpinner from '../components/LoadingSpinner';
import MarkdownRenderer from '../components/MarkdownRenderer';

const SOURCE_OPTIONS = [
  { value: 'arxiv', label: 'Arxiv' },
  { value: 'google_scholar', label: 'Google Scholar' },
];

const currentYear = new Date().getFullYear();

export default function ResearchPage() {
  const { site } = useAuth();
  const [query, setQuery] = useDraft('search-query');
  const [sources, setSources] = useState(['arxiv']);
  const [maxResults, setMaxResults] = useState(10);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState(null);
  const [papers, setPapers] = useDraft('search-results', []);
  const { project } = useProject();
  const [saved, setSaved] = useState([]);
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [readingMessage, setReadingMessage] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (project) v2Api.listProjectPapers(project).then(data => setSaved(data.papers)).catch(e => setError(e.message));
  }, [project]);
  const batchSave = async status => {
    setBusy(true); setError(''); setReadingMessage('');
    try {
      let reused = 0;
      for (const i of picked) {
        const p = papers[i];
        const savedPaper = await v2Api.saveReading(project, { status, reason: status === 'excluded' ? reason : '',
          paper: { title: p.title, authors: p.authors || [], doi: p.doi, year: parseInt(p.year || p.published) || null,
            arxiv_id: p.arxivId, abstract: p.abstract || '', source_url: p.link || p.pdfUrl || '', source_kind: p.source || 'online' } });
        if (savedPaper.reused) reused++;
      }
      const summary = '已更新 ' + picked.length + ' 篇';
      setReadingMessage(summary + (reused ? '，其中 ' + reused + ' 篇沿用项目里的已有记录。' : '。'));
      setPicked([]);
    } catch (e) { setError(e.message); }
    finally {
      try { setSaved((await v2Api.listProjectPapers(project)).papers); } catch (e) { setError(e.message); }
      setBusy(false);
    }
  };
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const [mode, setMode] = useState('search'); // 'report' | 'search' | 'precise'

  // 精确调研字段
  const [scenario, setScenario] = useState('');
  const [goal, setGoal] = useState('');

  const toggleSource = (src) => {
    setSources((prev) =>
      prev.includes(src) ? prev.filter((s) => s !== src) : [...prev, src]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!query.trim() || sources.length === 0) return;

    setPicked([]);
    setLoading(true); setSearched(true);
    setError('');
    setReport(null);
    setPapers([]);

    try {
      const params = {
        query,
        sources,
        maxResults,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      };

      if (mode === 'report') {
        const data = await crawlApi.generateReport(params);
        setReport(data.report);
        setPapers(data.papers || []);
      } else if (mode === 'precise') {
        const data = await crawlApi.preciseReport({
          ...params,
          scenario,
          goal,
        });
        setReport(data.report);
        setPapers(data.papers || []);
      } else {
        const data = await crawlApi.search(params);
        const allPapers = Object.values(data.results).flat();
        setPapers(allPapers);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const modeBtn = (value, label) => (
    <button
      type="button"
      onClick={() => setMode(value)}
      className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
        mode === value
          ? 'bg-primary-100 border-primary-300 text-primary-700'
          : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <h2 className="text-2xl font-bold mb-1">找论文</h2>
      <p className="text-gray-500 text-sm mb-6">
        {site?.publicDemo ? '搜索 arXiv 和 Google Scholar，把相关文献纳入当前项目。' : '搜索 arXiv、Google Scholar 等来源，支持多关键词检索，基于摘要快速生成简要调研报告'}
      </p>

      <form onSubmit={handleSubmit} className="card mb-6">
        <div className="mb-4">
          <label className="block text-sm font-medium text-gray-700 mb-1">
            研究方向 / 关键词（支持多个，用逗号分隔）
          </label>
          <input
            type="text"
            className="input-field"
            placeholder="例如：large language model agent, diffusion model（多关键词用逗号分隔）"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap gap-4 mb-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              数据源
            </label>
            <div className="flex gap-2">
              {SOURCE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => toggleSource(opt.value)}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
                    sources.includes(opt.value)
                      ? 'bg-primary-100 border-primary-300 text-primary-700'
                      : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {mode !== 'precise' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                每源数量
              </label>
              <select
                className="input-field w-24"
                value={maxResults}
                onChange={(e) => setMaxResults(Number(e.target.value))}
              >
                {[5, 10, 15, 20].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              时间范围
            </label>
            <div className="flex items-center gap-2">
              <select
                className="input-field w-28"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
              >
                <option value="">起始年份</option>
                {Array.from({ length: 30 }, (_, i) => currentYear - i).map((y) => (
                  <option key={y} value={`${y}-01-01`}>{y}</option>
                ))}
              </select>
              <span className="text-gray-400">~</span>
              <select
                className="input-field w-28"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
              >
                <option value="">结束年份</option>
                {Array.from({ length: 30 }, (_, i) => currentYear - i).map((y) => (
                  <option key={y} value={`${y}-12-31`}>{y}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              模式
            </label>
            <div className="flex gap-2">
              {!site?.publicDemo && modeBtn('report', '生成报告')}
              {modeBtn('search', '仅搜索')}
              {!site?.publicDemo && modeBtn('precise', '精确调研')}
            </div>
          </div>
        </div>

        {mode === 'precise' && (
          <div className="mb-4 p-4 bg-blue-50 border border-blue-200 rounded-lg space-y-3">
            <div className="flex items-center gap-2 text-sm font-medium text-blue-700 mb-1">
              <Target className="w-4 h-4" />
              精确调研参数（每源仅检索 5 篇高相关论文）
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                应用场景
              </label>
              <input
                type="text"
                className="input-field"
                placeholder="例如：自动驾驶中的目标检测"
                value={scenario}
                onChange={(e) => setScenario(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                研究目标
              </label>
              <input
                type="text"
                className="input-field"
                placeholder="例如：提高小目标检测在雨雾天气下的鲁棒性"
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
              />
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={loading || !query.trim() || sources.length === 0}
          className="btn-primary flex items-center gap-2"
        >
          <Search className="w-4 h-4" />
          {loading
            ? '搜索中...'
            : mode === 'report'
              ? '生成调研报告'
              : mode === 'precise'
                ? '开始精确调研'
                : '搜索论文'}
        </button>
      </form>

      {loading && (
        <div className="card flex justify-center py-12">
          <LoadingSpinner
            text={
              mode === 'precise'
                ? '正在精确检索并生成深度调研报告...'
                : mode === 'report'
                  ? '正在检索论文并生成调研报告，请稍候...'
                  : '正在检索论文...'
            }
          />
        </div>
      )}

      {error && (
        <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700 mb-6">
          <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {report && (
        <div className="card mb-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <FileText className="w-5 h-5 text-primary-600" />
              {mode === 'precise' ? '精确调研报告' : '调研报告'}
            </h3>
            <button
              onClick={() =>
                downloadMarkdown(
                  report,
                  `调研报告_${query}_${new Date().toISOString().slice(0, 10)}.md`
                )
              }
              className="btn-secondary flex items-center gap-1 text-sm"
            >
              <Download className="w-4 h-4" />
              下载报告
            </button>
          </div>
          <MarkdownRenderer content={report} />
        </div>
      )}

      {searched && !loading && !error && !report && !papers.length && <p role="status">没有找到匹配论文，可以调整年份或检索词再试。</p>}
      {papers.length > 0 && (
        <div className="card">
          <h3 className="text-lg font-semibold mb-4">
            检索到 {papers.length} 篇论文
          </h3>
          {readingMessage && <p role="status" className="mb-3 text-sm text-slate-600">{readingMessage}</p>}
          <div className="flex flex-wrap gap-2 items-center text-sm my-4">
            {project ? <><span>已选 {picked.length} 篇</span>
              {[['included','纳入项目'],['later','稍后读'],['excluded','排除']].map(([key,label]) =>
                <button key={key} disabled={!picked.length || busy} className="btn-secondary" onClick={() => batchSave(key)}>{label}</button>)}
              <input aria-label="排除原因" value={reason} onChange={e => setReason(e.target.value)} placeholder="排除原因（可选）"/>
              <Link className="action" to="/library">查看项目清单</Link></> : <Link className="action" to="/library">先创建或选择项目即可收藏</Link>}
          </div>
          <div className="space-y-4">
            {papers.map((paper, index) => (
              <div
                key={index}
                className="border border-gray-200 rounded-lg p-4 hover:bg-gray-50 transition-colors"
              >
                <label className="font-medium text-primary-700"><input type="checkbox" disabled={busy} checked={picked.includes(index)} onChange={e => setPicked(e.target.checked ? [...picked, index] : picked.filter(i => i !== index))}/> {paper.title}</label>
                {saved.filter(p => p.title === paper.title || (paper.doi && p.doi === paper.doi) || (paper.arxivId && p.arxiv_id === paper.arxivId.replace(/v\d+$/, ''))).slice(0,1)
                  .map(p => <small key={p.paper_id} className="ml-2">{({included:'已纳入',later:'稍后读',excluded:'已排除'})[p.reading_status] || '已入库'}</small>)}
                <p className="text-sm text-gray-500 mt-1">
                  {(paper.authors || []).join(', ')}
                  {paper.year || paper.published
                    ? ` · ${paper.year || paper.published?.slice(0, 4)}`
                    : ''}
                  {paper.source ? ` · ${paper.source}` : ''}
                </p>
                {paper.abstract && (
                  <p className="text-sm text-gray-600 mt-2 line-clamp-3">
                    {paper.abstract}
                  </p>
                )}
                {(paper.pdfUrl || paper.link) && (
                  <a
                    href={paper.pdfUrl || paper.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-sm text-primary-600 hover:underline mt-2 inline-block"
                  >
                    查看原文
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
