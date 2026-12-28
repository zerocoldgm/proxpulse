import { useId } from 'react';

export default function Logo({ className = 'h-8 w-8' }) {
  const id = useId();
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop stopColor="#3b82f6" />
          <stop offset="1" stopColor="#1d4ed8" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="32" height="32" rx="10" fill={`url(#${id})`} />
      <rect
        x="2.75"
        y="2.75"
        width="30.5"
        height="30.5"
        rx="9.25"
        stroke="white"
        strokeOpacity="0.18"
        strokeWidth="1.5"
      />
      <path
        d="M7.5 19.5H12.5L15.3 11.8L19.4 24.4L22.4 16.5L24.5 19.5H28.5"
        stroke="white"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
