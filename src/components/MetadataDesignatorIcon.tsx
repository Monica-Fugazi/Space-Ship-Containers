import React from 'react';

interface MetadataDesignatorIconProps {
  embedded: boolean;
  size?: number;
  className?: string;
}

/**
 * Distinct architectural emblem identifying containers that carry paired
 * embedded metadata & migrated settings inside their artifact bundle.
 */
export const MetadataDesignatorIcon: React.FC<MetadataDesignatorIconProps> = ({
  embedded,
  size = 18,
  className = '',
}) => {
  if (embedded) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-label="Embedded metadata paired"
        className={className}
      >
        {/* Outer octagonal container datum ring */}
        <polygon
          points="7,2.5 17,2.5 21.5,7 21.5,17 17,21.5 7,21.5 2.5,17 2.5,7"
          stroke="#F59E0B"
          strokeWidth="1.6"
          fill="rgba(245, 158, 11, 0.10)"
        />
        {/* Inner faceted crystal diamond core */}
        <polygon
          points="12,5.8 17.6,12 12,18.2 6.4,12"
          fill="#F59E0B"
          stroke="#FDE68A"
          strokeWidth="0.9"
        />
        {/* Internal facet axis */}
        <line x1="12" y1="5.8" x2="12" y2="18.2" stroke="#FEF3C7" strokeWidth="0.9" opacity="0.7" />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-label="Standard container without embedded metadata"
      className={className}
    >
      <rect
        x="3.5"
        y="3.5"
        width="17"
        height="17"
        rx="2.5"
        stroke="#64748B"
        strokeWidth="1.5"
        strokeDasharray="3 2"
      />
      <circle cx="12" cy="12" r="3.2" stroke="#64748B" strokeWidth="1.4" />
    </svg>
  );
};
