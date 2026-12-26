import { useState, useEffect, useRef } from 'react';
import { games, type LotteryDetail, type Prize } from '../types';
export function Reveal({
  game,
  prizes,
  winner,
  complete,
  auto = false,
}: {
  auto?: boolean;
  game: LotteryDetail['game'];
  prizes: Prize[];
  winner?: number;
  complete: () => void;
}) {
  const choices = [...prizes.map((p) => ({ id: p.id, name: p.name })), { id: 0, name: '谢谢参与' }];
  const result = choices.find((p) => p.id === (winner ?? 0)) ?? choices[choices.length - 1];
  const [phase, change] = useState<'ready' | 'running' | 'shown'>('ready');
  const [selected, select] = useState(-1);
  const [light, highlight] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = choices.indexOf(result),
    angle = 360 / choices.length;
  const grid = Array.from(
    { length: 8 },
    (_, i) => choices[(Math.floor(target / 8) * 8 + i) % choices.length],
  );
  const end = () => {
    change('shown');
    complete();
  };
  const start = (index = 0) => {
    if (phase !== 'ready') return;
    select(index);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || game === 'classic') end();
    else change('running');
  };
  useEffect(() => {
    if (game !== 'scratch' || !canvas.current) return;
    const c = canvas.current.getContext('2d')!;
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = '#6f819a';
    c.fillRect(0, 0, 300, 116);
    c.fillStyle = 'white';
    c.font = 'bold 20px sans-serif';
    c.fillText('刮开查看结果', 90, 66);
    c.globalCompositeOperation = 'destination-out';
  }, [game, phase === 'shown']);
  useEffect(() => {
    if (phase !== 'running' || game === 'scratch') return;
    let timer: number;
    let tick = 0;
    const steps = 16 + (target % 8);
    function next() {
      highlight(tick % 8);
      if (tick++ < steps) timer = window.setTimeout(next, 40 + (tick * tick) / 3);
      else timer = window.setTimeout(end, 350);
    }
    if (game === 'grid') next();
    else timer = window.setTimeout(end, game === 'wheel' ? 3200 : 950);
    return () => clearTimeout(timer);
  }, [phase, game, target]);
  useEffect(() => {
    if (!auto || phase !== 'ready' || game === 'scratch' || game === 'cards') return;
    const t = window.setTimeout(() => start(), 120);
    return () => clearTimeout(t);
  }, [auto]);
  const running = phase === 'running';
  return (
    <section className={'stage panel ' + (running ? 'running' : '')}>
      <h2>{games[game]}</h2>
      {phase === 'shown' ? (
        <>
          <p role="status" className="revealed">
            {winner ? '恭喜获得 ' + result.name : '本场未中奖，谢谢参与'}
          </p>
          <button
            className="btn btn--ghost"
            onClick={() => {
              select(-1);
              highlight(0);
              change('ready');
            }}
          >
            重播揭晓
          </button>
        </>
      ) : (
        <>
          {game === 'wheel' && (
            <div className="wheel">
              <svg viewBox="-110 -110 220 220" aria-label="奖品转盘">
                <g
                  style={{
                    transform: `rotate(${running ? 1800 - target * angle : 0}deg)`,
                    transition: running ? 'transform 3.1s cubic-bezier(.12,.7,.1,1)' : 'none',
                  }}
                >
                  {choices.map((p, i) => {
                    const a = (angle * Math.PI) / 360,
                      x = 100 * Math.sin(a),
                      y = -100 * Math.cos(a);
                    return (
                      <g key={i} transform={`rotate(${i * angle})`}>
                        <path
                          d={`M0 0 L${-x} ${y} A100 100 0 0 1 ${x} ${y} Z`}
                          fill={['#ffe6a4', '#ff906d', '#fff5df'][i % 3]}
                          stroke="#152338"
                        />
                        <text x="49" y="4" fill="#152338" fontSize="10" transform="rotate(-90)">
                          {p.name.slice(0, 5)}
                        </text>
                      </g>
                    );
                  })}
                  <circle r="19" fill="#192538" />
                  <text y="6" textAnchor="middle" fill="#ffc94a">
                    ★
                  </text>
                </g>
                <path d="M-9 -108 H9 L0 -84Z" fill="#b01936" />
              </svg>
            </div>
          )}
          {game === 'grid' && (
            <div className="game-grid">
              {[0, 1, 2, 7, -1, 3, 6, 5, 4].map((i) => (
                <div key={i} className={running && light === i ? 'lit' : ''}>
                  {i < 0 ? '★' : grid[i].name}
                </div>
              ))}
            </div>
          )}
          {game === 'cards' && (
            <div className="cards">
              {[0, 1, 2].map((i) => (
                <button
                  key={i}
                  disabled={running}
                  className={selected === i ? 'turn' : ''}
                  onClick={() => start(i)}
                  aria-label={`翻开第 ${i + 1} 张`}
                >
                  {selected === i ? result.name : '✦'}
                </button>
              ))}
            </div>
          )}
          {game === 'box' && (
            <div className="giftbox">
              <div>🎀</div>
            </div>
          )}
          {game === 'scratch' && (
            <div className="scratch">
              <strong>{result.name}</strong>
              <canvas
                width="300"
                height="116"
                ref={canvas}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  start();
                }}
                onPointerMove={(e) => {
                  const el = e.currentTarget;
                  if (!el.hasPointerCapture(e.pointerId)) return;
                  const r = el.getBoundingClientRect(),
                    ctx = el.getContext('2d')!;
                  ctx.beginPath();
                  ctx.arc(
                    ((e.clientX - r.left) * 300) / r.width,
                    ((e.clientY - r.top) * 116) / r.height,
                    22,
                    0,
                    Math.PI * 2,
                  );
                  ctx.fill();
                  const pixels = ctx.getImageData(0, 0, 300, 116).data;
                  let cleared = 0;
                  for (let i = 3; i < pixels.length; i += 16) if (pixels[i] === 0) cleared++;
                  if (cleared > 3600) end();
                }}
              />
            </div>
          )}
          <div className="form-actions">
            {!['cards', 'scratch'].includes(game) && (
              <button disabled={running} className="btn btn--primary" onClick={() => start()}>
                {running ? '正在揭晓…' : '揭晓结果'}
              </button>
            )}
            <button className="btn btn--ghost" onClick={end}>
              直接查看
            </button>
          </div>
        </>
      )}
    </section>
  );
}
