import React from 'react';

interface CreatorSignatureProps {
  className?: string;
  showTooltip?: boolean;
}

export const CreatorSignature: React.FC<CreatorSignatureProps> = ({
  className = '',
}) => {
  return (
    <div
      className={`creator-signature ${className}`}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: '2px 8px',
        borderRadius: '6px',
        background: 'rgba(56, 189, 248, 0.06)',
        border: '1px solid rgba(56, 189, 248, 0.2)',
        fontSize: '11px',
        fontWeight: 600,
        color: '#38bdf8',
        letterSpacing: '0.4px',
        userSelect: 'none',
      }}
      title="OmniFree · Handcrafted with pride by Mahi (EHMahi9) · 100% Free Autonomous Multi-AI Council"
    >
      <span style={{ color: '#64748b', fontWeight: 500 }}>by</span>
      <span style={{ color: '#f1f5f9', fontWeight: 700 }}>Mahi</span>
      <span
        style={{
          width: '5px',
          height: '5px',
          borderRadius: '50%',
          background: '#10b981',
          boxShadow: '0 0 6px #10b981',
        }}
        title="Zero-cost open-weights engine active"
      />
    </div>
  );
};
