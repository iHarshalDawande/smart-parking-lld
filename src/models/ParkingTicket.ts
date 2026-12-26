import { randomUUID } from "node:crypto";
import { PricingMode, SpotType, TicketStatus, VehicleType } from "../types/enums.ts";

export interface PricingBreakdown {
  readonly mode: PricingMode;
  readonly vehicleType: VehicleType;
  readonly durationMinutes: number;
  readonly billedHours: number;
  readonly baseAmount: number;
  readonly peakMultiplier: number;
  readonly peakSurcharge: number;
  readonly totalAmount: number;
  readonly currency: string;
}

export interface ParkingTicketInit {
  readonly id?: string;
  readonly licensePlate: string;
  readonly vehicleType: VehicleType;
  readonly floorNumber: number;
  readonly spotId: string;
  readonly spotType: SpotType;
  readonly entryTime: Date;
}

export class ParkingTicket {
  public readonly id: string;
  public readonly licensePlate: string;
  public readonly vehicleType: VehicleType;
  public readonly floorNumber: number;
  public readonly spotId: string;
  public readonly spotType: SpotType;
  public readonly entryTime: Date;

  private _status: TicketStatus = TicketStatus.ACTIVE;
  private _exitTime: Date | null = null;
  private _pricingBreakdown: PricingBreakdown | null = null;
  private _paymentTransactionId: string | null = null;

  constructor(init: ParkingTicketInit) {
    this.id = init.id ?? `TKT-${randomUUID().slice(0, 8).toUpperCase()}`;
    this.licensePlate = init.licensePlate;
    this.vehicleType = init.vehicleType;
    this.floorNumber = init.floorNumber;
    this.spotId = init.spotId;
    this.spotType = init.spotType;
    this.entryTime = new Date(init.entryTime.getTime());
  }

  public get status(): TicketStatus {
    return this._status;
  }

  public get exitTime(): Date | null {
    return this._exitTime ? new Date(this._exitTime.getTime()) : null;
  }

  public get pricingBreakdown(): PricingBreakdown | null {
    return this._pricingBreakdown;
  }

  public get paymentTransactionId(): string | null {
    return this._paymentTransactionId;
  }

  public get totalAmount(): number | null {
    return this._pricingBreakdown?.totalAmount ?? null;
  }

  public markPaymentPending(exitTime: Date, breakdown: PricingBreakdown): void {
    this._exitTime = new Date(exitTime.getTime());
    this._pricingBreakdown = breakdown;
    this._status = TicketStatus.PAYMENT_PENDING;
  }

  public revertToActive(): void {
    if (this._status === TicketStatus.PAYMENT_PENDING) {
      this._status = TicketStatus.ACTIVE;
      this._exitTime = null;
      this._pricingBreakdown = null;
    }
  }

  public markPaid(transactionId: string): void {
    this._paymentTransactionId = transactionId;
    this._status = TicketStatus.PAID;
  }

  public markLost(): void {
    this._status = TicketStatus.LOST;
  }

  public close(): void {
    this._status = TicketStatus.CLOSED;
  }
}
