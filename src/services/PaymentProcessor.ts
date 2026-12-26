import { PaymentMethod, PaymentStatus } from "../types/enums.ts";
import { PaymentTransaction } from "../models/PaymentTransaction.ts";

export interface PaymentRequest {
  readonly ticketId: string;
  readonly amount: number;
  readonly currency: string;
  readonly method: PaymentMethod;
  readonly idempotencyKey: string;
}

export interface PaymentProcessor {
  process(request: PaymentRequest): Promise<PaymentTransaction>;
}

export interface InMemoryPaymentProcessorOptions {
  readonly simulatedDelayMs?: number;
  readonly shouldFail?: (request: PaymentRequest) => string | null;
}

/**
 * Deterministic in-memory payment processor with idempotency support and
 * configurable failure/latency hooks for testing rollback & concurrency.
 */
export class InMemoryPaymentProcessor implements PaymentProcessor {
  private readonly simulatedDelayMs: number;
  private readonly shouldFail: ((request: PaymentRequest) => string | null) | undefined;
  private readonly byIdempotencyKey = new Map<string, PaymentTransaction>();

  constructor(options: InMemoryPaymentProcessorOptions = {}) {
    this.simulatedDelayMs = options.simulatedDelayMs ?? 0;
    this.shouldFail = options.shouldFail;
  }

  public async process(request: PaymentRequest): Promise<PaymentTransaction> {
    const existing = this.byIdempotencyKey.get(request.idempotencyKey);
    if (existing) {
      return existing;
    }

    const tx = new PaymentTransaction({
      ticketId: request.ticketId,
      amount: request.amount,
      currency: request.currency,
      method: request.method,
      idempotencyKey: request.idempotencyKey,
    });

    if (this.simulatedDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.simulatedDelayMs));
    }

    const failureReason = this.shouldFail ? this.shouldFail(request) : null;
    if (failureReason) {
      tx.markFailed(failureReason);
    } else {
      tx.markCompleted();
    }

    if (tx.status === PaymentStatus.COMPLETED) {
      this.byIdempotencyKey.set(request.idempotencyKey, tx);
    }

    return tx;
  }

  public getCompletedTransactionCount(): number {
    return this.byIdempotencyKey.size;
  }
}
