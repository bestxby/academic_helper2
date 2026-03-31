import { useState, useEffect } from 'react';
import {
  Database,
  MessageSquare,
  Upload,
  Trash2,
  AlertCircle,
  Send,
  Download,
} from 'lucide-react';
import { ragApi } from '../services/api';
import { downloadMarkdown } from '../utils/download';
import FileUpload from '../components/FileUpload';
import LoadingSpinner from '../components/LoadingSpinner';
import MarkdownRenderer from '../components/MarkdownRenderer';

export default function RagPage() {
  const [tab, setTab] = useState('ask'); // 'ask' | 'manage'
  const [collections, setCollections] = useState([]);

  // Ask state
  const [question, setQuestion] = useState('');
  const [collection, setCollection] = useState('knowledge_base');
  const [askLoading, setAskLoading] = useState(false);
  const [answer, setAnswer] = useState(null);
  const [askError, setAskError] = useState('');

  // Upload state
  const [files, setFiles] = useState([]);
  const [uploadCollection, setUploadCollection] = useState('knowledge_base');
  const [uploadLoading, setUploadLoading] = useState(false);
  const [uploadResult, setUploadResult] = useState(null);
  const [uploadError, setUploadError] = useState('');

  useEffect(() => {
    loadCollections();
  }, []);

  const loadCollections = async () => {
    try {
      const data = await ragApi.listCollections();
      setCollections(data.collections || []);
    } catch {
      // ignore
    }
  };

  const handleAsk = async (e) => {
    e.preventDefault();
    if (!question.trim()) return;

    setAskLoading(true);
    setAskError('');
    setAnswer(null);

    try {
      const data = await ragApi.ask(question, collection);
      setAnswer(data);
    } catch (err) {
      setAskError(err.message);
    } finally {
      setAskLoading(false);
    }
  };

  const handleUpload = async () => {
    if (files.length === 0) return;

    setUploadLoading(true);
    setUploadError('');
    setUploadResult(null);

    try {
      const data = await ragApi.upload(files, uploadCollection);
      setUploadResult(data);
      loadCollections();
    } catch (err) {
      setUploadError(err.message);
    } finally {
      setUploadLoading(false);
    }
  };

  const handleDeleteCollection = async (name) => {
    if (!confirm(`确定要删除知识库 "${name}" 吗？`)) return;
    try {
      await ragApi.deleteCollection(name);
      loadCollections();
    } catch {
      // ignore
    }
  };

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <h2 className="text-2xl font-bold mb-1">知识库问答</h2>
      <p className="text-gray-500 text-sm mb-6">
        上传 PDF 构建知识库，基于 RAG 进行智能问答
      </p>

      {/* Tabs */}
      <div className="flex gap-2 mb-6">
        <button
          onClick={() => setTab('ask')}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
            tab === 'ask'
              ? 'bg-primary-600 text-white'
              : 'bg-white border border-gray-300 text-gray-600 hover:bg-gray-50'
          }`}
        >
          <MessageSquare className="w-4 h-4 inline mr-1.5" />
          提问
        </button>
        <button
          onClick={() => setTab('manage')}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
            tab === 'manage'
              ? 'bg-primary-600 text-white'
              : 'bg-white border border-gray-300 text-gray-600 hover:bg-gray-50'
          }`}
        >
          <Database className="w-4 h-4 inline mr-1.5" />
          管理知识库
        </button>
      </div>

      {/* Ask Tab */}
      {tab === 'ask' && (
        <>
          <form onSubmit={handleAsk} className="card mb-6">
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                选择知识库
              </label>
              <select
                className="input-field w-64"
                value={collection}
                onChange={(e) => setCollection(e.target.value)}
              >
                <option value="knowledge_base">默认知识库</option>
                {collections
                  .filter((c) => c !== 'knowledge_base')
                  .map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
              </select>
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                提问
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  className="input-field"
                  placeholder="输入你的问题..."
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                />
                <button
                  type="submit"
                  disabled={askLoading || !question.trim()}
                  className="btn-primary flex items-center gap-1 whitespace-nowrap"
                >
                  <Send className="w-4 h-4" />
                  提问
                </button>
              </div>
            </div>
          </form>

          {askLoading && (
            <div className="card flex justify-center py-12">
              <LoadingSpinner text="正在检索知识库并生成回答..." />
            </div>
          )}

          {askError && (
            <div className="card border-red-200 bg-red-50 flex items-start gap-2 text-red-700 mb-6">
              <AlertCircle className="w-5 h-5 mt-0.5 flex-shrink-0" />
              <span>{askError}</span>
            </div>
          )}

          {answer && (
            <div className="card mb-6">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-lg font-semibold">回答</h3>
                <button
                  onClick={() =>
                    downloadMarkdown(
                      answer.answer,
                      `知识库问答_${new Date().toISOString().slice(0, 10)}.md`
                    )
                  }
                  className="btn-secondary flex items-center gap-1 text-sm"
                >
                  <Download className="w-4 h-4" />
                  下载回答
                </button>
              </div>
              <MarkdownRenderer content={answer.answer} />

              {answer.references?.length > 0 && (
                <div className="mt-6 pt-4 border-t border-gray-200">
                  <h4 className="text-sm font-semibold text-gray-700 mb-2">
                    参考来源
                  </h4>
                  <div className="space-y-2">
                    {answer.references.map((ref, i) => (
                      <div
                        key={i}
                        className="bg-gray-50 rounded-lg p-3 text-sm"
                      >
                        <div className="font-medium text-gray-700">
                          {ref.source} - 段落 {ref.page}
                        </div>
                        <p className="text-gray-500 mt-1">{ref.snippet}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Manage Tab */}
      {tab === 'manage' && (
        <>
          <div className="card mb-6">
            <h3 className="text-lg font-semibold mb-3 flex items-center gap-2">
              <Upload className="w-5 h-5 text-primary-600" />
              上传文档到知识库
            </h3>

            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                目标知识库名称
              </label>
              <input
                type="text"
                className="input-field w-64"
                value={uploadCollection}
                onChange={(e) => setUploadCollection(e.target.value)}
                placeholder="knowledge_base"
              />
            </div>

            <FileUpload onFilesSelected={setFiles} multiple maxFiles={20} />

            <button
              onClick={handleUpload}
              disabled={uploadLoading || files.length === 0}
              className="btn-primary mt-4 flex items-center gap-2"
            >
              <Upload className="w-4 h-4" />
              {uploadLoading ? '上传中...' : '上传到知识库'}
            </button>

            {uploadLoading && (
              <div className="mt-4">
                <LoadingSpinner text="正在解析并向量化文档..." />
              </div>
            )}

            {uploadError && (
              <div className="mt-4 text-red-600 text-sm flex items-center gap-1">
                <AlertCircle className="w-4 h-4" />
                {uploadError}
              </div>
            )}

            {uploadResult && (
              <div className="mt-4 bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-700">
                {uploadResult.message}（共 {uploadResult.totalChunks} 个文档片段）
              </div>
            )}
          </div>

          <div className="card">
            <h3 className="text-lg font-semibold mb-3">现有知识库</h3>
            {collections.length === 0 ? (
              <p className="text-gray-500 text-sm">暂无知识库，请先上传文档</p>
            ) : (
              <div className="space-y-2">
                {collections.map((name) => (
                  <div
                    key={name}
                    className="flex items-center justify-between bg-gray-50 rounded-lg px-4 py-3"
                  >
                    <div className="flex items-center gap-2">
                      <Database className="w-4 h-4 text-primary-600" />
                      <span className="font-medium">{name}</span>
                    </div>
                    <button
                      onClick={() => handleDeleteCollection(name)}
                      className="text-gray-400 hover:text-red-500 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
