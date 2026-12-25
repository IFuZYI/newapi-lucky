import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="container page">
      <div className="state-block">
        <h1>页面走丢了</h1>
        <p>这条路径没有对应的票根。</p>
        <Link className="btn btn--primary" to="/">
          回到抽奖现场
        </Link>
      </div>
    </div>
  );
}
