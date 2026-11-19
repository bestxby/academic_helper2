import { useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function LoginPage() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(username.trim(), password);
      } else {
        await register(username.trim(), password);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const switchMode = (next) => {
    setMode(next);
    setError('');
  };

  return (
    <div className="flex h-screen items-center justify-center bg-gray-50">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-6">
          <GraduationCap className="w-12 h-12 text-primary-600" />
          <h1 className="text-xl font-bold text-gray-900 mt-2">AI 学术助手</h1>
          <p className="text-xs text-gray-500 mt-1">文献检索 · 创新分析 · 论文写作</p>
        </div>

        <div className="card">
          <div className="flex mb-5 border-b border-gray-200">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`flex-1 pb-2 text-sm font-medium border-b-2 -mb-px ${
                mode === 'login'
                  ? 'border-primary-600 text-primary-700'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              登录
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`flex-1 pb-2 text-sm font-medium border-b-2 -mb-px ${
                mode === 'register'
                  ? 'border-primary-600 text-primary-700'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              注册
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">账号</label>
              <input
                className="input-field"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="2-32 位字母、数字、下划线或中文"
                autoComplete="username"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">密码</label>
              <input
                className="input-field"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="至少 6 位"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
              />
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <button type="submit" className="btn-primary w-full" disabled={submitting}>
              {submitting ? '请稍候…' : mode === 'login' ? '登录' : '注册并登录'}
            </button>
          </form>

          {mode === 'register' && (
            <p className="text-xs text-gray-400 mt-4">
              注册后请在「设置」页配置你自己的 API Key，你的文件与配置保存在独立空间，其他用户无法访问。
            </p>
          )}
        </div>
      </div>
    </div>
  );
}