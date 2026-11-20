import { useEffect, useState } from 'react';
import { KeyRound, CheckCircle2, AlertCircle } from 'lucide-react';
import { settingsApi, getLocalLlmConfig, setLocalLlmConfig, clearLocalLlmConfig } from '../services/api';

function maskKey(key) {
  if (!key) return '';
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}

export default function SettingsPage() {
  const [serverDefault, setServerDefault] = useState(null);
  const [local, setLocal] = useState(() => getLocalLlmConfig());
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    settingsApi
      .getLlm()
      .then((data) => {
        setServerDefault(data);
        const saved = getLocalLlmConfig();
        setBaseUrl(saved?.baseUrl || data.baseUrl || '');
        setModel(saved?.model || data.model || '');
      })
      .catch((err) => setMessage({ type: 'error', text: err.message }));
  }, []);

  const flash = (type, text) => setMessage({ type, text });

  const usingLocal = !!(local && local.apiKey);
  const configured = usingLocal || !!(serverDefault && serverDefault.configured);
  const activeMasked = usingLocal ? maskKey(local.apiKey) : serverDefault?.apiKeyMasked || '';
  const activeModel = (usingLocal ? local.model : serverDefault?.model) || 'Qwen/Qwen3-8B';

  const handleSave = (e) => {
    e.preventDefault();
    const cfg = {
      apiKey: apiKey.trim(),
      baseUrl: baseUrl.trim(),
      model: model.trim(),
    };
    setLocalLlmConfig(cfg);
    setLocal(cfg);
    setApiKey('');
    flash('success', '配置已保存到本浏览器，后续请求将使用它');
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

  const handleReset = () => {
    clearLocalLlmConfig();
    setLocal(null);
    setApiKey('');
    setBaseUrl(serverDefault?.baseUrl || '');
    setModel(serverDefault?.model || '');
    flash('success', '已恢复服务器默认配置');
  };

  if (!serverDefault) {
    return <div className="text-sm text-gray-500">加载设置中…</div>;
  }

  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6">
      <div>
        <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
          <KeyRound className="w-5 h-5 text-primary-600" />
          模型设置
        </h2>
        <p className="text-sm text-gray-500 mt-1">
          默认使用硅基流动 Qwen/Qwen3-8B。填写自己的 API Key（可改 Base URL 与模型）即可更换模型；配置仅保存在本浏览器，密钥随请求加密传输，服务器不存储。
        </p>
      </div>

      {configured ? (
        <div className="flex items-center gap-2 text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-3">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          当前生效：<span className="font-mono">{activeMasked}</span>
          <span className="text-gray-500">· {activeModel}（{usingLocal ? '本浏览器配置' : '服务器默认'}）</span>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-4 py-3">
          <AlertCircle className="w-4 h-4 shrink-0" />
          尚未配置 API Key，文献报告、论文写作等 AI 功能暂不可用，请在下方填写。
        </div>
      )}

      <form onSubmit={handleSave} className="card space-y-4">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">API Key</label>
          <input
            className="input-field font-mono"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={usingLocal ? `已保存 ${maskKey(local.apiKey)}，输入新值可替换` : 'sk-...（留空则使用服务器默认 Key）'}
            autoComplete="off"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Base URL</label>
          <input
            className="input-field font-mono"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://api.siliconflow.cn/v1"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">模型</label>
          <input
            className="input-field font-mono"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="Qwen/Qwen3-8B"
          />
        </div>

        {message && (
          <p className={`text-sm ${message.type === 'success' ? 'text-green-600' : 'text-red-600'}`}>
            {message.text}
          </p>
        )}

        <div className="flex gap-3">
          <button
            type="submit"
            className="btn-primary"
            disabled={busy || (!apiKey.trim() && !baseUrl.trim() && !model.trim())}
          >
            保存到本浏览器
          </button>
          <button
            type="button"
            onClick={handleTest}
            className="px-4 py-2 rounded-lg text-sm font-medium border border-gray-300 text-gray-700 hover:bg-gray-100"
            disabled={busy || (!apiKey.trim() && !configured)}
          >
            测试连接
          </button>
          {local && (
            <button
              type="button"
              onClick={handleReset}
              className="px-4 py-2 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50"
              disabled={busy}
            >
              恢复默认
            </button>
          )}
        </div>
      </form>
    </div>
  );
}