import { useEffect, useRef, useState } from 'react';

export function Countdown({
  target,
  onDone,
  compact = false,
}: {
  target: string;
  onDone?: () => void;
  compact?: boolean;
}) {
  const targetMs = new Date(target).getTime();
  const [now, setNow] = useState(() => Date.now());
  const doneRef = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    setNow(Date.now());
    doneRef.current = false;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= targetMs && !doneRef.current) {
        doneRef.current = true;
        onDoneRef.current?.();
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [targetMs]);

  const diff = Math.max(0, targetMs - now);
  if (diff <= 0) {
    return <span className="countdown countdown--done">已到时间</span>;
  }

  const days = Math.floor(diff / 86_400_000);
  const hours = Math.floor((diff % 86_400_000) / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  const seconds = Math.floor((diff % 60_000) / 1000);
  const pad = (value: number) => String(value).padStart(2, '0');

  return (
    <span className={`countdown ${compact ? 'countdown--compact' : ''}`}>
      {days > 0 ? `${days}天 ` : ''}
      {pad(hours)}:{pad(minutes)}:{pad(seconds)}
    </span>
  );
}
