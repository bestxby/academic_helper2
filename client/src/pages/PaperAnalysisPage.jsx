import { useSearchParams } from 'react-router-dom';
import { useProject } from '../context/ProjectContext';
import { v2Api } from '../services/api';
import { useEffect, useState } from 'react';
import {
  Lightbulb,
  Compass,
  AlertCircle,
  Download,
  FileText,
  Link,
  Upload,
} from 'lucide-react';
import { innovationApi, paperCompassApi } from '../services/api';
import { downloadMarkdown } from '../utils/download';
import FileUpload from '../components/FileUpload';
import LoadingSpinner from '../components/LoadingSpinner';
import MarkdownRenderer from '../components/MarkdownRenderer';

const TABS = [
  { key: 'innovation', label: '创新点分析', icon: Lightbulb },
  { key: 'compass', label: '论文先修罗盘', icon: Compass },
];

// ==================== Tab 0: 创新点分析 ====================
function InnovationTab({ initialFile }) {
  const [files, setFiles] = useState(initialFile ? [initialFile] : []);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const handleAnalyze = async () => {
    if (files.length === 0) return;

    setLoading(true);
    setError('');
    setResult(null);

    try {
      const data = await innovationApi.analyze(files);
      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="card">
        <label className="block text-sm font-medium text-gray-700 mb-3">
          上传参考文献（PDF）
        </label>
        <FileUpload
          accept=".pdf"
          multiple
          files={files}
          onFilesSelected={setFiles}
        />

        <button
          onClick={handleAnalyze}
          disabled={loading || files.length === 0}
          className="btn-primary mt-4 flex items-center gap-2"
        >
          <Lightbulb className="w-4 h-4" />
          {loading ? '分析中...' : '分析创新点'}
        </button>
      </div>

      {loading && (
        <div className="card flex justify-center py-12">
          <LoadingSpinner text="正在分析参考文献，提取创新点..." />
        </div>
      )}

      {error && (
        <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700">
          <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="card">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Lightbulb className="w-5 h-5 text-yellow-500" />
              创新点分析结果
            </h3>
            <button
              onClick={() =>
                downloadMarkdown(
                  result.analysis,
                  `创新点分析_${new Date().toISOString().slice(0, 10)}.md`
                )
              }
              className="btn-secondary flex items-center gap-1 text-sm"
            >
              <Download className="w-4 h-4" />
              下载分析
            </button>
          </div>
          <p className="text-sm text-gray-500 mb-4">
            已分析 {result.filesProcessed} 个文件：
            {result.fileNames?.join(', ')}
          </p>
          <MarkdownRenderer content={result.analysis} />
        </div>
      )}
    </div>
  );
}

// ==================== Tab 1: 论文先修罗盘 ====================
function CompassTab({ initialFile }) {
  const [inputMode, setInputMode] = useState(initialFile ? 'pdf' : 'arxiv'); // 'arxiv' | 'pdf'
  const [arxivId, setArxivId] = useState('');
  const [files, setFiles] = useState(initialFile ? [initialFile] : []);
  const [lang, setLang] = useState('zh');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const handleAnalyze = async () => {
    if (inputMode === 'arxiv' && !arxivId.trim()) {
      setError('请输入 arXiv ID 或链接');
      return;
    }
    if (inputMode === 'pdf' && files.length === 0) {
      setError('请上传 PDF 文件');
      return;
    }

    setLoading(true);
    setError('');
    setResult(null);

    try {
      const params = { lang };
      if (inputMode === 'arxiv') {
        params.paperInput = arxivId.trim();
      } else {
        params.files = files;
      }
      const data = await paperCompassApi.analyze(params);
      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Input Mode Toggle */}
      <div className="card">
        <div className="flex gap-1 mb-4 bg-gray-100 rounded-lg p-1">
          <button
            onClick={() => setInputMode('arxiv')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-4 rounded-md text-sm font-medium transition-colors ${
              inputMode === 'arxiv'
                ? 'bg-white text-primary-700 shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Link className="w-4 h-4" />
            arXiv ID/链接
          </button>
          <button
            onClick={() => setInputMode('pdf')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-4 rounded-md text-sm font-medium transition-colors ${
              inputMode === 'pdf'
                ? 'bg-white text-primary-700 shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Upload className="w-4 h-4" />
            上传 PDF
          </button>
        </div>

        {/* arXiv Input */}
        {inputMode === 'arxiv' && (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                arXiv ID 或链接 <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={arxivId}
                onChange={(e) => setArxivId(e.target.value)}
                placeholder="例如：2010.11929 或 https://arxiv.org/abs/2010.11929"
                className="input-field"
              />
              <p className="text-xs text-gray-400 mt-1">
                支持格式：arXiv ID（如 2010.11929）、abs链接、pdf链接
              </p>
            </div>
          </div>
        )}

        {/* PDF Upload */}
        {inputMode === 'pdf' && (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-3">
                上传论文 PDF
              </label>
              <FileUpload
                accept=".pdf"
                multiple={false}
                files={files}
                onFilesSelected={setFiles}
              />
            </div>
          </div>
        )}

        {/* Language Selection */}
        <div className="mt-4">
          <label className="block text-sm font-medium text-gray-700 mb-1">
            输出语言
          </label>
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            className="input-field w-auto"
          >
            <option value="zh">中文</option>
            <option value="en">English</option>
          </select>
        </div>

        <button
          onClick={handleAnalyze}
          disabled={loading || (inputMode === 'arxiv' && !arxivId.trim()) || (inputMode === 'pdf' && files.length === 0)}
          className="btn-primary mt-4 flex items-center gap-2"
        >
          <Compass className="w-4 h-4" />
          {loading ? '生成中...' : '生成先修罗盘'}
        </button>
      </div>

      {loading && (
        <div className="card flex justify-center py-12">
          <LoadingSpinner text="正在分析论文，生成先修知识路径..." />
        </div>
      )}

      {error && (
        <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700">
          <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="card">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-lg font-semibold flex items-center gap-2">
              <Compass className="w-5 h-5 text-blue-500" />
              论文先修罗盘
            </h3>
            <button
              onClick={() =>
                downloadMarkdown(
                  result.report,
                  `先修罗盘_${new Date().toISOString().slice(0, 10)}.md`
                )
              }
              className="btn-secondary flex items-center gap-1 text-sm"
            >
              <Download className="w-4 h-4" />
              下载报告
            </button>
          </div>
          <p className="text-sm text-gray-500 mb-4">
            输入类型：{result.inputType === 'arxiv-id' ? 'arXiv' : '本地PDF'} |{' '}
            {result.memoryLoaded ? '已加载记忆文件' : '未使用记忆文件'}
          </p>
          <MarkdownRenderer content={result.report} />
        </div>
      )}
    </div>
  );
}

// ==================== 主页面 ====================
export default function PaperAnalysisPage() {
  const [params] = useSearchParams();
  const paper = params.get('paper');
  const { project } = useProject();
  const [initialFile, setInitialFile] = useState(null);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    const ac = new AbortController();
    setInitialFile(null); setLoadError('');
    if (paper && project) v2Api.paperFile(project, paper, ac.signal).then(blob => {
      if (!ac.signal.aborted) setInitialFile(new File([blob], paper + '.pdf', {type:'application/pdf'}));
    }).catch(err => { if (!ac.signal.aborted) setLoadError(err.message); });
    return () => ac.abort();
  }, [paper, project]);
  const [activeTab, setActiveTab] = useState('innovation');

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-gray-900">论文分析</h2>
        <p className="text-gray-500 mt-1">创新点分析 · 论文先修罗盘</p>
      </div>

      {/* Tab Navigation */}
      <div className="flex gap-1 mb-6 bg-gray-100 rounded-lg p-1">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => setActiveTab(key)}
            className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-md text-sm font-medium transition-colors ${
              activeTab === key
                ? 'bg-white text-primary-700 shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Icon className="w-4 h-4" />
            {label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {paper && !initialFile && <p role="status">{loadError || '正在读取项目原文…'}</p>}
      {(!paper || initialFile) && activeTab === 'innovation' && <InnovationTab initialFile={initialFile} />}
      {(!paper || initialFile) && activeTab === 'compass' && <CompassTab initialFile={initialFile} />}
    </div>
  );
}
