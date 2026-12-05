import { randomUUID } from 'crypto';
import { getModel, isModelKey, resolveEffectiveMaxTokens, type ResponseLengthMode } from '../../shared/models';

export interface CloudSpendSnapshot {
  monthlyCapUsd: number;
  estimatedSpendUsd: number;
  inFlightReservedUsd: number;
  usageMonth: string;
  isEstimated: true;
}

export interface SpendReservationResult {
  allowed: boolean;
  reservationId?: string;
  reservedUsd: number;
  error?: string;
}

const DEFAULT_PAID_RATE_PER_1M_TOKENS_USD = 2.0;

export function currentUsageMonthKey(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Shared atomic budget guard enforced at the FastApiManager provider dispatch point.
 * Tracks both settled estimated spend and concurrent in-flight ceiling reservations.
 */
export class CloudSpendGuard {
  private capUsd: number;
  private estimatedSpendUsd: number;
  private usageMonth: string;
  private readonly reservations = new Map<string, number>();
  private readonly onPersist?: (snapshot: CloudSpendSnapshot) => void;

  constructor(options: {
    monthlyCapUsd?: number;
    estimatedSpendUsd?: number;
    usageMonth?: string;
    onPersist?: (snapshot: CloudSpendSnapshot) => void;
  } = {}) {
    this.capUsd = typeof options.monthlyCapUsd === 'number' && options.monthlyCapUsd >= 0 ? options.monthlyCapUsd : 5;
    this.usageMonth = options.usageMonth || currentUsageMonthKey();
    this.estimatedSpendUsd =
      typeof options.estimatedSpendUsd === 'number' && options.estimatedSpendUsd >= 0
        ? options.estimatedSpendUsd
        : 0;
    this.onPersist = options.onPersist;
    this.rolloverMonthIfNeeded();
  }

  private rolloverMonthIfNeeded(): void {
    const nowMonth = currentUsageMonthKey();
    if (this.usageMonth !== nowMonth) {
      this.usageMonth = nowMonth;
      this.estimatedSpendUsd = 0;
      this.reservations.clear();
    }
  }

  public configure(options: { monthlyCapUsd?: number; estimatedSpendUsd?: number; usageMonth?: string }): void {
    this.rolloverMonthIfNeeded();
    if (typeof options.monthlyCapUsd === 'number' && Number.isFinite(options.monthlyCapUsd) && options.monthlyCapUsd >= 0) {
      this.capUsd = options.monthlyCapUsd;
    }
    if (typeof options.estimatedSpendUsd === 'number' && Number.isFinite(options.estimatedSpendUsd) && options.estimatedSpendUsd >= 0) {
      this.estimatedSpendUsd = options.estimatedSpendUsd;
    }
    if (options.usageMonth) {
      this.usageMonth = options.usageMonth;
      this.rolloverMonthIfNeeded();
    }
  }

  public getSnapshot(): CloudSpendSnapshot {
    this.rolloverMonthIfNeeded();
    let inFlightReservedUsd = 0;
    for (const val of this.reservations.values()) {
      inFlightReservedUsd += val;
    }
    return {
      monthlyCapUsd: this.capUsd,
      estimatedSpendUsd: Number(this.estimatedSpendUsd.toFixed(6)),
      inFlightReservedUsd: Number(inFlightReservedUsd.toFixed(6)),
      usageMonth: this.usageMonth,
      isEstimated: true,
    };
  }

  /**
   * Reserves worst-case estimated spend before dispatching a paid cloud model.
   * Free models and Ollama local models cost $0 and always return { allowed: true, reservedUsd: 0 }.
   */
  public reserveForRequest(options: {
    modelKey: string;
    promptChars?: number;
    maxTokens?: number;
    responseLength?: ResponseLengthMode;
  }): SpendReservationResult {
    this.rolloverMonthIfNeeded();
    if (!isModelKey(options.modelKey)) {
      return { allowed: true, reservedUsd: 0 };
    }
    const model = getModel(options.modelKey);
    if (model.tier !== 'pro') {
      return { allowed: true, reservedUsd: 0 };
    }
    if (this.capUsd <= 0) {
      return { allowed: true, reservedUsd: 0 };
    }

    const estPromptTokens = Math.max(64, Math.ceil((options.promptChars || 400) / 4));
    const estMaxOut = resolveEffectiveMaxTokens(model, options.maxTokens, options.responseLength);
    const ceilingUsd = Number((((estPromptTokens + estMaxOut) / 1_000_000) * DEFAULT_PAID_RATE_PER_1M_TOKENS_USD).toFixed(6));

    let inFlight = 0;
    for (const val of this.reservations.values()) inFlight += val;

    if (this.estimatedSpendUsd + inFlight + ceilingUsd > this.capUsd) {
      return {
        allowed: false,
        reservedUsd: 0,
        error: `Estimated monthly cloud spend cap ($${this.capUsd.toFixed(2)} USD limit; $${this.estimatedSpendUsd.toFixed(2)} spent + $${inFlight.toFixed(2)} in-flight estimated) would be exceeded. Switch to Local only or Free cloud allowed.`,
      };
    }

    const reservationId = `spend-${randomUUID()}`;
    this.reservations.set(reservationId, ceilingUsd);
    return { allowed: true, reservationId, reservedUsd: ceilingUsd };
  }

  public settle(reservationId: string | undefined, usage?: { totalTokens?: number }): number {
    if (!reservationId) return 0;
    const reserved = this.reservations.get(reservationId);
    if (reserved === undefined) return 0;
    this.reservations.delete(reservationId);

    if (!usage?.totalTokens || usage.totalTokens <= 0) {
      return 0;
    }
    const actualEstimate = Number(((usage.totalTokens / 1_000_000) * DEFAULT_PAID_RATE_PER_1M_TOKENS_USD).toFixed(6));
    this.estimatedSpendUsd = Number((this.estimatedSpendUsd + actualEstimate).toFixed(6));
    this.onPersist?.(this.getSnapshot());
    return actualEstimate;
  }

  public release(reservationId: string | undefined): void {
    if (!reservationId) return;
    this.reservations.delete(reservationId);
  }
}
