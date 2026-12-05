import React from 'react';

interface OmniFreeLogoProps {
  size?: number | 'sm' | 'md' | 'lg' | 'hero';
  showIcon?: boolean;
  showLockup?: boolean;
  glow?: boolean;
  className?: string;
}

export const OmniFreeLogo: React.FC<OmniFreeLogoProps> = ({
  size = 'md',
  showIcon = true,
  showLockup = true,
  glow = true,
  className = '',
}) => {
  let iconDimension = 26;
  let fontSizeOmni = 15;
  let fontSizeFree = 14;

  if (typeof size === 'number') {
    iconDimension = size;
  } else if (size === 'sm') {
    iconDimension = 18;
    fontSizeOmni = 11;
    fontSizeFree = 10;
  } else if (size === 'md') {
    iconDimension = 26;
    fontSizeOmni = 15;
    fontSizeFree = 14;
  } else if (size === 'lg') {
    iconDimension = 36;
    fontSizeOmni = 20;
    fontSizeFree = 19;
  } else if (size === 'hero') {
    iconDimension = 54;
    fontSizeOmni = 30;
    fontSizeFree = 28;
  }

  return (
    <div
      className={`omnifree-brand-lockup ${className}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '10px',
        userSelect: 'none',
      }}
    >
      {/* 1. Tripartite Infinity Mark (Concept 2 Geometry + Tripartite Aurora Palette) */}
      {showIcon && (
      <svg
        width={iconDimension}
        height={iconDimension}
        viewBox="0 0 104 104"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        style={{
          display: 'inline-block',
          verticalAlign: 'middle',
          flexShrink: 0,
          filter: glow ? 'drop-shadow(0 0 8px rgba(6, 182, 212, 0.45))' : 'none',
        }}
      >
        <defs>
          <linearGradient id="omni_nexus_left" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#06b6d4" />
            <stop offset="50%" stopColor="#3b82f6" />
            <stop offset="100%" stopColor="#8b5cf6" />
          </linearGradient>
          <linearGradient id="omni_nexus_right" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#8b5cf6" />
            <stop offset="50%" stopColor="#10b981" />
            <stop offset="100%" stopColor="#06b6d4" />
          </linearGradient>
        </defs>

        {/* Left Infinity Ribbon */}
        <path
          d="M 32 32 C 16 32, 12 48, 22 58 C 34 70, 70 34, 82 46 C 92 56, 88 72, 72 72 C 58 72, 48 60, 48 52"
          stroke="url(#omni_nexus_left)"
          strokeWidth="7"
          strokeLinecap="round"
          fill="none"
        />

        {/* Right Infinity Ribbon */}
        <path
          d="M 72 72 C 88 72, 92 56, 82 46 C 70 34, 34 70, 22 58 C 12 48, 16 32, 32 32 C 46 32, 56 44, 56 52"
          stroke="url(#omni_nexus_right)"
          strokeWidth="7"
          strokeLinecap="round"
          fill="none"
        />

        {/* Spark of Autonomous Freedom */}
        <polygon points="52,18 55,25 62,28 55,31 52,38 49,31 42,28 49,25" fill="#38bdf8" />
        <circle cx="52" cy="28" r="1.5" fill="#ffffff" />
      </svg>
      )}

      {/* 2. Strategy 3: The High-Tech Capsule Lockup */}
      {showLockup && (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            background: 'var(--omni-card, rgba(16, 20, 29, 0.85))',
            border: '1px solid var(--omni-border, #1e2637)',
            borderRadius: '8px',
            padding: '2px 4px',
            boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.18)',
          }}
        >
          <span
            style={{
              fontSize: `${fontSizeOmni}px`,
              fontWeight: 800,
              color: 'var(--omni-text, #f8fafc)',
              padding: '1px 8px',
              letterSpacing: '-0.3px',
              fontFamily: "'Inter', -apple-system, sans-serif",
            }}
          >
            OMNI
          </span>
          <span
            style={{
              fontSize: `${fontSizeFree}px`,
              fontWeight: 800,
              color: '#06070a',
              background: 'linear-gradient(135deg, #10b981 0%, #06b6d4 100%)',
              padding: '1px 8px',
              borderRadius: '5px',
              letterSpacing: '0.4px',
              fontFamily: "'Inter', -apple-system, sans-serif",
            }}
          >
            FREE
          </span>
        </div>
      )}
    </div>
  );
};
