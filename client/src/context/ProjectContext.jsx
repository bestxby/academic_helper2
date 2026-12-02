import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { useAuth } from './AuthContext';
import { v2Api } from '../services/api';

const ProjectContext = createContext(null);
const fallback = new Map();
const subscribe = (fn) => {
  window.addEventListener('storage', fn);
  window.addEventListener('project-storage', fn);
  return () => {
    window.removeEventListener('storage', fn);
    window.removeEventListener('project-storage', fn);
  };
};
function read(key) {
  if (fallback.has(key)) return fallback.get(key);
  try { return localStorage.getItem(key); } catch { return null; }
}
function useStored(key, initial) {
  const raw = useSyncExternalStore(subscribe, () => read(key));
  let value = initial;
  try { if (raw !== null) value = JSON.parse(raw); } catch { /* old or damaged draft */ }
  const set = useCallback((next) => {
    const data = JSON.stringify(next);
    try { localStorage.setItem(key, data); fallback.delete(key); }
    catch { fallback.set(key, data); }
    window.dispatchEvent(new Event('project-storage'));
  }, [key]);
  return [value, set, fallback.has(key) ? '仅保存在本页' : '已保存在此浏览器'];
}
export function ProjectProvider({ children }) {
  const { user } = useAuth();
  const prefix = 'researchpilot:' + user.id + ':';
  const [project, selectProject] = useStored(prefix + 'project', '');
  const [projects, setProjects] = useState([]);
  const refresh = useCallback(async () => setProjects(await v2Api.listProjects()), []);
  useEffect(() => { refresh().catch(() => {}); }, [refresh]);
  return <ProjectContext.Provider value={{ project, selectProject, projects, refresh, prefix }}>{children}</ProjectContext.Provider>;
}
export const useProject = () => useContext(ProjectContext);
export function useDraft(field, initial = '') {
  const { prefix, project } = useProject();
  return useStored(prefix + (project || '_new') + ':' + field, initial);
}
export function useAccountValue(field, initial = '') {
  const { prefix } = useProject();
  return useStored(prefix + field, initial);
}
