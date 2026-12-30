export function LogoMark({ size = 42 }: { size?: number }) {
  return (
    <svg
      className="brand-mark"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="brand-gold"
          x1="8"
          y1="6"
          x2="56"
          y2="58"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="var(--color-accent-soft)" />
          <stop offset="0.52" stopColor="var(--color-accent)" />
          <stop offset="1" stopColor="var(--color-accent-strong)" />
        </linearGradient>
      </defs>
      <path
        d="M32 4.8 55.2 17.7v25.9L32 59.2 8.8 43.6V17.7L32 4.8Z"
        stroke="url(#brand-gold)"
        strokeWidth="2.6"
        strokeLinejoin="round"
        fill="var(--color-accent-soft)"
      />
      <path
        d="M32 10.8 49.8 20.8v19.9L32 51.2 14.2 40.7V20.8L32 10.8Z"
        stroke="var(--color-line-strong)"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="31.5" r="11.6" stroke="url(#brand-gold)" strokeWidth="2.8" />
      <path
        d="M32 24.2v8.1l5.8 3.1"
        stroke="var(--color-accent-strong)"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M32 4.8V9M55.2 17.7l-4.7 2.8M8.8 17.7l4.7 2.8"
        stroke="url(#brand-gold)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? 'brand-compact' : ''}`}>
      <LogoMark size={compact ? 34 : 42} />
      <div className="brand-copy">
        <span className="brand-name">遗迹回响</span>
        <span className="brand-sub">DOTA 2 · RESONANCE</span>
      </div>
    </div>
  );
}
