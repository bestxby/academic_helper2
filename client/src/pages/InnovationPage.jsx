import { useState } from 'react';
import { Lightbulb, AlertCircle, Download } from 'lucide-react';
import { innovationApi } from '../services/api';
import { downloadMarkdown } from '../utils/download';
import FileUpload from '../components/FileUpload';
import LoadingSpinner from '../components/LoadingSpinner';
import MarkdownRenderer from '../components/MarkdownRenderer';

export default function InnovationPage() {
  const [files, setFiles] = useState([]);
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
    <div className="p-6 max-w-5xl mx-auto">
      <h2 className="text-2xl font-bold mb-1">创新点分析</h2>
      <p className="text-gray-500 text-sm mb-6">
        上传参考文献 PDF，AI 分析可能的创新研究方向
      </p>

      <div className="card mb-6">
        <label className="block text-sm font-medium text-gray-700 mb-3">
          上传参考文献（PDF）
        </label>
        <FileUpload onFilesSelected={setFiles} multiple maxFiles={10} />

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
        <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700 mb-6">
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
