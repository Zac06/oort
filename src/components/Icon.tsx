import type { CSSProperties } from "react";

const PATHS: Record<string, string[]> = {
  folder: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  save: ["M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z", "M17 21v-8H7v8", "M7 3v5h8"],
  sidebar: ["M3 4h18v16H3z", "M9 4v16"],
  "panel-right": ["M3 4h18v16H3z", "M15 4v16"],
  sliders: ["M4 6h9", "M17 6h3", "M4 12h3", "M11 12h9", "M4 18h11", "M19 18h1", "M15 4v4", "M9 10v4", "M17 16v4"],
  chat: ["M21 11.5a8.4 8.4 0 0 1-8.5 8.4c-1.5 0-2.9-.4-4.1-1L3 20l1.2-4.3A8.4 8.4 0 1 1 21 11.5z"],
  search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3"],
  "zoom-in": ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3", "M11 8v6", "M8 11h6"],
  "zoom-out": ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3", "M8 11h6"],
  text: ["M5 6V4h14v2", "M12 4v16", "M9 20h6"],
  marker: ["m9 11-6 6v3h9l3-3", "M15 4l5 5-9.5 9.5-5-5z"],
  pen: ["M12 20h9", "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"],
  comment: ["M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"],
  image: ["M3 5h18v14H3z", "M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z", "m21 15-5-5L5 19"],
  signature: ["M3 16c3 0 5-9 7-9s1 7 4 7 3-4 7-4", "M3 21h18"],
  undo: ["M9 14 4 9l5-5", "M4 9h11a5 5 0 0 1 0 10h-4"],
  redo: ["m15 14 5-5-5-5", "M20 9H9a5 5 0 0 0 0 10h4"],
  present: ["M3 4h18v12H3z", "M12 8l4 2-4 2z", "M8 20h8", "M12 16v4"],
  print: ["M6 9V3h12v6", "M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2", "M6 14h12v7H6z"],
  settings: [
    "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01A1.65 1.65 0 0 0 10 3.09V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
    "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  ],
  sun: ["M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M12 2v2", "M12 20v2", "m4.9 4.9 1.4 1.4", "m17.7 17.7 1.4 1.4", "M2 12h2", "M20 12h2", "m4.9 19.1 1.4-1.4", "m17.7 6.3 1.4-1.4"],
  moon: ["M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"],
  x: ["M6 6l12 12", "M18 6 6 18"],
  plus: ["M12 5v14", "M5 12h14"],
  minus: ["M5 12h14"],
  "chevron-left": ["m15 6-6 6 6 6"],
  "chevron-right": ["m9 6 6 6-6 6"],
  "chevron-down": ["m6 9 6 6 6-6"],
  trash: ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13", "M10 11v5", "M14 11v5"],
  download: ["M12 4v11", "m7 11 5 5 5-5", "M4 20h16"],
  check: ["m5 12 5 5 9-10"],
  alert: ["M12 3 2 20h20z", "M12 10v4", "M12 17v.01"],
  copy: ["M9 9h11v11H9z", "M5 15H4V4h11v1"],
  send: ["M4 12 21 4l-6 17-4-7z", "m11 14 10-10"],
  stop: ["M6 6h12v12H6z"],
  refresh: ["M20 11a8 8 0 0 0-14.9-3", "M4 4v4h4", "M4 13a8 8 0 0 0 14.9 3", "M20 20v-4h-4"],
  external: ["M14 4h6v6", "M20 4 10 14", "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"],
  lock: ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 8 0v4"],
  file: ["M6 3h8l4 4v14H6z", "M14 3v4h4"],
  page: ["M6 3h12v18H6z", "M9 8h6", "M9 12h6", "M9 16h4"],
  "arrow-right": ["M4 12h16", "m13 6 6 6-6 6"],
  "arrow-left": ["M20 12H4", "m11 6-6 6 6 6"],
  bookmark: ["M6 3h12v18l-6-4-6 4z"],
  eye: ["M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
  pipette: ["m12 8 4 4", "M5 19l-1 1", "m14.5 5.5 4 4-9 9H6v-3.5z"],
  sparkles: ["m12 3 1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z", "M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"],
  mic: ["M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z", "M5 11a7 7 0 0 0 14 0", "M12 18v3", "M9 21h6"],
  audio: ["M4 10v4", "M8 7v10", "M12 4v16", "M16 8v8", "M20 11v2"],
  merge: ["M6 3v6a6 6 0 0 0 6 6 6 6 0 0 1 6 6", "M18 3v6a6 6 0 0 1-6 6 6 6 0 0 0-6 6"],
  scan: ["M4 8V5h3", "M17 5h3v3", "M20 16v3h-3", "M7 19H4v-3", "M7 12h10"],
  globe: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M3 12h18", "M12 3a14 14 0 0 1 0 18", "M12 3a14 14 0 0 0 0 18"],
  shield: ["M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"],
  seal: ["M12 3l2.5 1.8 3-.2.9 2.9 2.6 1.6-1.1 2.9 1.1 2.9-2.6 1.6-.9 2.9-3-.2L12 21l-2.5-1.8-3 .2-.9-2.9L3 14.9 4.1 12 3 9.1l2.6-1.6.9-2.9 3 .2z", "m9 12 2 2 4-4"],
  layers: ["m12 3 9 5-9 5-9-5z", "m3 13 9 5 9-5", "m3 17 9 5 9-5"],
  rotate: ["M20 12a8 8 0 1 1-2.3-5.7", "M20 4v5h-5"],
  split: ["M8 3 3 8l5 5", "M3 8h12a6 6 0 0 1 6 6v7", "M8 21 3 16l5-5"],
  compress: ["M4 9h6V3", "M20 9h-6V3", "M4 15h6v6", "M20 15h-6v6"],
  scissors: ["M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M8.1 8.1 20 20", "M20 4 8.1 15.9"],
  cursor: ["m5 3 6 17 2.5-6.5L20 11z"],
  sigma: ["M18 5H6l6 7-6 7h12"],
  grid: ["M4 4h7v7H4z", "M13 4h7v7h-7z", "M4 13h7v7H4z", "M13 13h7v7h-7z"],
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, style, className }: { name: IconName | string; size?: number; style?: CSSProperties; className?: string }) {
  const paths = PATHS[name] ?? PATHS.file;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      {paths.map((d, index) => (
        <path key={index} d={d} />
      ))}
    </svg>
  );
}

