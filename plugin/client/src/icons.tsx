import * as React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

export function MarkmapIcon({ size = 20, active }: { size?: number; active?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={active ? 1.85 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8.5 12C12 12 12 6.5 16.5 6.5" />
      <path d="M8.5 12H17" />
      <path d="M8.5 12C12 12 12 17.5 16.5 17.5" />
      <circle cx="5.75" cy="12" r="2.75" fill={active ? 'currentColor' : 'none'} />
      <circle cx="18.75" cy="6.5" r="2" fill={active ? 'currentColor' : 'none'} />
      <circle cx="19.25" cy="12" r="2" fill={active ? 'currentColor' : 'none'} />
      <circle cx="18.75" cy="17.5" r="2" fill={active ? 'currentColor' : 'none'} />
    </svg>
  );
}

export function IconPlainText({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M4 5.5h12" />
      <path d="M4 10h9" />
      <path d="M4 14.5h11" />
    </svg>
  );
}

export function IconMarkdown({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="2.5" y="4" width="15" height="12" rx="2" />
      <path d="M5.5 13V7.5L8 10.5L10.5 7.5V13" />
      <path d="M14.5 7.5V12.5" />
      <path d="M12.75 10.75L14.5 12.5L16.25 10.75" />
    </svg>
  );
}

export function IconExport({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M10 2v10m-4-4 4 4 4-4M3 12v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" />
    </svg>
  );
}

export function IconAlignColumns({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M3 2.5v15M6 5h10M6 10h6M6 15h9" />
    </svg>
  );
}

export function IconMindmap({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="4.5" cy="10" r="2.2" />
      <path d="M6.7 10C9.5 10 9.5 5.5 13 5.5" />
      <path d="M6.7 10H13.5" />
      <path d="M6.7 10C9.5 10 9.5 14.5 13 14.5" />
      <circle cx="15" cy="5.5" r="1.7" />
      <circle cx="15.5" cy="10" r="1.7" />
      <circle cx="15" cy="14.5" r="1.7" />
    </svg>
  );
}

export function IconFolderOpen({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M2.75 6.25A1.75 1.75 0 0 1 4.5 4.5h3.2l1.6 1.75h6.2a1.75 1.75 0 0 1 1.75 1.75v6.25A1.75 1.75 0 0 1 15.5 16h-11a1.75 1.75 0 0 1-1.75-1.75V6.25Z" />
      <path d="M2.75 9.25h14.5" />
    </svg>
  );
}

export function IconFilePlus({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M5 3.25h6.5L15.5 7.25v9.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4.25a1 1 0 0 1 1-1Z" />
      <path d="M11.5 3.25v4h4" />
      <path d="M10 10v4.5" />
      <path d="M7.75 12.25h4.5" />
    </svg>
  );
}

export function IconSave({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 3.5h9.5l3 3v9.5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-11.5a1 1 0 0 1 1-1Z" />
      <path d="M6.5 3.5v4h6v-4" />
      <path d="M6.5 16.5v-5h7v5" />
    </svg>
  );
}

export function IconUndo({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M6.75 7.25L3.5 10.5l3.25 3.25" />
      <path d="M4 10.5h7.5a4 4 0 1 1 0 8H9" transform="translate(0 -2.25)" />
    </svg>
  );
}

export function IconRedo({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M13.25 7.25L16.5 10.5l-3.25 3.25" />
      <path d="M16 10.5H8.5a4 4 0 1 0 0 8H11" transform="translate(0 -2.25)" />
    </svg>
  );
}

export function IconCompass({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="10" cy="10" r="7.25" />
      <polygon points="12.8 7.2 11.2 11.2 7.2 12.8 8.8 8.8 12.8 7.2" />
    </svg>
  );
}

export function IconSearch({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" />
      <path d="M13.2 13.2L16.5 16.5" />
    </svg>
  );
}

export function IconClose({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M5.5 5.5l9 9" />
      <path d="M14.5 5.5l-9 9" />
    </svg>
  );
}

export function IconZoomIn({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className={className} aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" />
      <path d="M9 6.5v5M6.5 9h5M13.2 13.2l3.3 3.3" />
    </svg>
  );
}

export function IconZoomOut({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className={className} aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" />
      <path d="M6.5 9h5M13.2 13.2l3.3 3.3" />
    </svg>
  );
}

export function IconFit({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3.5 7V4.5a1 1 0 0 1 1-1H7" />
      <path d="M13 3.5h2.5a1 1 0 0 1 1 1V7" />
      <path d="M16.5 13v2.5a1 1 0 0 1-1 1H13" />
      <path d="M7 16.5H4.5a1 1 0 0 1-1-1V13" />
      <circle cx="10" cy="10" r="1.5" />
    </svg>
  );
}

export function IconSidebarRight({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="3" y="3.5" width="14" height="13" rx="1.8" />
      <path d="M12.5 3.5v13" />
    </svg>
  );
}

export function IconArrowUp({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M10 15.5V4.5" />
      <path d="M6 8.5L10 4.5l4 4" />
    </svg>
  );
}

export function IconArrowDown({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M10 4.5v11" />
      <path d="M6 11.5L10 15.5l4-4" />
    </svg>
  );
}

export function IconPromote({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M15.5 10H5.5" />
      <path d="M9 6.5L5.5 10L9 13.5" />
      <path d="M3.5 5v10" />
    </svg>
  );
}

export function IconDemote({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4.5 10h10" />
      <path d="M11 6.5L14.5 10L11 13.5" />
      <path d="M16.5 5v10" />
    </svg>
  );
}

export function IconAddChild({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M5 4.5v7a2 2 0 0 0 2 2h4" />
      <path d="M14 10.5v6" />
      <path d="M11 13.5h6" />
    </svg>
  );
}

export function IconAddSibling({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 6h8" />
      <path d="M4 13.5h5" />
      <path d="M14 10.5v6" />
      <path d="M11 13.5h6" />
    </svg>
  );
}

export function IconTrash({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4 5.5h12" />
      <path d="M7.5 5.5V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.5" />
      <path d="M5.5 5.5l.8 10a1.5 1.5 0 0 0 1.5 1.4h4.4a1.5 1.5 0 0 0 1.5-1.4l.8-10" />
    </svg>
  );
}

export function IconAlert({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M10 3.25L17 15.75H3L10 3.25Z" />
      <path d="M10 8v3.5" />
      <circle cx="10" cy="13.75" r="0.6" fill="currentColor" />
    </svg>
  );
}

export function IconSpark({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M10 3v14M3 10h14M5.3 5.3l9.4 9.4M14.7 5.3l-9.4 9.4" opacity="0.35" />
      <circle cx="10" cy="10" r="2.2" />
    </svg>
  );
}

/** Quote a selected mind-map branch into the conversation composer. */
export function IconQuoteToChat({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3.5 5.25h13v8.5h-6.1L6.3 16.25v-2.5H3.5Z" />
      <path d="M7.2 8h5.6" />
      <path d="M7.2 10.5h3.4" />
    </svg>
  );
}
