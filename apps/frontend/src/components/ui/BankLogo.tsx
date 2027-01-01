'use client';

interface BankLogoProps {
  bankId: string;
  className?: string;
  size?: number;
}

/**
 * Distinct geometric brand marks for Byte City's five banks (Rulebook §§01 & 05) plus CASH.
 * Pure inline SVG — zero external requests, sharp at any size (12px–64px) and in print/SVG exports.
 */
export function BankLogo({ bankId, className = 'h-5 w-5', size }: BankLogoProps) {
  const id = (bankId ?? 'BCB').toUpperCase();
  const dims = size ? { width: size, height: size } : {};

  switch (id) {
    case 'BCB':
      // Byte City Bank: geometric skyline towers + Golden Hour spark bar
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} {...dims} aria-hidden="true">
          <rect x="3" y="9" width="4.5" height="11" rx="1" fill="currentColor" opacity="0.82" />
          <rect x="9.75" y="4" width="4.5" height="16" rx="1" fill="currentColor" />
          <rect x="16.5" y="11" width="4.5" height="9" rx="1" fill="currentColor" opacity="0.82" />
          <rect x="2.5" y="19" width="19" height="2" rx="1" fill="#F97316" />
          <circle cx="12" cy="7.5" r="1.2" fill="#F97316" />
        </svg>
      );

    case 'DOEL':
      // Doel Wallet: stylized swift Doel bird wing inside a wallet curve
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} {...dims} aria-hidden="true">
          <path
            d="M3.5 14.5C6.5 12.2 10 9.5 16.8 5.2C14.8 9.2 14.1 12.2 15.8 14.8C13.1 14.5 10.6 15.3 8.2 17.5C7 18.6 5.2 18.8 4 17.8C3.2 17.1 2.9 15.2 3.5 14.5Z"
            fill="currentColor"
          />
          <path
            d="M16.8 5.2L20.5 6.3L16.2 8.7"
            fill="currentColor"
            opacity="0.88"
          />
          <circle cx="15.2" cy="7.4" r="0.9" fill="#0F766E" />
          <path
            d="M5 19.2H18.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            opacity="0.55"
          />
        </svg>
      );

    case 'NEON':
      // Neon Bank: electric geometric prism 'N' ribbon
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} {...dims} aria-hidden="true">
          <path
            d="M5 19V5L10.2 5L14.2 12.2L14.2 5L19 5V19H13.8L9.8 11.8V19H5Z"
            fill="currentColor"
            opacity="0.22"
          />
          <path
            d="M6 18.5V6L18 18V5.5"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="18" cy="5.5" r="1.9" fill="#22D3EE" />
        </svg>
      );

    case 'OHB':
      // Old Harbour Bank: maritime harbour arch + anchor emblem
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} {...dims} aria-hidden="true">
          <circle cx="12" cy="6.2" r="2.2" stroke="currentColor" strokeWidth="2" />
          <path
            d="M12 8.5V18.5"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M8.5 11.2H15.5"
            stroke="#FBBF24"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M5.5 14.5C5.5 17.8 8.4 19.5 12 19.5C15.6 19.5 18.5 17.8 18.5 14.5"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path d="M4.2 15.8L5.5 14L7.2 15.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M16.8 15.6L18.5 14L19.8 15.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'SKY':
      // Skyline Bank: rising horizon sun + twin curved arcs
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} {...dims} aria-hidden="true">
          <path d="M7 14.5A5 5 0 0 1 17 14.5" fill="currentColor" opacity="0.32" />
          <path
            d="M3.5 15C6.2 10.6 9.1 8.5 12 8.5C14.9 8.5 17.8 10.6 20.5 15"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M5.5 18.2H18.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.7"
          />
          <circle cx="12" cy="13.5" r="2.2" fill="#FDE047" />
        </svg>
      );

    case 'CASH':
      // Cash exit / ATM withdrawal glyph
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} {...dims} aria-hidden="true">
          <rect x="3" y="6.5" width="18" height="11" rx="2.5" stroke="currentColor" strokeWidth="2" />
          <circle cx="12" cy="12" r="2.5" fill="currentColor" />
          <path d="M6.5 10V14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
          <path d="M17.5 10V14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
        </svg>
      );

    default:
      // Fallback vault mark for unknown / unmapped banks
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} {...dims} aria-hidden="true">
          <rect x="4" y="5" width="16" height="14" rx="3" stroke="currentColor" strokeWidth="2" />
          <path d="M12 9V13M12 16H12.01" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
  }
}
