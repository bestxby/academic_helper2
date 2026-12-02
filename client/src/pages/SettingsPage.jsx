import { useEffect, useState } from 'react';
import { KeyRound, CheckCircle2, AlertCircle } from 'lucide-react';
import { settingsApi } from '../services/api';

export default function SettingsPage() {
  const [info, setInfo] = useState(null);
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    settingsApi
      .getLlm()
      .then((data) => {
        setInfo(data);
        setBaseUrl(data.baseUrl || '');
        setModel(data.model || '');
      })
      .catch((err) => setMessage({ type: 'error', text: err.message }));
  }, []);

  const flash = (type, text) => setMessage({ type, text });

  const handleSave = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const data = await settingsApi.saveLlm({ apiKey, baseUrl, model });
      setInfo((prev) => ({ ...prev, ...data }));
      setApiKey('');
      flash('success', '配置已保存到你自己的账号空间');
    } catch (err) {
      flash('error', err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await settingsApi.testLlm({ apiKey, baseUrl, model });
      flash('success', '连接成功，API Key 可用');
    } catch (err) {
      flash('error', err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const data = await settingsApi.clearLlm();
      setInfo((prev) => ({ ...prev, ...data }));
      setApiKey('');
      setBaseUrl(data.baseUrl || '');
      setModel(data.model || '');
      flash(
        'success',
        data.configured ? '已恢复服务器默认配置' : '已清除配置，使用 AI 功能前请重新配置 API Key'
      );
    } catch (err) {
      flash('error', err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!info) {
    return <div className="text-sm text-gray-500">加载设置中…</div>;
  }
  if (info.managed) {
    return <section className="card">
      <h2 className="font-semibold">站点提供的模型</h2>
      <p className="mt-2 text-sm text-slate-600">公网体验使用站点统一管理的模型 {info.model}。</p>
    </section>;
  }

  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6">
      <div>
        <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
          <KeyRound className="w-5 h-5 text-primary-600" />
          API Key 设置
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          配置保存在你自己的账号文件夹中，其他用户无法访问。密钥不会以明文回显。
        </p>
      </div>

      {info.configured ? (
        <div className="flex items-center gap-2 text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-3">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          已配置 API Key：<span className="font-mono">{info.apiKeyMasked}</span>
          {info.isInitial && <span className="text-gray-500">（初始账号默认使用服务器配置）</span>}
        </div>
      ) : (
        <div className="flex items-center gap-2 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
          <AlertCircle className="w-4 h-4 shrink-0" />
          尚未配置 API Key，文献报告、论文分析等 AI 功能暂不可用，请在下方填写。
        </div>
      )}

      <form onSubmit={handleSave} className="card space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            API Key <span className="text-red-500">*</span>
          </label>
          <input
            className="input-field font-mono"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={info.configured ? `已保存 ${info.apiKeyMasked}，输入新值可替换` : 'sk-...'}
            autoComplete="off"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Base URL（可选）</label>
          <input
            className="input-field font-mono"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.deepseek.com/v1"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">模型（可选）</label>
          <input
            className="input-field font-mono"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="deepseek-flash"
          />
        </div>

        {message && (
          <p className={`text-sm ${message.type === 'success' ? 'text-green-600' : 'text-red-600'}`}>
            {message.text}
          </p>
        )}

        <div className="flex gap-3">
          <button type="submit" className="btn-primary" disabled={busy || !apiKey.trim()}>
            保存
          </button>
          <button
            type="button"
            onClick={handleTest}
            className="px-4 py-2 rounded-lg text-sm font-medium border border-gray-300 text-gray-700 hover:bg-gray-100"
            disabled={busy || (!apiKey.trim() && !info.configured)}
          >
            测试连接
          </button>
          {info.configured && (
            <button
              type="button"
              onClick={handleClear}
              className="px-4 py-2 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50"
              disabled={busy}
            >
              {info.isInitial ? '恢复默认' : '清除配置'}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
