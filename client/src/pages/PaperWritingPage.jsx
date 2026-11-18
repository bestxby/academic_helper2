import { useState } from 'react';
import {
  PenTool,
  ClipboardCheck,
  Sparkles,
  AlertCircle,
  Download,
  Send,
  FileText,
  BookCheck,
} from 'lucide-react';
import { paperWritingApi } from '../services/api';
import { downloadMarkdown } from '../utils/download';
import FileUpload from '../components/FileUpload';
import LoadingSpinner from '../components/LoadingSpinner';
import MarkdownRenderer from '../components/MarkdownRenderer';
import ReferenceTab from '../components/ReferenceTab';

const TABS = [
  { key: 'generate', label: '完整论文', icon: FileText },
  { key: 'plan', label: '写作助手', icon: PenTool },
  { key: 'review', label: '论文评审', icon: ClipboardCheck },
  { key: 'polish', label: '写作润色', icon: Sparkles },
  { key: 'reference', label: '参考文献确认', icon: BookCheck },
];

const PAPER_TYPES = [
  '本科毕业论文',
  '硕士毕业论文',
  '博士毕业论文',
  '期刊投稿',
  '会议论文',
  '课程论文',
];

const DISCIPLINES = [
  '计算机科学',
  '电子信息',
  '机械工程',
  '材料科学',
  '数学',
  '物理学',
  '化学',
  '生物学',
  '医学',
  '经济学',
  '管理学',
  '教育学',
  '心理学',
  '法学',
  '文学',
  '历史学',
  '哲学',
  '社会学',
];

const POLISH_TYPES = [
  { value: 'full', label: '全面优化', desc: '去AI化 + 学术润色 + 结构优化' },
  { value: 'deai', label: '去AI化', desc: '检测并消除AI生成痕迹' },
  { value: 'academic', label: '学术润色', desc: '提升学术表达质量' },
];

const PAPER_TYPE_OPTIONS = [
  { value: 'IMRaD', label: 'IMRaD（实证研究）' },
  { value: 'Literature Review', label: '文献综述' },
  { value: 'Theoretical', label: '理论分析' },
  { value: 'Case Study', label: '案例研究' },
  { value: 'Policy Brief', label: '政策简报' },
  { value: 'Conference', label: '会议论文' },
];

const CITATION_FORMATS = [
  { value: 'APA 7', label: 'APA 7th' },
  { value: 'IEEE', label: 'IEEE' },
  { value: 'Chicago', label: 'Chicago' },
  { value: 'MLA', label: 'MLA' },
  { value: 'Vancouver', label: 'Vancouver' },
];

const OUTPUT_FORMATS = [
  { value: 'Markdown', label: 'Markdown' },
  { value: 'LaTeX', label: 'LaTeX (.tex)' },
  { value: 'DOCX', label: 'Word (.docx)' },
  { value: 'PDF', label: 'PDF' },
];

