import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <div className="container page-loading">正在确认登录状态…</div>;
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <>{children}</>;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <div className="container page-loading">正在确认登录状态…</div>;
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (!user.isAdmin) {
    return (
      <div className="container page">
        <div className="panel state-block">
          <h2>需要管理员权限</h2>
          <p>当前账号不是管理员。管理员由 New API 角色（role ≥ 10）或站点白名单确定。</p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
