import { useState } from 'react';
import { GraduationCap, Search, GitBranch, ShieldCheck, FileDown } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import ResearchReplay from '../components/ResearchReplay';

const HIGHLIGHTS = [
  {
    icon: Search,
    title: '多源检索 + 自有 PDF 精读',
    desc: '联检 arXiv / OpenAlex 并支持上传团队 PDF（PyMuPDF 双栏重排 + 混合检索精准定位页码）。',
  },
  {
    icon: GitBranch,
    title: '6 步反思科研闭环',
    desc: '问题拆解 → 检索 → S(t) 充分度评估 → 缺口自动补搜 → 对比矩阵与四节中文报告生成。',
  },
  {
    icon: ShieldCheck,
    title: '双卡异构核验防幻觉',
    desc: 'DOI/arXiv 元数据核验 + 独立 Verifier 检查实验场景边界，越界必标示、无依据如实拒答。',
  },
  {
    icon: FileDown,
    title: '一键入稿与四格式导出',
    desc: '正文 [E01] 直达原文页，证据一键加入写作草稿，导出 Word / LaTeX / Markdown / BibTeX。',
  },
];

export default function LoginPage() {
  const { login, register, site: access } = useAuth();
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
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
        await register(username.trim(), password, inviteCode);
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
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        {/* Left: Product Introduction & Workflow */}
        <section className="lg:col-span-7 space-y-5 order-last lg:order-first">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm">
              <GraduationCap className="w-7 h-7" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900">研途 ResearchPilot 2.0</h1>
              <p className="text-sm text-slate-600">
                可信多智能体科研调研与写作工作台
              </p>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-900">
                你能用它做什么？经过什么流程、得到什么结果？
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed">
                围绕一个具体科研问题，自动串联<strong>「找论文 → 读原文 → 比较方法 → 核验结论 → 写相关工作」</strong>。
                系统按「子问题规划 → 多源与 PDF 检索 → 充分度评分 S(t) 反思补搜 → 写作 → 元数据与跨场景双层核验」
                自动推进，交付<strong>可点回原文页码的报告、对比矩阵、核验审计表及多格式科研文稿</strong>。
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {HIGHLIGHTS.map(({ icon: Icon, title, desc }) => (
                <div key={title} className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Icon className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>{title}</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{desc}</p>
                </div>
              ))}
            </div>

            <ResearchReplay returnLabel="返回登录页"/>
          </div>
        </section>

        {/* Right: Login / Register Form */}
        <div className="lg:col-span-5 order-first lg:order-last w-full max-w-md mx-auto">
          <div className="card">
            <div className="mb-4">
              <h2 className="text-lg font-bold text-slate-900">账号登录与隔离空间</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                上传 PDF、调研历史、写作草稿按账号物理隔离保存
              </p>
            </div>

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
              {access?.registrationOpen && <button
                type="button"
                onClick={() => switchMode('register')}
                className={`flex-1 pb-2 text-sm font-medium border-b-2 -mb-px ${
                  mode === 'register'
                    ? 'border-primary-600 text-primary-700'
                    : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                注册
              </button>}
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

              {mode === 'register' && access?.inviteRequired && (
                <label className="block text-sm font-medium text-gray-700">
                  体验邀请码
                  <input className="input-field mt-1" type="password" value={inviteCode}
                    onChange={e => setInviteCode(e.target.value)} autoComplete="off" required maxLength={256}/>
                </label>
              )}

              {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

              <button type="submit" className="btn-primary w-full" disabled={submitting}>
                {submitting ? '请稍候…' : mode === 'login' ? '登录' : '注册并登录'}
              </button>
            </form>

            {mode === 'register' && (
              <p className="text-xs text-gray-400 mt-4">
                {access?.publicDemo ? '历史回放免登录，运行新任务需要体验账号。' : '可在系统设置中配置个人模型。'}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
