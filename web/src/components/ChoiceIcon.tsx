// One set of line icons for prize delivery, draw rules and reveal games.
const paths: Record<string, string> = {
  file: 'M14 3H5v18h14V8l-5-5v5h5M12 11v6m-3-3 3 3 3-3',
  text: 'M4 4h16v13H9l-5 4V4Zm4 5h8m-8 4h5',
  code: 'M2 5h20v4a3 3 0 0 0 0 6v4H2v-4a3 3 0 0 0 0-6V5Zm13 3v1m0 3v1m0 3v.1',
  link: 'M10 13a4 4 0 0 0 6 0l4-4a4.2 4.2 0 0 0-6-6l-2 2M14 11a4 4 0 0 0-6 0l-4 4a4.2 4.2 0 0 0 6 6l2-2',
  manual: 'M10 12V4a2 2 0 0 1 4 0v6l5 1q3 .6 2 5l-2 5H9l-6-7a2 2 0 0 1 3-3l4 4M4 4l2 2m12 0 2-2',
  timed: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l4 2',
  full: 'M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM3 20a7 6 0 0 1 14 0m0-15a4 4 0 0 1 0 7m1 3q4 1 4 5',
  instant: 'M14 2 4 14h7l-1 8 10-12h-7l1-8Z',
  fixed: 'm3 7 9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4',
  probability: 'm5 19 14-14M10 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm10 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  classic: 'm12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1 3-6Z',
  wheel: 'M17 4a9 9 0 1 1-10 0M9 2h6l-3 6-3-6Zm3 10 8-3m-8 3 5 7m-5-7-5 7m5-7-8-3',
  grid: 'M3 3h18v18H3V3Zm6 0v18m6-18v18M3 9h18M3 15h18',
  scratch: 'M3 5h18v14H3V5Zm4 8 3-4m0 6 5-6m-1 6 3-4',
  cards: 'M9 5h12v16H9V5ZM6 18l-4-14 10-2m3 8 2 3-2 3-2-3 2-3Z',
  box: 'M3 10V8a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5v2H3Zm1 0v10h16V10m-10 0v4h4v-4M8 4v6m8-6v6',
};

export function ChoiceIcon({ id }: { id: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[id]} />
    </svg>
  );
}
