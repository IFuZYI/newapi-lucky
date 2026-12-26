import { useSite } from '../components/Layout';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../api';
import { useAuth } from '../auth';
import { useToast } from '../toast';

export function LoginPage() {
  const { user, loading, login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const toast = useToast();
  const [key, setKey] = useState('');
  const [show, setShow] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { siteName, newapiBaseUrl, configured } = useSite();
  const newapiHost = newapiBaseUrl ? new URL(newapiBaseUrl).host : '';

  const requestedNext = params.get('next') || '/';
  const next = requestedNext.startsWith('/') && !requestedNext.startsWith('//') ? requestedNext : '/';

  if (!loading && user) return <Navigate to={next} replace />;
  if (configured === false) {
    return (
      <div className="container page">
        <section className="panel">
          <h1>登录服务尚未配置</h1>
          <p>请管理员在部署环境中设置 <code>NEWAPI_BASE_URL</code> 并重启服务。</p>
        </section>
      </div>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!key.trim()) {
      setError('请输入访问令牌');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const loggedIn = await login(key.trim());
      toast.success(`欢迎回来，${loggedIn.displayName || loggedIn.username}`);
      navigate(next, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '登录失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="container page login-page">
      <div className="login-grid">
        <section data-block="help" className="login-intro">
          <h1>用 {siteName} <span>账号登录</span></h1>
          <p className="lead">
            使用已有的 {siteName} 账号即可参与抽奖，无需单独注册。验证访问令牌后，本站通过{' '}
            <code>username</code> 和 <code>email</code> 识别你的账号。未绑定邮箱也可以登录。
          </p>
          <ol className="steps">
            <li>
              <strong>打开 {siteName} 面板</strong>
              <span>
                {newapiHost ? (
                  <>
                    前往{' '}
                    <a href={newapiBaseUrl} target="_blank" rel="noreferrer">
                      {newapiHost}
                    </a>{' '}
                    并登录你的账号。
                  </>
                ) : (
                  '请先在账号面板中登录。'
                )}
              </span>
            </li>
            <li>
              <strong>创建访问令牌</strong>
              <span>
                进入个人设置 → 安全设置 → 访问令牌，勾选「个人资料」读取（<code>profile:read</code>
                ）即可登录。
              </span>
            </li>
            <li>
              <strong>粘贴并登录</strong>
              <span>
                令牌以 <code>nap_</code> 开头。模型 API Key（<code>sk-</code>）不能用于登录。
              </span>
            </li>
          </ol>
          <p className="login-note">
            本站仅在登录时使用令牌向 {siteName} 校验身份，不保存令牌，也不将其写入日志。
          </p>
        </section>

        <section data-block="form" className="panel login-card ticket">
          <div className="ticket__top">
            <span className="ticket__brand">{siteName} 抽奖</span>
            <span className="login-card__tag">登录</span>
          </div>
          <h2>粘贴访问令牌</h2>
          <form onSubmit={submit} className="form">
            <label className="field">
              <span>{siteName} 访问令牌</span>
              <div className="input-with-action">
                <input
                  type={show ? 'text' : 'password'}
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                  placeholder="nap_..."
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                />
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setShow((value) => !value)}
                >
                  {show ? '隐藏' : '显示'}
                </button>
              </div>
            </label>
            {error ? (
              <p className="form-error" role="alert">
                {error.replaceAll('New API', () => siteName)}
              </p>
            ) : null}
            <button type="submit" className="btn btn--primary btn--full" disabled={submitting}>
              {submitting ? '正在验证…' : '验证并登录'}
            </button>
          </form>
          <div className="ticket__divider" aria-hidden="true" />
          <p className="muted login-card__foot">登录后可在「我的」查看参与记录与中奖奖品。</p>
        </section>
      </div>
    </div>
  );
}
