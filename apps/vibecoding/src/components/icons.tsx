type P = { size?: number; className?: string };
const base = (size: number) => ({
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
  stroke: 'currentColor', strokeWidth: 1.8,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
});

export const PanelLeft = ({ size = 18 }: P) => (
  <svg {...base(size)}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18" /></svg>
);
export const Pencil = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
);
export const Check = ({ size = 16 }: P) => (
  <svg {...base(size)} strokeWidth={2.4}><path d="M20 6 9 17l-5-5" /></svg>
);
export const ChevronDown = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="m6 9 6 6 6-6" /></svg>
);
export const ArrowDown = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M12 5v14" /><path d="m19 12-7 7-7-7" /></svg>
);
export const X = ({ size = 18 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="9" /><path d="m15 9-6 6M9 9l6 6" /></svg>
);
export const FileIcon = ({ size = 15 }: P) => (
  <svg {...base(size)}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" /><path d="M14 2v6h6" /></svg>
);
export const TerminalIcon = ({ size = 15 }: P) => (
  <svg {...base(size)}><path d="m4 17 6-6-6-6" /><path d="M12 19h8" /></svg>
);
export const Plus = ({ size = 17 }: P) => (
  <svg {...base(size)}><path d="M12 5v14M5 12h14" /></svg>
);
export const Refresh = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>
);
export const Expand = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M16 3h3a2 2 0 0 1 2 2v3" /><path d="M8 21H5a2 2 0 0 1-2-2v-3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" /></svg>
);
export const Shrink = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M9 3v4a2 2 0 0 1-2 2H3" /><path d="M15 3v4a2 2 0 0 0 2 2h4" /><path d="M9 21v-4a2 2 0 0 0-2-2H3" /><path d="M15 21v-4a2 2 0 0 1 2-2h4" /></svg>
);
export const Palette = ({ size = 18 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="9" /><circle cx="8.5" cy="10" r="1.2" fill="currentColor" /><circle cx="12" cy="7.5" r="1.2" fill="currentColor" /><circle cx="15.5" cy="10" r="1.2" fill="currentColor" /></svg>
);
export const Paperclip = ({ size = 18 }: P) => (
  <svg {...base(size)}><path d="M21 8 12 17a4 4 0 0 1-6-5l8-8a3 3 0 0 1 4 4l-8 8" /></svg>
);
export const Globe = ({ size = 18 }: P) => (
  <svg {...base(size)}><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18" /></svg>
);
export const Sparkles = ({ size = 18 }: P) => (
  <svg {...base(size)}><path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6Z" /><path d="M18 16.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z" /></svg>
);
export const Mic = ({ size = 18 }: P) => (
  <svg {...base(size)}><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 11a7 7 0 0 0 14 0" /><path d="M12 18v4" /></svg>
);
export const Chat = ({ size = 18 }: P) => (
  <svg {...base(size)}><path d="M21 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2Z" /></svg>
);
export const Zap = ({ size = 18 }: P) => (
  <svg {...base(size)} strokeWidth={2} fill="currentColor"><path d="M13 2 4 14h6l-1 8 9-12h-6Z" /></svg>
);
export const KeyIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}><circle cx="8" cy="15" r="4" /><path d="m10.8 12.2 8-8" /><path d="m17 5 2.5 2.5" /><path d="m14.5 7.5 2.5 2.5" /></svg>
);