/** The app icon without its tile, so it sits on any background. Colours come from --mark-* (see styles.css). */
export function OortMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="128 128 768 768" aria-hidden="true">
      <g transform="rotate(-22 512 512)" fill="none" stroke="var(--mark-ring)" strokeWidth="44">
        <ellipse cx="512" cy="512" rx="372" ry="158" />
      </g>
      <rect x="336" y="278" width="352" height="468" rx="42" fill="var(--mark-page)" />
      <g fill="var(--mark-ink)">
        <rect x="398" y="389" width="228" height="30" rx="15" />
        <rect x="398" y="461" width="172" height="30" rx="15" opacity="0.82" />
        <rect x="398" y="533" width="228" height="30" rx="15" opacity="0.82" />
        <rect x="398" y="605" width="118" height="30" rx="15" opacity="0.5" />
      </g>
      <g transform="rotate(-22 512 512)">
        <path d="M 140 512 A 372 158 0 0 0 884 512" fill="none" stroke="var(--mark-ring)" strokeWidth="44" />
        <circle cx="193" cy="593.4" r="40" fill="var(--mark-page)" />
        <circle cx="193" cy="593.4" r="24" fill="#f8fafb" />
        <circle cx="193" cy="593.4" r="11" fill="var(--mark-ring)" />
      </g>
    </svg>
  );
}
