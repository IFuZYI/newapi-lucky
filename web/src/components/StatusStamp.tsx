const LABELS: Record<string, string> = {
  open: '进行中',
  upcoming: '即将开始',
  ended: '待开奖',
  drawn: '已开奖',
  draft: '草稿',
  cancelled: '已取消',
};

export function StatusStamp({
  phase,
  animate = false,
}: {
  phase: string;
  animate?: boolean;
}) {
  const label = LABELS[phase] || phase;
  return (
    <span className={`stamp stamp--${phase} ${animate ? 'stamp--animate' : ''}`}>{label}</span>
  );
}
