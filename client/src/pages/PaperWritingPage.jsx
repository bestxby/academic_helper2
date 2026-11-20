import { useRef, useState } from 'react';
import {
  BookOpen,
  Sparkles,
  BookCheck,
  AlertCircle,
  Download,
  Send,
  Upload,
  FileText,
  X,
} from 'lucide-react';
import { paperWritingApi } from '../services/api';
import { downloadBlob } from '../utils/download';
import LoadingSpinner from '../components/LoadingSpinner';
import MarkdownRenderer from '../components/MarkdownRenderer';
import ReferenceTab from '../components/ReferenceTab';

const TABS = [
  { key: 'related', label: '相关工作生成', icon: BookOpen },
  { key: 'polish', label: '写作润色', icon: Sparkles },
  { key: 'reference', label: '参考文献确认', icon: BookCheck },
];

const POLISH_TYPES = [
  { value: 'full', label: '全面优化', desc: '去AI化 + 学术润色 + 结构优化' },
  { value: 'deai', label: '去AI化', desc: '检测并消除AI生成痕迹' },
  { value: 'academic', label: '学术润色', desc: '提升学术表达质量' },
];

function ErrorCard({ error }) {
  if (!error) return null;
  return (
    <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700">
      <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
      <span>{error}</span>
    </div>
  );
}

// 粘贴 + 文件上传输入区
function DocInput({ value, onChange, accept, placeholder, rows = 10, label }) {
  const inputRef = useRef(null);
  const [fileName, setFileName] = useState('');
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState('');

  const handleFile = async (file) => {
    if (!file) return;
    setParsing(true);
    setParseError('');
    try {
      const data = await paperWritingApi.parseDoc(file);
      onChange(data.text);
      setFileName(file.name);
    } catch (err) {
      setParseError(err.message);
    } finally {
      setParsing(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="block text-sm font-medium text-gray-700">
          {label} <span className="text-red-500">*</span>
        </label>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={parsing}
          className="flex items-center gap-1 text-sm text-primary-600 hover:text-primary-700"
        >
          {parsing ? <LoadingSpinner text="解析中..." /> : (
            <>
              <Upload className="w-4 h-4" />
              上传文件（{accept}）
            </>
          )}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => handleFile(e.target.files?.[0])}
        />
      </div>
      <textarea
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setFileName('');
        }}
        placeholder={placeholder}
        rows={rows}
        className="textarea-field"
      />
      <div className="flex items-center justify-between mt-1">
        <p className="text-xs text-gray-400">已输入 {value.length} 字符</p>
        {fileName && (
          <span className="flex items-center gap-1 text-xs text-gray-500">
            <FileText className="w-3 h-3" />
            {fileName}
            <button
              type="button"
              onClick={() => {
                setFileName('');
                onChange('');
              }}
              className="text-gray-400 hover:text-red-500"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        )}
      </div>
      {parseError && <p className="text-xs text-red-600 mt-1">{parseError}</p>}
    </div>
  );
}

// ==================== Tab 0: 相关工作生成 ====================
function RelatedWorkTab() {
  const [abstract, setAbstract] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [streamText, setStreamText] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!abstract.trim()) return;
    setLoading(true);
    setError('');
    setResult(null);
    setStreamText('');
    setStatus('');
    try {
      const data = await paperWritingApi.relatedWork(abstract.trim(), (ev) => {
        if (ev.type === 'progress' && ev.stage === 'keywords') {
          setStatus(`已提取关键词：${(ev.keywords || []).join('、')}，正在检索论文...`);
        } else if (ev.type === 'progress' && ev.stage === 'papers') {
          setStatus(`检索到 ${ev.papers.length} 篇论文，正在生成综述...`);
        } else if (ev.type === 'delta') {
          setStreamText((t) => t + ev.text);
        }
      });
      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setStreamText('');
      setStatus('');
    }
  };

  const handleExport = async (format) => {
    setExporting(format);
    setError('');
    try {
      const { blob, filename } = await paperWritingApi.exportDoc({
        content: result.text,
        format,
        title: '相关工作',
        papers: format === 'latex' ? result.papers : undefined,
      });
      downloadBlob(blob, filename);
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting('');
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="card space-y-4">
        <DocInput
          value={abstract}
          onChange={setAbstract}
          accept=".tex,.docx,.txt,.md"
          label="工作摘要"
          placeholder="请粘贴你的研究工作摘要，将据此检索相关论文并生成中文相关工作综述（涵盖国内外研究进展，带编号引用）..."
          rows={8}
        />
        <button
          type="submit"
          disabled={loading || !abstract.trim()}
          className="btn-primary w-full flex items-center justify-center gap-2"
        >
          {loading ? (
            <LoadingSpinner text={status || '正在检索论文并生成相关工作综述...'} />
          ) : (
            <>
              <BookOpen className="w-4 h-4" />
              生成相关工作
            </>
          )}
        </button>
      </form>

      <ErrorCard error={error} />

      {loading && streamText && (
        <div className="card">
          <div className="mb-3">
            <LoadingSpinner text="综述生成中，实时输出..." />
          </div>
          <MarkdownRenderer content={streamText} />
        </div>
      )}

      {result && (
        <div className="card">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold">
              相关工作综述
              <span className="ml-2 text-sm font-normal text-gray-500">
                基于 {result.papers.length} 篇 Arxiv 论文
              </span>
            </h3>
            <div className="flex gap-2">
              <button
                onClick={() => handleExport('latex')}
                disabled={!!exporting}
                className="btn-secondary flex items-center gap-1 text-sm"
              >
                <Download className="w-4 h-4" />
                {exporting === 'latex' ? '导出中...' : '导出 LaTeX'}
              </button>
              <button
                onClick={() => handleExport('docx')}
                disabled={!!exporting}
                className="btn-secondary flex items-center gap-1 text-sm"
              >
                <Download className="w-4 h-4" />
                {exporting === 'docx' ? '导出中...' : '导出 Word'}
              </button>
            </div>
          </div>
          <p className="text-xs text-gray-400 mb-3">
            LaTeX 导出为 zip 包（.tex + .bib 参考文献库）；Word 导出为 .docx
          </p>
          <MarkdownRenderer content={result.text} />
        </div>
      )}
    </div>
  );
}