// ==================== Tab 0: 完整论文生成 ====================
function PaperGenerateTab() {
  const [topic, setTopic] = useState('');
  const [paperType, setPaperType] = useState('IMRaD');
  const [discipline, setDiscipline] = useState('计算机科学');
  const [targetJournal, setTargetJournal] = useState('');
  const [citationFormat, setCitationFormat] = useState('IEEE');
  const [outputFormat, setOutputFormat] = useState('Markdown');
  const [language, setLanguage] = useState('中文');
  const [wordCount, setWordCount] = useState(8000);
  const [existingMaterials, setExistingMaterials] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!topic.trim()) {
      setError('请输入论文主题');
      return;
    }
    setLoading(true);
    setError('');
    setResult('');
    try {
      const data = await paperWritingApi.generatePaper({
        topic: topic.trim(),
        paperType,
        discipline,
        targetJournal: targetJournal.trim(),
        citationFormat,
        outputFormat,
        language,
        wordCount,
        existingMaterials: existingMaterials.trim(),
      });
      setResult(data.paper);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="card space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            论文主题 <span className="text-red-500">*</span>
          </label>
          <textarea
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="请描述您的论文主题，例如：C语言到Verilog的RISC-V处理器代码转换技术研究"
            rows={3}
            className="textarea-field"
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              论文类型
            </label>
            <select
              value={paperType}
              onChange={(e) => setPaperType(e.target.value)}
              className="input-field"
            >
              {PAPER_TYPE_OPTIONS.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              学科领域
            </label>
            <select
              value={discipline}
              onChange={(e) => setDiscipline(e.target.value)}
              className="input-field"
            >
              {DISCIPLINES.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              目标期刊（可选）
            </label>
            <input
              type="text"
              value={targetJournal}
              onChange={(e) => setTargetJournal(e.target.value)}
              placeholder="如：计算机研究与发展"
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              引用格式
            </label>
            <select
              value={citationFormat}
              onChange={(e) => setCitationFormat(e.target.value)}
              className="input-field"
            >
              {CITATION_FORMATS.map((f) => (
                <option key={f.value} value={f.value}>{f.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              输出格式
            </label>
            <select
              value={outputFormat}
              onChange={(e) => setOutputFormat(e.target.value)}
              className="input-field"
            >
              {OUTPUT_FORMATS.map((f) => (
                <option key={f.value} value={f.value}>{f.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              论文语言
            </label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="input-field"
            >
              <option value="中文">中文</option>
              <option value="英文">英文</option>
              <option value="双语">双语</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            目标字数
          </label>
          <input
            type="number"
            value={wordCount}
            onChange={(e) => setWordCount(parseInt(e.target.value) || 8000)}
            min={1000}
            max={50000}
            step={1000}
            className="input-field"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            已有材料（可选）
          </label>
          <textarea
            value={existingMaterials}
            onChange={(e) => setExistingMaterials(e.target.value)}
            placeholder="如：已进行初步文献调研，了解C到Verilog转换和RISC-V架构的基本背景"
            rows={2}
            className="textarea-field"
          />
        </div>

        <button
          type="submit"
          disabled={loading || !topic.trim()}
          className="btn-primary w-full flex items-center justify-center gap-2"
        >
          {loading ? (
            <LoadingSpinner />
          ) : (
            <>
              <FileText className="w-4 h-4" />
              生成完整论文
            </>
          )}
        </button>
      </form>

      {error && (
        <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700">
          <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="card">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold">生成的论文</h3>
            <button
              onClick={() =>
                downloadMarkdown(
                  result,
                  `论文_${topic.slice(0, 20)}_${new Date().toISOString().slice(0, 10)}.md`
                )
              }
              className="btn-secondary flex items-center gap-1 text-sm"
            >
              <Download className="w-4 h-4" />
              下载论文
            </button>
          </div>
          <MarkdownRenderer content={result} />
        </div>
      )}
    </div>
  );
}

// ==================== Tab 1: 写作助手 ====================
function WritingPlanTab() {
  const [paperType, setPaperType] = useState('');
  const [discipline, setDiscipline] = useState('');
  const [title, setTitle] = useState('');
  const [background, setBackground] = useState('');
  const [method, setMethod] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('请输入论文题目');
      return;
    }
    setLoading(true);
    setError('');
    setResult('');
    try {
      const data = await paperWritingApi.generatePlan({
        paperType,
        discipline,
        title: title.trim(),
        background: background.trim(),
        method: method.trim(),
      });
      setResult(data.plan);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="card space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              论文类型
            </label>
            <select
              value={paperType}
              onChange={(e) => setPaperType(e.target.value)}
              className="input-field"
            >
              <option value="">请选择...</option>
              {PAPER_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              学科领域
            </label>
            <select
              value={discipline}
              onChange={(e) => setDiscipline(e.target.value)}
              className="input-field"
            >
              <option value="">请选择...</option>
              {DISCIPLINES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            论文题目 <span className="text-red-500">*</span>
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="请输入论文题目（暂定也可以）"
            className="input-field"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            研究背景
          </label>
          <textarea
            value={background}
            onChange={(e) => setBackground(e.target.value)}
            placeholder="为什么选择这个题目？想解决什么问题？（可选）"
            rows={3}
            className="textarea-field"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            研究方法
          </label>
          <textarea
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            placeholder="打算用什么方法/技术方案？（可选）"
            rows={3}
            className="textarea-field"
          />
        </div>

        <button
          type="submit"
          disabled={loading || !title.trim()}
          className="btn-primary w-full flex items-center justify-center gap-2"
        >
          {loading ? (
            <LoadingSpinner />
          ) : (
            <>
              <PenTool className="w-4 h-4" />
              生成写作规划
            </>
          )}
        </button>
      </form>

      {error && (
        <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700">
          <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="card">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold">写作规划方案</h3>
            <button
              onClick={() =>
                downloadMarkdown(
                  result,
                  `写作规划_${title}_${new Date().toISOString().slice(0, 10)}.md`
                )
              }
              className="btn-secondary flex items-center gap-1 text-sm"
            >
              <Download className="w-4 h-4" />
              下载方案
            </button>
          </div>
          <MarkdownRenderer content={result} />
        </div>
      )}
    </div>
  );
}

// ==================== Tab 2: 论文评审 ====================
function PaperReviewTab() {
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    if (files.length === 0) {
      setError('请上传论文 PDF 文件');
      return;
    }
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const data = await paperWritingApi.reviewPaper(files);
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
        <h3 className="text-sm font-medium text-gray-700 mb-3">
          上传论文 PDF（支持多文件）
        </h3>
        <FileUpload
          accept=".pdf"
          multiple
          files={files}
          onChange={setFiles}
        />
        <button
          onClick={handleSubmit}
          disabled={loading || files.length === 0}
          className="btn-primary w-full mt-4 flex items-center justify-center gap-2"
        >
          {loading ? (
            <LoadingSpinner />
          ) : (
            <>
              <ClipboardCheck className="w-4 h-4" />
              开始评审
            </>
          )}
        </button>
      </div>

      {error && (
        <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700">
          <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="card">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold">评审报告</h3>
            <button
              onClick={() =>
                downloadMarkdown(
                  result.review,
                  `论文评审_${new Date().toISOString().slice(0, 10)}.md`
                )
              }
              className="btn-secondary flex items-center gap-1 text-sm"
            >
              <Download className="w-4 h-4" />
              下载报告
            </button>
          </div>
          <p className="text-sm text-gray-500 mb-4">
            已评审 {result.filesProcessed} 个文件：
            {result.fileNames?.join(', ')}
          </p>
          <MarkdownRenderer content={result.review} />
        </div>
      )}
    </div>
  );
}

// ==================== Tab 3: 写作润色 ====================
function WritingPolishTab() {
  const [text, setText] = useState('');
  const [polishType, setPolishType] = useState('full');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!text.trim()) {
      setError('请输入待润色的文本');
      return;
    }
    setLoading(true);
    setError('');
    setResult('');
    try {
      const data = await paperWritingApi.polishWriting(text.trim(), polishType);
      setResult(data.result);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="card space-y-4">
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

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            待润色文本 <span className="text-red-500">*</span>
          </label>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="请粘贴需要润色的论文段落..."
            rows={10}
            className="textarea-field"
          />
          <p className="text-xs text-gray-400 mt-1">
            已输入 {text.length} 字符
          </p>
        </div>

        <button
          type="submit"
          disabled={loading || !text.trim()}
          className="btn-primary w-full flex items-center justify-center gap-2"
        >
          {loading ? (
            <LoadingSpinner />
          ) : (
            <>
              <Send className="w-4 h-4" />
              开始润色
            </>
          )}
        </button>
      </form>

      {error && (
        <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700">
          <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="card">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold">润色结果</h3>
            <button
              onClick={() =>
                downloadMarkdown(
                  result,
                  `写作润色_${new Date().toISOString().slice(0, 10)}.md`
                )
              }
              className="btn-secondary flex items-center gap-1 text-sm"
            >
              <Download className="w-4 h-4" />
              下载结果
            </button>
          </div>
          <MarkdownRenderer content={result} />
        </div>
      )}
    </div>
  );
}

// ==================== 主页面 ====================
export default function PaperWritingPage() {
  const [activeTab, setActiveTab] = useState('generate');

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6">
        <h2 className="text-2xl font-bold text-gray-900">论文写作</h2>
        <p className="text-gray-500 mt-1">完整论文 · 写作规划 · 论文评审 · 写作润色 · 参考文献确认</p>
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
      {activeTab === 'generate' && <PaperGenerateTab />}
      {activeTab === 'plan' && <WritingPlanTab />}
      {activeTab === 'review' && <PaperReviewTab />}
      {activeTab === 'polish' && <WritingPolishTab />}
      {activeTab === 'reference' && <ReferenceTab />}
    </div>
  );
}
