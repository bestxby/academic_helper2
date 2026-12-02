import ReferenceFormats from './ReferenceFormats';
import { useDraft } from '../context/ProjectContext';
import { useState } from 'react';
import { BookCheck, Plus, X, AlertCircle, Upload, Download } from 'lucide-react';
import { referenceApi } from '../services/api';
import { downloadText } from '../utils/download';
import FileUpload from './FileUpload';
import LoadingSpinner from './LoadingSpinner';
import MarkdownRenderer from './MarkdownRenderer';

const STATUS_LABELS = {
  found: { text: '已确认', color: 'text-green-700 bg-green-50 border-green-200' },
  uncertain: { text: '存疑', color: 'text-yellow-700 bg-yellow-50 border-yellow-200' },
  not_found: { text: '未找到', color: 'text-red-700 bg-red-50 border-red-200' },
  error: { text: '检查失败', color: 'text-gray-700 bg-gray-50 border-gray-200' },
};

export default function ReferenceTab() {
  const [mode, setMode] = useState('text'); // 'text' | 'pdf'
  const [references, setReferences] = useDraft('reference-list', ['']);
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState(null);
  const [error, setError] = useState('');

  const addRef = () => setReferences([...references, '']);
  const removeRef = (i) => setReferences(references.filter((_, idx) => idx !== i));
  const updateRef = (i, val) => {
    const updated = [...references];
    updated[i] = val;
    setReferences(updated);
  };

  const handleCheck = async () => {
    setLoading(true);
    setError('');
    setResults(null);

    try {
      if (mode === 'text') {
        const validRefs = references.filter((r) => r.trim());
        if (validRefs.length === 0) return;
        const data = await referenceApi.check(validRefs);
        setResults(data);
      } else {
        if (!file) return;
        const data = await referenceApi.checkPdf(file);
        setResults(data);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <p className="text-gray-500 text-sm">
        通过 Google Scholar 镜像验证参考文献是否存在，并提供标准引用格式
      </p>

      {/* Mode Switch */}
      <div className="flex gap-2">
        <button
          onClick={() => setMode('text')}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
            mode === 'text'
              ? 'bg-primary-600 text-white'
              : 'bg-white border border-gray-300 text-gray-600 hover:bg-gray-50'
          }`}
        >
          手动输入
        </button>
        <button
          onClick={() => setMode('pdf')}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
            mode === 'pdf'
              ? 'bg-primary-600 text-white'
              : 'bg-white border border-gray-300 text-gray-600 hover:bg-gray-50'
          }`}
        >
          <Upload className="w-4 h-4 inline mr-1" />
          从 PDF 提取
        </button>
      </div>

      <div className="card">
        {mode === 'text' ? (
          <>
            <label className="block text-sm font-medium text-gray-700 mb-3">
              参考文献列表
            </label>
            <div className="space-y-2">
              {references.map((ref, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    type="text"
                    className="input-field"
                    placeholder={`参考文献 ${i + 1}，例如：Vaswani A, et al. Attention is All You Need. NeurIPS 2017`}
                    value={ref}
                    onChange={(e) => updateRef(i, e.target.value)}
                  />
                  {references.length > 1 && (
                    <button
                      onClick={() => removeRef(i)}
                      className="text-gray-400 hover:text-red-500 transition-colors"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <button
              onClick={addRef}
              className="mt-2 text-sm text-primary-600 hover:text-primary-700 flex items-center gap-1"
            >
              <Plus className="w-4 h-4" />
              添加一条
            </button>
          </>
        ) : (
          <>
            <label className="block text-sm font-medium text-gray-700 mb-3">
              上传论文 PDF（将自动提取参考文献列表）
            </label>
            <FileUpload
              onFilesSelected={(files) => setFile(files[0] || null)}
              multiple={false}
              maxFiles={1}
            />
          </>
        )}

        <button
          onClick={handleCheck}
          disabled={
            loading ||
            (mode === 'text' && references.every((r) => !r.trim())) ||
            (mode === 'pdf' && !file)
          }
          className="btn-primary mt-4 flex items-center gap-2"
        >
          <BookCheck className="w-4 h-4" />
          {loading ? '检查中...' : '开始验证'}
        </button>
      </div>

      {loading && (
        <div className="card flex justify-center py-12">
          <LoadingSpinner text="正在逐条验证参考文献，请耐心等待..." />
        </div>
      )}

      {error && (
        <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700">
          <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {results && (
        <div className="card">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-lg font-semibold">验证结果</h3>
            <button
              onClick={() => {
                const lines = (results.results || []).map((item, i) => {
                  const status = item.status === 'found' ? '✅ 已确认' : item.status === 'uncertain' ? '⚠️ 存疑' : '❌ 未找到';
                  let text = `${i + 1}. [${status}] ${item.original}`;
                  if (item.found) text += `\n   匹配: ${item.found.title} | ${item.found.meta}`;
                  return text;
                });
                downloadText(
                  `参考文献验证结果\n${'='.repeat(40)}\n共 ${results.total} 条 | 已确认 ${results.found} | 存疑 ${results.uncertain} | 未找到 ${results.notFound}\n\n${lines.join('\n\n')}`,
                  `参考文献验证_${new Date().toISOString().slice(0, 10)}.txt`
                );
              }}
              className="btn-secondary flex items-center gap-1 text-sm"
            >
              <Download className="w-4 h-4" />
              下载结果
            </button>
          </div>

          <div className="flex gap-4 mb-4 text-sm">
            <span className="text-green-700">
              已确认: {results.found}
            </span>
            <span className="text-yellow-700">
              存疑: {results.uncertain}
            </span>
            <span className="text-red-700">
              未找到: {results.notFound}
            </span>
            <span className="text-gray-500">
              共 {results.total} 条
            </span>
          </div>

          <ReferenceFormats sources={(results.results || []).filter(r => r.status === "found" && r.found).map(r => r.found)}/>
    <div className="space-y-3">
            {results.results?.map((item, i) => {
              const statusInfo = STATUS_LABELS[item.status] || STATUS_LABELS.error;
              return (
                <div
                  key={i}
                  className={`border rounded-lg p-4 ${statusInfo.color}`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <span
                        className={`inline-block text-xs font-medium px-2 py-0.5 rounded-full border ${statusInfo.color} mb-2`}
                      >
                        {statusInfo.text}
                      </span>
                      <p className="text-sm font-medium text-gray-900">
                        {item.original}
                      </p>
                      {item.found && (
                        <div className="mt-2 text-sm text-gray-600">
                          <p>
                            <strong>匹配结果：</strong>
                            {item.found.title}
                          </p>
                          <p className="text-xs text-gray-500 mt-0.5">
                            {item.found.meta}
                          </p>
                          {item.found.citedBy > 0 && (
                            <p className="text-xs text-gray-500">
                              被引用 {item.found.citedBy} 次
                            </p>
                          )}
                          {item.found.link && (
                            <a
                              href={item.found.link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-primary-600 hover:underline text-xs"
                            >
                              查看原文
                            </a>
                          )}
                        </div>
                      )}
                      {item.message && (
                        <p className="text-xs text-gray-500 mt-1">
                          {item.message}
                        </p>
                      )}
                    </div>
                  </div>

                  {item.formattedCitations && (
                    <div className="mt-3 pt-3 border-t border-gray-200">
                      <MarkdownRenderer content={item.formattedCitations} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}