// ==================== Tab 1: 写作润色 ====================
function WritingPolishTab() {
  const [format, setFormat] = useState('word'); // 'word' | 'latex'
  const [text, setText] = useState('');
  const [polishType, setPolishType] = useState('full');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const data = await paperWritingApi.polishWriting(text.trim(), polishType, format);
      setResult(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    setError('');
    try {
      const { blob, filename } = await paperWritingApi.exportDoc({
        content: result.polished,
        format: format === 'latex' ? 'latex' : 'docx',
        title: '写作润色',
        latexSource: format === 'latex',
      });
      downloadBlob(blob, filename);
    } catch (err) {
      setError(err.message);
    } finally {
      setExporting(false);
    }
  };

  const formatBtn = (value, label) => (
    <button
      type="button"
      onClick={() => {
        setFormat(value);
        setResult(null);
        setError('');
      }}
      className={`px-4 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
        format === value
          ? 'bg-primary-100 border-primary-300 text-primary-700'
          : 'bg-white border-gray-300 text-gray-600 hover:bg-gray-50'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="card space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            文档格式（决定输入与导出格式）
          </label>
          <div className="flex gap-2">
            {formatBtn('word', 'Word (.docx)')}
            {formatBtn('latex', 'LaTeX (.tex)')}
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-2">
            润色类型
          </label>
          <div className="grid grid-cols-3 gap-3">
            {POLISH_TYPES.map((pt) => (
              <label
                key={pt.value}
                className={`flex flex-col p-3 rounded-lg border-2 cursor-pointer transition-colors ${
                  polishType === pt.value
                    ? 'border-primary-500 bg-primary-50'
                    : 'border-gray-200 hover:border-gray-300'
                }`}
              >
                <input
                  type="radio"
                  name="polishType"
                  value={pt.value}
                  checked={polishType === pt.value}
                  onChange={(e) => setPolishType(e.target.value)}
                  className="sr-only"
                />
                <span className="text-sm font-medium">{pt.label}</span>
                <span className="text-xs text-gray-500 mt-1">{pt.desc}</span>
              </label>
            ))}
          </div>
        </div>

        <DocInput
          value={text}
          onChange={setText}
          accept={format === 'latex' ? '.tex,.txt' : '.docx,.txt,.md'}
          label="待润色文本"
          placeholder={
            format === 'latex'
              ? '请粘贴 LaTeX 源码，润色时将保留命令与数学环境...'
              : '请粘贴需要润色的论文段落...'
          }
        />

        <button
          type="submit"
          disabled={loading || !text.trim()}
          className="btn-primary w-full flex items-center justify-center gap-2"
        >
          {loading ? (
            <LoadingSpinner text="正在润色..." />
          ) : (
            <>
              <Send className="w-4 h-4" />
              开始润色
            </>
          )}
        </button>
      </form>

      <ErrorCard error={error} />

      {result && (
        <div className="card">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold">润色结果</h3>
            <button
              onClick={handleExport}
              disabled={exporting}
              className="btn-secondary flex items-center gap-1 text-sm"
            >
              <Download className="w-4 h-4" />
              {exporting
                ? '导出中...'
                : format === 'latex'
                  ? '导出 LaTeX (.tex)'
                  : '导出 Word (.docx)'}
            </button>
          </div>
          {format === 'latex' ? (
            <pre className="whitespace-pre-wrap text-sm bg-gray-50 border border-gray-200 rounded-lg p-4 max-h-[600px] overflow-y-auto font-mono">
              {result.polished}
            </pre>
          ) : (
            <MarkdownRenderer content={result.result} />
          )}
        </div>
      )}
    </div>
  );
}

// ==================== 主页面 ====================
export default function PaperWritingPage() {
  const [activeTab, setActiveTab] = useState('related');

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-gray-900">论文写作</h2>
        <p className="text-gray-500 mt-1">相关工作生成 · 写作润色 · 参考文献确认</p>
      </div>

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

      {activeTab === 'related' && <RelatedWorkTab />}
      {activeTab === 'polish' && <WritingPolishTab />}
      {activeTab === 'reference' && <ReferenceTab />}
    </div>
  );
}