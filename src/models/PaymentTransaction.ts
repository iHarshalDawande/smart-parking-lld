import { randomUUID } from "node:crypto";
import { PaymentMethod, PaymentStatus } from "../types/enums.ts";

export interface PaymentTransactionInit {
  readonly id?: string;
  readonly ticketId: string;
  readonly amount: number;
  readonly currency: string;
  readonly method: PaymentMethod;
  readonly idempotencyKey: string;
  readonly createdAt?: Date;
}

export class PaymentTransaction {
  public readonly id: string;
  public readonly ticketId: string;
  public readonly amount: number;
  public readonly currency: string;
  public readonly method: PaymentMethod;
  public readonly idempotencyKey: string;
  public readonly createdAt: Date;

  private _status: PaymentStatus = PaymentStatus.PENDING;
  private _completedAt: Date | null = null;
  private _failureReason: string | null = null;

  constructor(init: PaymentTransactionInit) {
    this.id = init.id ?? `PAY-${randomUUID().slice(0, 8).toUpperCase()}`;
    this.ticketId = init.ticketId;
    this.amount = init.amount;
    this.currency = init.currency;
    this.method = init.method;
    this.idempotencyKey = init.idempotencyKey;
    this.createdAt = init.createdAt ? new Date(init.createdAt.getTime()) : new Date();
  }

  public get status(): PaymentStatus {
    return this._status;
  }

  public get completedAt(): Date | null {
    return this._completedAt ? new Date(this._completedAt.getTime()) : null;
  }

  public get failureReason(): string | null {
    return this._failureReason;
  }

  public markCompleted(completedAt: Date = new Date()): void {
    this._status = PaymentStatus.COMPLETED;
    this._completedAt = new Date(completedAt.getTime());
    this._failureReason = null;
  }

  public markFailed(reason: string, completedAt: Date = new Date()): void {
    this._status = PaymentStatus.FAILED;
    this._completedAt = new Date(completedAt.getTime());
    this._failureReason = reason;
  }

  public markRefunded(completedAt: Date = new Date()): void {
    if (this._status !== PaymentStatus.COMPLETED) {
      throw new Error(`Cannot refund transaction ${this.id} in status ${this._status}.`);
    }
    this._status = PaymentStatus.REFUNDED;
    this._completedAt = new Date(completedAt.getTime());
  }
}
