import { useAuth } from '../context/AuthContext';
import Reproduction from '../components/Reproduction';
import { useEffect, useState } from 'react';
import {
  FolderPlus,
  Upload,
  Search,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Loader2,
} from 'lucide-react';
import { useProject } from '../context/ProjectContext';
import { Link, useNavigate } from 'react-router-dom';
import { AddToDraft } from '../components/ProjectDraft';
import ProjectNotebook, { SaveExcerpt } from '../components/ProjectNotebook';
import PaperPreview from '../components/PaperPreview';
import { v2Api } from '../services/api';

export default function LibraryPage() {
  const { site } = useAuth();
  const { project: activeProjectId, selectProject, refresh } = useProject();
  const [newTitle, setNewTitle] = useState('');
  const [picked, setPicked] = useState([]);
  const navigate = useNavigate();
  const [papers, setPapers] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!activeProjectId) return;
    let active = true;
    v2Api.listProjectPapers(activeProjectId).then(res => { if (active) setPapers(res.papers); })
      .catch(err => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [activeProjectId]);

  const handleCreateProject = async (e) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setError('');
    try {
      const proj = await v2Api.createProject(newTitle.trim(), '');
      setNewTitle('');
      await refresh();
      selectProject(proj.project_id);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleUploadPdf = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeProjectId) return;
    setUploading(true);
    setUploadMsg('');
    setError('');
    try {
      const res = await v2Api.uploadProjectPaper(activeProjectId, file, {
        title: file.name.replace(/\.pdf$/i, ''),
      });
      setUploadMsg(
        `入库成功：《${res.title}》 | 状态=${res.full_text_status} | 页数=${res.page_count} | 切片=${res.chunk_count}` +
          (res.quality_warning ? `（提示：${res.quality_warning}）` : '')
      );
      setPapers((await v2Api.listProjectPapers(activeProjectId)).papers);
    } catch (err) {
      setError(`上传解析失败：${err.message}`);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSearch = async (e) => {
    e.preventDefault();
    if (!activeProjectId || !searchQuery.trim()) return;
    setSearching(true); setSearchResult(null);
    setError('');
    try {
      const res = await v2Api.searchProjectPapers(activeProjectId, searchQuery.trim(), 8);
      setSearchResult(res);
    } catch (err) {
      setError(`混合检索失败：${err.message}`);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">智能文献库</h1>
        <p className="text-sm text-slate-500 mt-1">
          上传论文，在当前项目内检索原句、核对页码，并用于后续调研。
        </p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {uploadMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-lg text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{uploadMsg}</span>
        </div>
      )}

      {/* Project Bar + Upload */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <form onSubmit={handleCreateProject} className="flex items-center gap-2">
            <input
              type="text"
              aria-label="新建项目名称" value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="新建项目名称"
              className="border border-slate-200 rounded-lg px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-slate-800 text-white hover:bg-slate-900"
            >
              <FolderPlus className="w-4 h-4" />
              新建项目
            </button>
          </form>
        </div>

        <label
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium cursor-pointer ${
            activeProjectId
              ? 'bg-blue-700 text-white hover:bg-blue-800'
              : 'bg-slate-200 text-slate-400 pointer-events-none'
          }`}
        >
          {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          {uploading ? '解析入库中…' : '上传 PDF 论文'}
          <input
            type="file"
            accept=".pdf,application/pdf"
            className="hidden"
            onChange={handleUploadPdf}
            disabled={!activeProjectId || uploading}
          />
        </label>
      </div>

      {/* Hybrid Search Sandbox */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-4">
        <form onSubmit={handleSearch} className="flex gap-2">
          <input
            type="text"
            aria-label="搜索项目原文" value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="在当前项目文献库中执行混合检索与原文定位（支持中英跨语言）…"
            className="flex-1 min-w-0 border border-slate-200 rounded-lg px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="submit"
            disabled={!activeProjectId || searching}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            混合检索
          </button>
        </form>

        {searchResult && (
          <div className="space-y-3">
            <div className="text-xs text-slate-500 flex items-center justify-between">
              <span>命中 {searchResult.evidences?.length || 0} 条证据</span>
              <span className="font-mono">
                Sparse {searchResult.timings_ms?.sparse_ms ?? '-'}ms · Dense{' '}
                {searchResult.timings_ms?.dense_ms ?? '-'}ms · Rerank{' '}
                {searchResult.timings_ms?.rerank_ms ?? '-'}ms · Total{' '}
                {searchResult.timings_ms?.total_ms ?? '-'}ms
              </span>
            </div>
            {(searchResult.evidences || []).map((ev, idx) => (
              <div
                key={ev.chunk_id}
                className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-semibold text-slate-800">
                    #{idx + 1} 《{ev.paper_title}》
                  </div>
                  <div className="flex items-center gap-1.5 font-mono text-[11px]">
                    {ev.page_no && (
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                        p.{ev.page_no}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700">
                      {ev.char_start}–{ev.char_end}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">
                      {ev.rerank_score !== null && ev.rerank_score !== undefined
                        ? `Rerank ${ev.rerank_score.toFixed(3)}`
                        : `RRF ${ev.rrf_score.toFixed(4)}`}
                    </span>
                  </div>
                </div>
                {ev.section && <div className="text-slate-500">章节：{ev.section}</div>}
                <p className="text-slate-800 bg-white p-2.5 rounded border border-slate-200 leading-relaxed">
                  {ev.quote}
                </p>
                <AddToDraft evidence={ev} /><SaveExcerpt evidence={ev} />
                {ev.source_kind === "full_text" && <PaperPreview project={activeProjectId} paper={ev.paper_id} page={ev.page_no} version={ev.version} />}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Papers List */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 text-sm font-semibold text-slate-800 flex items-center gap-2">
          <FileText className="w-4 h-4 text-blue-600" />
          已入库文献（{papers.length} 篇）
        </div>
        {papers.length > 0 && <div className="p-3 flex items-center gap-3"><button className="action" disabled={!picked.length} onClick={() => navigate('/?papers=' + encodeURIComponent(picked.join(',')))}>比较所选 {picked.length} 篇</button>
          <Link className="action" to="/v1-research">找论文</Link></div>}
        {papers.length === 0 ? (
          <p className="p-6 text-sm text-slate-400 text-center">当前项目暂无已入库文献</p>
        ) : (
          <div className="overflow-x-auto"><table className="min-w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
              <tr>
                <th className="p-3 font-semibold">标题</th>
                <th className="p-3 font-semibold">年份</th>
                <th className="p-3 font-semibold">来源 / 标识</th>
                <th className="p-3 font-semibold">全文状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {papers.map((p) => (
                <tr key={p.paper_id} className="hover:bg-slate-50">
                  <td className="p-3 font-medium text-slate-800"><label><input type="checkbox" disabled={p.reading_status === "excluded"} checked={picked.includes(p.paper_id)} onChange={e => setPicked(e.target.checked ? [...picked, p.paper_id] : picked.filter(id => id !== p.paper_id))}/> {p.title}</label>
                    <small className="block">{({included:'已纳入',later:'稍后读',excluded:'已排除'})[p.reading_status]} {p.exclusion_reason}</small>
                    {p.document_hash && <Reproduction key={p.paper_id + p.document_hash} project={activeProjectId} paper={p}/>}
                    {p.full_text_status === 'full_text' && <><PaperPreview project={activeProjectId} paper={p.paper_id} version={p.document_hash}/>
                      {!site?.publicDemo && <Link className="action" to={'/paper-analysis?paper=' + p.paper_id}>精读与贡献分析</Link>}</>}
                  </td>
                  <td className="p-3 text-slate-600">{p.year || '-'}</td>
                  <td className="p-3 font-mono text-slate-500">
                    {p.doi || p.arxiv_id || p.source_kind}
                  </td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                        p.full_text_status === 'full_text'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {p.full_text_status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {activeProjectId && <ProjectNotebook key={activeProjectId} papers={papers} />}
    </div>
  );
}
