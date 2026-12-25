import React from 'react';

interface WaAgentLogoProps {
  size?: number;
  className?: string;
  title?: string;
}

export const WaAgentLogo: React.FC<WaAgentLogoProps> = ({
  size = 36,
  className = '',
  title = 'WA AGENT',
}) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 108 108"
      fill="none"
      role="img"
      aria-label={title}
      className={className}
    >
      <defs>
        <linearGradient id="waLogoBg" x1="12" y1="8" x2="96" y2="100" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--md-accent, #6B5CE7)" />
          <stop offset="100%" stopColor="#3730A3" />
        </linearGradient>
        <linearGradient id="waLogoBorder" x1="16" y1="12" x2="92" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.08" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="100" height="100" rx="28" fill="url(#waLogoBg)" />
      <rect x="5" y="5" width="98" height="98" rx="27" stroke="url(#waLogoBorder)" strokeWidth="2" />
      <path
        d="M30 28h48c6.627 0 12 5.373 12 12v22c0 6.627-5.373 12-12 12H51.5L38 83.6c-1.85 1.32-4.4 0-4.4-2.28V74H30c-6.627 0-12-5.373-12-12V40c0-6.627 5.373-12 12-12Z"
        fill="#FFFFFF"
        fillOpacity="0.14"
        stroke="#FFFFFF"
        strokeOpacity="0.42"
        strokeWidth="2.2"
      />
      <path
        d="M27.5 40l6.8 22 7.1-15 7.1 15L55.3 40"
        stroke="#FFFFFF"
        strokeWidth="5.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M61.5 62l9-22 9 22M65.1 54.4h10.8"
        stroke="#EEF2FF"
        strokeWidth="5.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
