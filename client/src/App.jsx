import { Routes, Route, NavLink, Navigate } from 'react-router-dom';
import {
  Search,
  FileText,
  GraduationCap,
  FileEdit,
  Settings,
  LogOut,
  UserCircle,
} from 'lucide-react';
import ResearchPage from './pages/ResearchPage';
import PaperAnalysisPage from './pages/PaperAnalysisPage';
import PaperWritingPage from './pages/PaperWritingPage';
import LoginPage from './pages/LoginPage';
import SettingsPage from './pages/SettingsPage';
import { AuthProvider, useAuth } from './context/AuthContext';

const navItems = [
  { to: '/', icon: Search, label: '文献调研' },
  { to: '/paper-analysis', icon: FileText, label: '论文分析' },
  { to: '/paper-writing', icon: FileEdit, label: '论文写作' },
  { to: '/settings', icon: Settings, label: '设置' },
];

function Shell() {
  const { user, loading, logout } = useAuth();

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-gray-500">
        加载中…
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <div className="flex h-screen">
      {/* Sidebar */}
      <aside className="w-64 bg-white border-r border-gray-200 flex flex-col">
        <div className="p-5 border-b border-gray-200">
          <div className="flex items-center gap-2">
            <GraduationCap className="w-7 h-7 text-primary-600" />
            <h1 className="text-lg font-bold text-gray-900">AI 学术助手</h1>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            文献检索 · 创新分析 · 论文写作
          </p>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-primary-50 text-primary-700'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }`
              }
            >
              <Icon className="w-5 h-5" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="p-4 border-t border-gray-200">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <UserCircle className="w-5 h-5 text-gray-400 shrink-0" />
              <span className="text-sm text-gray-700 truncate">{user.username}</span>
            </div>
            <button
              onClick={logout}
              title="退出登录"
              className="text-gray-400 hover:text-red-600 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-gray-400 mt-2">Academic Helper v1.0</p>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto bg-gray-50">
        <Routes>
          <Route path="/" element={<ResearchPage />} />
          <Route path="/paper-analysis" element={<PaperAnalysisPage />} />
          <Route path="/paper-writing" element={<PaperWritingPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}