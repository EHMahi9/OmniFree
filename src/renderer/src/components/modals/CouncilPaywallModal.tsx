import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_COUNCIL_MEMBERS, MODEL_CATALOG } from '../../../../shared/models';
import type { BillingStatus } from '../../../../shared/types';

interface CouncilPaywallModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUpgradeSuccess?: (status: BillingStatus) => void;
  onSelectFreeModel?: () => void;
}

export const CouncilPaywallModal: React.FC<CouncilPaywallModalProps> = ({
  isOpen,
  onClose,
  onUpgradeSuccess,
  onSelectFreeModel,
}) => {
  const [licenseKey, setLicenseKey] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);



  const dialogRef = useRef<HTMLDialogElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      previousFocusRef.current?.focus?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const councilModels = DEFAULT_COUNCIL_MEMBERS.map((key) => MODEL_CATALOG[key].shortName);

  const handleCheckout = async (plan: 'monthly' | 'credits') => {
    if (typeof window === 'undefined' || !window.electronAPI?.billingCreateCheckoutSession) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await window.electronAPI.billingCreateCheckoutSession(plan);
      if (res.ok) {
        setNotice({ ok: true, text: 'Stripe Checkout opened in your browser. Activate your license key once complete.' });
      } else {
        setNotice({ ok: false, text: res.error || 'Unable to start Stripe Checkout.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyLicense = async () => {
    if (!licenseKey.trim() || typeof window === 'undefined' || !window.electronAPI?.billingVerifyLicense) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await window.electronAPI.billingVerifyLicense(licenseKey.trim());
      if (res.ok && res.status) {
        setNotice({ ok: true, text: `Activated: ${res.status.planName}` });
        onUpgradeSuccess?.(res.status);
        setLicenseKey('');
        setTimeout(() => onClose(), 600);
      } else {
        setNotice({ ok: false, text: res.error || 'License verification failed.' });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      aria-modal="true"
      aria-label="Demo Billing Council Pro"
      style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: '100%',
      height: '100%',
      maxWidth: 'none',
      maxHeight: 'none',
      margin: 0,
      padding: 0,
      border: 0,
      color: 'inherit',
      background: 'var(--omni-modal-backdrop, rgba(5, 7, 10, 0.85))',
      backdropFilter: 'blur(6px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1100,
    }}>
      <div style={{
        background: 'var(--omni-surface, #0d1117)',
        border: '1px solid var(--omni-border, #30363d)',
        borderRadius: '12px',
        width: '560px',
        maxWidth: '92vw',
        padding: '28px',
        color: 'var(--omni-text, #f0f6fc)',
        boxShadow: '0 25px 60px rgba(0, 0, 0, 0.55)',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '18px' }}>
          <div>
            <div style={{
              display: 'inline-block',
              fontSize: '11px',
              fontWeight: 700,
              letterSpacing: '0.8px',
              textTransform: 'uppercase',
              color: 'var(--omni-accent, #38bdf8)',
              background: 'var(--omni-accent-bg, rgba(56, 189, 248, 0.12))',
              padding: '3px 8px',
              borderRadius: '4px',
              marginBottom: '8px',
            }}>
              Demo Billing · Council Pro Required
            </div>
            <h2 style={{ fontSize: '20px', fontWeight: 600, margin: 0, color: 'var(--omni-text, #f0f6fc)' }}>
              Unlock the OmniFree Multi-AI Council
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--omni-text-muted, #8b949e)',
              fontSize: '18px',
              cursor: 'pointer',
              padding: '4px',
            }}
          >
            ✕
          </button>
        </div>

        <p style={{ fontSize: '13.5px', color: 'var(--omni-text-muted)', lineHeight: 1.6, margin: '0 0 18px 0' }}>
          Local Ollama models and free cloud single models always run at zero cost. The parallel <strong>OmniFree Council</strong> ({councilModels.join(' + ')}) and paid catalog
          models require Council Pro (or use Local Review mode offline).
        </p>

        <div style={{
          background: 'var(--omni-warning-bg)',
          border: '1px solid var(--omni-warning-border)',
          borderRadius: '8px',
          padding: '10px 12px',
          marginBottom: '14px',
          fontSize: '12px',
          color: 'var(--omni-warning)',
        }}>
          Demo Billing: local entitlement prototype; live Stripe backend verification is deferred.
        </div>

        {/* Pricing Plans */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '18px' }}>
          <div style={{
            background: 'var(--omni-card)',
            border: '1px solid var(--omni-accent-border)',
            borderRadius: '8px',
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}>
            <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--omni-accent)', textTransform: 'uppercase' }}>
              Demo Council Pro
            </div>
            <div style={{ fontSize: '22px', fontWeight: 700, color: 'var(--omni-text)' }}>
              $15 <span style={{ fontSize: '12px', fontWeight: 400, color: 'var(--omni-text-muted)' }}>/ month</span>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--omni-text-muted)' }}>
              Demo subscription for 3-model MoA deliberation and synthesis.
            </div>
            <button
              disabled={busy}
              onClick={() => handleCheckout('monthly')}
              style={{
                marginTop: 'auto',
                background: 'var(--omni-accent-strong)',
                border: 'none',
                color: '#fff',
                padding: '8px 12px',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: 600,
                cursor: busy ? 'wait' : 'pointer',
              }}
            >
              Demo Checkout ($15/mo)
            </button>
          </div>

          <div style={{
            background: 'var(--omni-card, #161b22)',
            border: '1px solid var(--omni-border, #30363d)',
            borderRadius: '8px',
            padding: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}>
            <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--omni-text-secondary, #c9d1d9)', textTransform: 'uppercase' }}>
              Demo Credit Pack
            </div>
            <div style={{ fontSize: '22px', fontWeight: 700, color: 'var(--omni-text, #f0f6fc)' }}>
              $5 <span style={{ fontSize: '12px', fontWeight: 400, color: 'var(--omni-text-muted, #8b949e)' }}>/ 50 runs</span>
            </div>
            <div style={{ fontSize: '11.5px', color: 'var(--omni-text-muted, #8b949e)' }}>
              Demo credit pack settled only when a Council request succeeds.
            </div>
            <button
              disabled={busy}
              onClick={() => handleCheckout('credits')}
              style={{
                marginTop: 'auto',
                background: 'var(--omni-control, #21262d)',
                border: '1px solid var(--omni-border, #30363d)',
                color: 'var(--omni-text, #f0f6fc)',
                padding: '8px 12px',
                borderRadius: '6px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: busy ? 'wait' : 'pointer',
              }}
            >
              Demo 50 Credits
            </button>
          </div>
        </div>

        {/* License Key Activation */}
        <div style={{
          background: 'var(--omni-card, #161b22)',
          border: '1px solid var(--omni-border, #30363d)',
          borderRadius: '8px',
          padding: '12px 14px',
          marginBottom: '16px',
        }}>
          <div style={{ fontSize: '11.5px', fontWeight: 600, color: 'var(--omni-text-secondary, #c9d1d9)', marginBottom: '8px' }}>
            Activate Demo License Key
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <input
              type="text"
              placeholder="Enter key (e.g. OMNIFREE-PRO-...)"
              value={licenseKey}
              onChange={(e) => setLicenseKey(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleVerifyLicense(); }}
              style={{
                flex: 1,
                background: 'var(--omni-surface, #0d1117)',
                border: '1px solid var(--omni-border, #30363d)',
                borderRadius: '6px',
                padding: '7px 10px',
                color: 'var(--omni-text, #f0f6fc)',
                fontSize: '12px',
                fontFamily: 'monospace',
              }}
            />
            <button
              disabled={busy || !licenseKey.trim()}
              onClick={handleVerifyLicense}
              style={{
                background: 'var(--omni-accent-border, #388bfd)',
                border: 'none',
                color: '#fff',
                padding: '7px 14px',
                borderRadius: '6px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: busy || !licenseKey.trim() ? 'not-allowed' : 'pointer',
              }}
            >
              Activate
            </button>
          </div>
        </div>

        {notice && (
          <div style={{
            fontSize: '12px',
            marginBottom: '14px',
            padding: '8px 12px',
            borderRadius: '6px',
            background: notice.ok ? 'rgba(35, 134, 54, 0.15)' : 'rgba(210, 153, 34, 0.12)',
            border: notice.ok ? '1px solid rgba(63, 185, 80, 0.35)' : '1px solid rgba(210, 153, 34, 0.35)',
            color: notice.ok ? '#3fb950' : '#d29922',
          }}>
            {notice.text}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
          <button
            onClick={() => {
              onSelectFreeModel?.();
              onClose();
            }}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--omni-accent, #58a6ff)',
              fontSize: '12.5px',
              cursor: 'pointer',
              textDecoration: 'underline',
              padding: 0,
            }}
          >
            Continue with a free single model
          </button>
          <button
            onClick={onClose}
            style={{
              background: 'var(--omni-control, #21262d)',
              border: '1px solid var(--omni-border, #30363d)',
              color: 'var(--omni-text-secondary, #c9d1d9)',
              padding: '6px 14px',
              borderRadius: '6px',
              fontSize: '12px',
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
};
