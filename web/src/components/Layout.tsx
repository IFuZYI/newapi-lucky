import { useEffect, useState } from 'react';
import { useLocation, useOutletContext } from 'react-router-dom';
import { api } from '../api';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { useToast } from '../toast';
import { CatMark } from './CatMark';

type Site = { siteLogo?: string; siteName: string; newapiBaseUrl: string; configured?: boolean };

function BrandLogo({ logo, fallback }: { logo?: string; fallback?: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => {
    if (!failed.length) return;
    const retry = window.setTimeout(() => setFailed([]), 60_000);
    return () => window.clearTimeout(retry);
  }, [failed]);
  const src = [logo, fallback].find((url) => url && !failed.includes(url));
  if (!src) return <CatMark size={38} />;
  return (
    <img
      key={src}
      width="38"
      height="38"
      className="brand__logo"
      alt=""
      referrerPolicy="no-referrer"
      src={src}
      onError={() => setFailed((urls) => [...urls, src])}
    />
  );
}

export function useSite() {
  return useOutletContext<Site>();
}

export function Layout() {
  const [site, setSite] = useState<Site>({ siteName: '本站', newapiBaseUrl: '' });
  const { siteName } = site;
  useEffect(() => {
    let active = true;
    const update = () => {
      api<Site>('/api/site').then((data) => {
        if (active) setSite(data);
      }).catch(() => {});
    };
    update();
    const timer = window.setInterval(update, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    document.title = siteName + ' 抽奖';
  }, [siteName]);
  const { user, logout } = useAuth();
  const { pathname, search } = useLocation();
  const admin = pathname.startsWith('/admin');
  const [theme, set] = useState<{
    id: string;
    version: string;
    layouts: Record<string, string>;
    logo?: string;
    banner?: string;
    holiday?: string;
  }>();
  const lottery = pathname.match(/^\/lotteries\/(\d+)/)?.[1];
  const requested = new URLSearchParams(search).get('preview');
  const [previewId, previewTheme] = useState<string | null>(null);
  useEffect(() => {
    if (admin || !user?.isAdmin) previewTheme(null);
    else if (requested) previewTheme(requested);
  }, [admin, user?.isAdmin, requested]);
  const preview = user?.isAdmin && !admin ? requested || previewId : null;
  useEffect(() => {
    set(undefined);
    if (admin) return;
    let active = true;
    const params = new URLSearchParams();
    if (lottery) params.set('lottery', lottery);
    if (preview) params.set('preview', preview);
    api<NonNullable<typeof theme>>('/api/themes/active?' + params)
      .then((t) => {
        if (active) set(t);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [admin, lottery, preview]);
  const page = lottery
    ? 'lottery'
    : pathname === '/me'
      ? 'profile'
      : pathname === '/login'
        ? 'login'
        : 'home';
  const skin = admin ? undefined : theme;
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
    <div
      className="app-shell"
      data-page={page}
      data-theme={skin?.id}
      data-holiday={skin?.holiday}
      data-layout={skin?.layouts?.[page]}
    >
      {skin && (
        <link
          rel="stylesheet"
          href={`/api/themes/${skin.id}/styles.css?v=${skin.version}`}
          onError={() => set(undefined)}
        />
      )}
      {preview && user?.isAdmin && !admin && (
        <div className="preview-bar">
          主题预览 · {skin?.id} <Link to="/admin/themes">返回外观管理</Link>
        </div>
      )}
      <header className="site-header">
        <div className="container header__inner">
          <Link to="/" className="brand" aria-label={siteName + ' 抽奖首页'}>
            <BrandLogo key={site.siteLogo} logo={site.siteLogo} fallback={skin?.logo} />
            <span className="brand__text">
              <strong>{siteName}</strong>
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
        {skin?.banner && (page === 'home' || page === 'lottery') && <img className="theme-banner" alt="" src={skin.banner} />}
        <Outlet context={site} />
      </main>

      <footer className="site-footer">
        <div className="container footer__inner">
          <span>{siteName} 抽奖</span>
          <span>{siteName} 访问令牌登录 · 令牌不落库</span>
        </div>
      </footer>
    </div>
  );
}
