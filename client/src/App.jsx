import { useEffect, useRef, useState } from 'react';
import { ProjectProvider, useProject, useAccountValue, useDraft } from './context/ProjectContext';
import Tutorial from './components/Tutorial';
import { GuideModal } from './components/ProductGuide';
import { Routes, Route, NavLink, Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  Sparkles,
  Library,
  Search,
  FileText,
  GraduationCap,
  FileEdit,
  Settings,
  LogOut,
  UserCircle,
} from 'lucide-react';
import DeepResearchWorkbench from './pages/DeepResearchWorkbench';
import LibraryPage from './pages/LibraryPage';
import ResearchPage from './pages/ResearchPage';
import PaperAnalysisPage from './pages/PaperAnalysisPage';
import PaperWritingPage from './pages/PaperWritingPage';
import LoginPage from './pages/LoginPage';
import SettingsPage from './pages/SettingsPage';
import { AuthProvider, useAuth } from './context/AuthContext';

const navItems = [
  { to: '/', icon: Sparkles, label: '深度调研' },
  { to: '/library', icon: Library, label: '智能文献库' },
  { to: '/v1-research', icon: Search, label: '找论文' },
  { to: '/paper-analysis', icon: FileText, label: '论文分析' },
  { to: '/paper-writing', icon: FileEdit, label: '论文写作' },
  { to: '/settings', icon: Settings, label: '系统设置' },
];

function Shell() {
  const { user, loading } = useAuth();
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

  return <ProjectProvider key={user.id}><Workspace /></ProjectProvider>;
}

function VisitedPage({ path, children }) {
  const { pathname } = useLocation();
  const visible = path === pathname;
  const [visited, setVisited] = useState(visible);
  useEffect(() => { if (visible) setVisited(true); }, [visible]);
  return visible || visited ? <div hidden={!visible}>{children}</div> : null;
}

function Workspace() {
  const { user, logout, site } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { project, projects, selectProject } = useProject();
  const [guideTab, setGuideTab] = useState(null);
  const [tutorial, setTutorial] = useState(false);
  const [guideStatus, setGuideStatus] = useAccountValue('guide');
  const [lastJob] = useDraft('lastJob', null);
  const [menu, setMenu] = useState(false);
  const menuTrigger = useRef(null);
  useEffect(() => {
    if (!menu) return;
    const escape = e => { if (e.key === 'Escape') { setMenu(false); menuTrigger.current?.focus(); } };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [menu]);
  return (
    <div className="app-shell flex h-screen">
      {/* Sidebar */}
      <aside className={`app-nav ${menu ? "menu-open" : ""} w-60 bg-white border-r border-slate-200 flex flex-col shrink-0`}>
        <div className="p-5 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <GraduationCap className="w-7 h-7 text-blue-700" />
            <h1 className="text-base font-bold text-slate-900">研途 ResearchPilot</h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            可信多智能体科研助手 · 2.0
          </p>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.filter(({ to }) => !site?.publicDemo || to !== '/paper-analysis').map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              onClick={() => setMenu(false)}
              to={to === '/' && lastJob?.project === project ? '/?job=' + encodeURIComponent(lastJob.id) : to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`
              }
            >
              <Icon className="w-4 h-4" />
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-200">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <UserCircle className="w-5 h-5 text-slate-400 shrink-0" />
              <span className="text-sm text-slate-700 truncate">{user.username}</span>
            </div>
            <button
              onClick={logout}
              title="退出登录"
              className="text-slate-400 hover:text-red-600 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
          <button className="action mt-2" onClick={() => { setMenu(false); setGuideTab('intro'); }}>产品介绍与帮助</button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="project-header">
          <button ref={menuTrigger} className="mobile-menu action" aria-expanded={menu} onClick={() => setMenu(!menu)}>导航</button>
          <label>当前项目 <select value={project} onChange={e => {
            selectProject(e.target.value);
            if (location.pathname === '/') navigate('/', { replace: true });
          }}>
            <option value="">新建调研时创建项目</option>
            {projects.map(p => <option key={p.project_id} value={p.project_id}>{p.title}</option>)}
          </select></label>
          <div className="ml-auto flex items-center gap-1.5">
            <button className="action" onClick={() => setGuideTab('tutorial')}>产品介绍与图文教程</button>
            <button className="action" onClick={() => setTutorial(true)}>动手示例</button>
          </div>
        </header>
        <main key={project} className="flex-1 min-w-0 overflow-y-auto bg-slate-50" id="workspace-main">
          <VisitedPage path="/v1-research"><ResearchPage /></VisitedPage>
          <VisitedPage path="/paper-writing"><PaperWritingPage /></VisitedPage>
          <VisitedPage path="/settings"><SettingsPage /></VisitedPage>
          <Routes>
            <Route path="/" element={<DeepResearchWorkbench showTutorial={() => setTutorial(true)} openGuide={tab => setGuideTab(tab || 'intro')} guideStatus={guideStatus} />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/v1-research" element={null} />
            <Route path="/paper-analysis" element={site?.publicDemo ? <Navigate to="/library" replace /> : <PaperAnalysisPage />} />
            <Route path="/paper-writing" element={null} />
            <Route path="/settings" element={null} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      {guideTab && <GuideModal initialTab={guideTab} close={() => setGuideTab(null)} onStartTutorial={() => { setGuideTab(null); setTutorial(true); }} />}
      {tutorial && <Tutorial onExit={status => { setGuideStatus(status); setTutorial(false); }} />}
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
