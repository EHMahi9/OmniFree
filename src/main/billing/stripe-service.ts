import path from 'path';
import fs from 'fs';
import { app, shell } from 'electron';
import type { BillingStatus } from '../../shared/types';

export class StripeBillingService {
  private statusFilePath: string;
  private currentStatus: BillingStatus = {
    isSubscribed: false,
    tier: 'free',
    planName: 'OmniFree Demo Standard (Free Tier)',
    creditsRemaining: 0,
  };
  private readonly activeReservations = new Set<string>();

  // Optional external Stripe links. Without configured URLs, billing operates in Demo Billing mode.
  private monthlyPriceUrl: string = process.env.STRIPE_COUNCIL_MONTHLY_URL || '';
  private creditPackUrl: string = process.env.STRIPE_COUNCIL_CREDITS_URL || '';
  private customerPortalUrl: string = process.env.STRIPE_PORTAL_URL || '';

  constructor(storageRoot?: string) {
    try {
      const baseDir = storageRoot || (app?.getPath ? app.getPath('userData') : process.cwd());
      if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir, { recursive: true });
      this.statusFilePath = path.join(baseDir, 'billing_status.json');
      this.loadStatus();
    } catch {
      this.statusFilePath = path.join(process.cwd(), 'billing_status.json');
    }
  }

  private loadStatus(): void {
    try {
      if (fs.existsSync(this.statusFilePath)) {
        const raw = fs.readFileSync(this.statusFilePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.isSubscribed === 'boolean') {
          this.currentStatus = { ...this.currentStatus, ...parsed };
        }
      }
    } catch (err) {
      console.error('[StripeBillingService] Failed to read billing status:', err);
    }
  }

  private saveStatus(): void {
    try {
      const dir = path.dirname(this.statusFilePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.statusFilePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.currentStatus, null, 2), 'utf-8');
      fs.renameSync(tmp, this.statusFilePath);
    } catch (err) {
      console.error('[StripeBillingService] Failed to save billing status:', err);
    }
  }

  public getAvailableCredits(): number {
    return Math.max(0, (this.currentStatus.creditsRemaining ?? 0) - this.activeReservations.size);
  }

  public getStatus(): BillingStatus {
    return {
      ...this.currentStatus,
      creditsRemaining: this.getAvailableCredits(),
    };
  }

  public hasCouncilAccess(): boolean {
    return this.currentStatus.isSubscribed || this.getAvailableCredits() > 0;
  }

  /**
   * Reserves 1 credit atomically before a query starts so concurrent requests
   * cannot double-spend the same credit. Call settleCredit() on success or
   * releaseCredit() on failure/cancellation.
   */
  public reserveCredit(requestId: string): { ok: boolean; reserved: boolean } {
    if (this.currentStatus.isSubscribed) {
      return { ok: true, reserved: false };
    }
    if (this.activeReservations.has(requestId)) {
      return { ok: true, reserved: true };
    }
    if (this.getAvailableCredits() <= 0) {
      return { ok: false, reserved: false };
    }
    this.activeReservations.add(requestId);
    return { ok: true, reserved: true };
  }

  public settleCredit(requestId: string): boolean {
    if (!this.activeReservations.delete(requestId)) {
      return false;
    }
    const current = this.currentStatus.creditsRemaining ?? 0;
    this.currentStatus.creditsRemaining = Math.max(0, current - 1);
    this.saveStatus();
    return true;
  }

  public releaseCredit(requestId: string): boolean {
    return this.activeReservations.delete(requestId);
  }

  public deductCredit(): boolean {
    if (this.currentStatus.isSubscribed) return true;
    if (this.getAvailableCredits() > 0) {
      this.currentStatus.creditsRemaining = (this.currentStatus.creditsRemaining ?? 0) - 1;
      this.saveStatus();
      return true;
    }
    return false;
  }

  public async createCheckoutSession(
    plan: 'monthly' | 'credits' = 'monthly'
  ): Promise<{ ok: boolean; url?: string; error?: string }> {
    const targetUrl = plan === 'credits' ? this.creditPackUrl : this.monthlyPriceUrl;
    if (!targetUrl) {
      return {
        ok: false,
        error: `Demo Billing mode: Stripe backend is deferred. Set ${plan === 'credits' ? 'STRIPE_COUNCIL_CREDITS_URL' : 'STRIPE_COUNCIL_MONTHLY_URL'} to open live checkout, or activate a demo license key.`,
      };
    }

    try {
      if (shell?.openExternal) {
        await shell.openExternal(targetUrl);
      }
      return { ok: true, url: targetUrl };
    } catch (err: any) {
      return { ok: false, error: err.message || 'Failed to open Stripe checkout session' };
    }
  }

  public async openCustomerPortal(): Promise<{ ok: boolean; url?: string; error?: string }> {
    if (!this.customerPortalUrl) {
      return {
        ok: false,
        error: 'Demo Billing mode: Customer portal is deferred until Stripe backend is connected (STRIPE_PORTAL_URL).',
      };
    }

    try {
      if (shell?.openExternal) {
        await shell.openExternal(this.customerPortalUrl);
      }
      return { ok: true, url: this.customerPortalUrl };
    } catch (err: any) {
      return { ok: false, error: err.message || 'Failed to open Stripe customer portal' };
    }
  }

  public verifyLicense(licenseKey: string): { ok: boolean; status?: BillingStatus; error?: string } {
    const cleaned = (licenseKey || '').trim().toUpperCase();
    if (!cleaned) {
      return { ok: false, error: 'Enter a valid demo license key.' };
    }

    const validKeys = new Set([
      'COUNCIL-PRO-DEMO',
      'OMNIFREE-MAHI-SPONSOR',
      'COUNCIL-TEST-2026',
    ]);

    if (validKeys.has(cleaned) || cleaned.startsWith('OMNIFREE-PRO-')) {
      const nextMonth = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      this.currentStatus = {
        ...this.currentStatus,
        isSubscribed: true,
        tier: 'council_pro',
        planName: cleaned === 'OMNIFREE-MAHI-SPONSOR' ? 'Demo Billing · Sponsor Edition' : 'Demo Billing · Council Pro',
        renewsAt: nextMonth,
      };
      this.saveStatus();
      return { ok: true, status: this.getStatus() };
    }

    return {
      ok: false,
      error: 'Unrecognized demo license key. Try COUNCIL-PRO-DEMO or configure Stripe checkout URLs.',
    };
  }
}
