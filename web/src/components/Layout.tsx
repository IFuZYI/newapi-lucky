import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { useToast } from '../toast';
import { CatMark } from './CatMark';

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const handleLogout = async () => {
    try {
      await logout();
      navigate('/');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '退出失败，请重试');
    }
  };

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="container header__inner">
          <Link to="/" className="brand" aria-label="CATCAT 抽奖首页">
            <CatMark size={38} />
            <span className="brand__text">
              <strong>CATCAT</strong>
              <span>抽奖</span>
            </span>
          </Link>

          <nav className="nav" aria-label="主导航">
            <NavLink to="/" end>
              首页
            </NavLink>
            {user ? <NavLink to="/me">我的</NavLink> : null}
            {user?.isAdmin ? <NavLink to="/admin">管理后台</NavLink> : null}
          </nav>

          <div className="header__user">
            {user ? (
              <>
                <div className="user-chip" title={user.email}>
                  <span className="user-chip__avatar">
                    {(user.displayName || user.username).slice(0, 1).toUpperCase()}
                  </span>
                  <span className="user-chip__name">{user.displayName || user.username}</span>
                  {user.isAdmin ? <span className="user-chip__badge">管理员</span> : null}
                </div>
                <button type="button" className="btn btn--ghost btn--sm" onClick={handleLogout}>
                  退出
                </button>
              </>
            ) : (
              <Link className="btn btn--primary btn--sm" to="/login">
                用令牌登录
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="site-main">
        <Outlet />
      </main>

      <footer className="site-footer">
        <div className="container footer__inner">
          <span>CATCAT 抽奖</span>
          <span>New API 访问令牌登录 · 令牌不落库</span>
        </div>
      </footer>
    </div>
  );
}
