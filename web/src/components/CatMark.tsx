export function CatMark({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="CATCAT 猫头标志"
      className="cat-mark"
    >
      <rect width="64" height="64" rx="15" fill="currentColor" opacity="0.14" />
      <path
        d="M14 22 22 9l8 9h4l8-9 8 13c3 5 4 10 4 15 0 12-10 19-22 19S10 49 10 37c0-5 1-10 4-15Z"
        fill="var(--orange)"
      />
      <circle cx="24" cy="34" r="4" fill="var(--ink)" />
      <circle cx="40" cy="34" r="4" fill="var(--ink)" />
      <path
        d="M28 42c2.5 2.5 5.5 2.5 8 0"
        stroke="var(--ink)"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M16 35h-5M17 40l-5 2M48 35h5M47 40l5 2" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
