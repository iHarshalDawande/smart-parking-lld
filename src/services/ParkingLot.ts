import { randomUUID } from "node:crypto";
import { AsyncMutex, KeyedLockManager } from "../concurrency/AsyncMutex.ts";
import {
  DuplicateVehicleError,
  InvalidTicketError,
  LotFullError,
  PaymentFailedError,
  SpotUnavailableError,
} from "../errors/ParkingError.ts";
import { Floor, type FloorAvailabilitySummary } from "../models/Floor.ts";
import { ParkingSpot } from "../models/ParkingSpot.ts";
import { ParkingTicket, type PricingBreakdown } from "../models/ParkingTicket.ts";
import { PaymentTransaction } from "../models/PaymentTransaction.ts";
import { Vehicle } from "../models/Vehicle.ts";
import { FeeCalculator, type FeeCalculationOptions } from "../pricing/FeeCalculator.ts";
import { NearestSpotStrategy } from "../strategies/NearestSpotStrategy.ts";
import type { SpotAllocationStrategy } from "../strategies/SpotAllocationStrategy.ts";
import {
  PaymentMethod,
  PaymentStatus,
  PricingMode,
  TicketStatus,
} from "../types/enums.ts";
import {
  InMemoryPaymentProcessor,
  type PaymentProcessor,
} from "./PaymentProcessor.ts";

export interface ParkingLotOptions {
  readonly name: string;
  readonly floors: readonly Floor[];
  readonly allocationStrategy?: SpotAllocationStrategy;
  readonly feeCalculator?: FeeCalculator;
  readonly paymentProcessor?: PaymentProcessor;
  /** Optional clock injection for deterministic testing. */
  readonly now?: () => Date;
  /** Optional delay between reserving a spot and confirming occupancy. */
  readonly simulatedGateDelayMs?: number;
}

export interface ExitOptions extends FeeCalculationOptions {
  readonly exitTime?: Date;
  readonly paymentMethod?: PaymentMethod;
  readonly idempotencyKey?: string;
}

export interface ExitReceipt {
  readonly ticket: ParkingTicket;
  readonly transaction: PaymentTransaction;
  readonly breakdown: PricingBreakdown;
  readonly releasedSpotId: string;
}

export interface ParkingLotStatus {
  readonly name: string;
  readonly strategy: string;
  readonly totalSpots: number;
  readonly availableSpots: number;
  readonly reservedSpots: number;
  readonly occupiedSpots: number;
  readonly outOfServiceSpots: number;
  readonly activeTickets: number;
  readonly floors: FloorAvailabilitySummary[];
}

export class ParkingLot {
  public readonly name: string;
  private readonly floors: Floor[];
  private readonly spotsById = new Map<string, ParkingSpot>();
  private readonly ticketsById = new Map<string, ParkingTicket>();
  private readonly activeTicketByPlate = new Map<string, string>();
  private readonly transactionsById = new Map<string, PaymentTransaction>();

  private allocationStrategy: SpotAllocationStrategy;
  private readonly feeCalculator: FeeCalculator;
  private readonly paymentProcessor: PaymentProcessor;
  private readonly now: () => Date;
  private readonly simulatedGateDelayMs: number;

  // Fine-grained concurrency controls:
  // - allocationMutex protects spot selection + duplicate-plate guard + AVAILABLE -> RESERVED.
  // - spotLocks serialize per-spot state transitions (occupy / release / maintenance).
  // - ticketLocks serialize exit/payment on the same ticket so payment I/O never blocks other gates.
  private readonly allocationMutex = new AsyncMutex();
  private readonly spotLocks = new KeyedLockManager();
  private readonly ticketLocks = new KeyedLockManager();

  constructor(options: ParkingLotOptions) {
    this.name = options.name;
    this.floors = [...options.floors].sort((a, b) => a.floorNumber - b.floorNumber);
    this.allocationStrategy = options.allocationStrategy ?? new NearestSpotStrategy();
    this.feeCalculator = options.feeCalculator ?? new FeeCalculator();
    this.paymentProcessor = options.paymentProcessor ?? new InMemoryPaymentProcessor();
    this.now = options.now ?? (() => new Date());
    this.simulatedGateDelayMs = options.simulatedGateDelayMs ?? 0;

    for (const floor of this.floors) {
      for (const spot of floor.getAllSpots()) {
        if (this.spotsById.has(spot.id)) {
          throw new Error(`Duplicate spot id ${spot.id} detected across parking lot.`);
        }
        this.spotsById.set(spot.id, spot);
      }
    }
  }

  public async setAllocationStrategy(strategy: SpotAllocationStrategy): Promise<void> {
    await this.allocationMutex.runExclusive(() => {
      this.allocationStrategy = strategy;
    });
  }

  public getAllocationStrategyName(): string {
    return this.allocationStrategy.name;
  }

  /**
   * Concurrency-safe vehicle entry:
   * 1. Inside `allocationMutex`: reject duplicate active plates, run strategy, atomically reserve spot.
   * 2. Outside `allocationMutex`: simulate optional gate travel delay without blocking other entries.
   * 3. Inside per-spot mutex: confirm `RESERVED -> OCCUPIED` using the reservation token and issue ticket.
   */
  public async parkVehicle(vehicle: Vehicle, entryTime?: Date): Promise<ParkingTicket> {
    const reservationToken = randomUUID();

    // Phase 1: atomic reservation (short critical section).
    const reservedSpot = await this.allocationMutex.runExclusive(() => {
      if (this.activeTicketByPlate.has(vehicle.licensePlate)) {
        throw new DuplicateVehicleError(vehicle.licensePlate);
      }

      const selected = this.allocationStrategy.selectSpot(this.floors, vehicle);
      if (!selected) {
        throw new LotFullError(vehicle.type);
      }

      selected.reserve(vehicle, reservationToken);
      // Reserve the plate slot immediately so concurrent duplicate entries fail fast.
      this.activeTicketByPlate.set(vehicle.licensePlate, "RESERVING");
      return selected;
    });

    try {
      // Phase 2: simulated gate/drive delay outside global allocation lock.
      if (this.simulatedGateDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.simulatedGateDelayMs));
      }

      // Phase 3: per-spot lock to confirm occupancy and issue the ticket.
      const ticket = await this.spotLocks.runExclusive(reservedSpot.id, () => {
        reservedSpot.occupy(vehicle, reservationToken);

        const issued = new ParkingTicket({
          licensePlate: vehicle.licensePlate,
          vehicleType: vehicle.type,
          floorNumber: reservedSpot.floorNumber,
          spotId: reservedSpot.id,
          spotType: reservedSpot.type,
          entryTime: entryTime ?? this.now(),
        });

        this.ticketsById.set(issued.id, issued);
        this.activeTicketByPlate.set(vehicle.licensePlate, issued.id);
        return issued;
      });

      return ticket;
    } catch (error) {
      // Compensating rollback if occupancy confirmation failed after reservation.
      await this.spotLocks.runExclusive(reservedSpot.id, () => {
        if (reservedSpot.reservedByPlate === vehicle.licensePlate) {
          reservedSpot.release();
        }
      });
      await this.allocationMutex.runExclusive(() => {
        if (this.activeTicketByPlate.get(vehicle.licensePlate) === "RESERVING") {
          this.activeTicketByPlate.delete(vehicle.licensePlate);
        }
      });
      throw error;
    }
  }

  /**
   * Previews the fee for an active ticket without modifying ticket or spot state.
   */
  public previewFee(ticketId: string, options: ExitOptions = {}): PricingBreakdown {
    const ticket = this.getTicketOrThrow(ticketId);
    if (ticket.status !== TicketStatus.ACTIVE && ticket.status !== TicketStatus.LOST) {
      throw new InvalidTicketError(
        ticketId,
        `Cannot preview fee for ticket ${ticketId} in status ${ticket.status}.`
      );
    }
    const exitTime = options.exitTime ?? this.now();
    return this.feeCalculator.calculate(
      ticket.vehicleType,
      ticket.entryTime,
      exitTime,
      options
    );
  }

  /**
   * Concurrency-safe vehicle exit & payment:
   * - Serialized per-ticket so concurrent exit taps on the same ticket cannot double-charge.
   * - Payment I/O executes outside the global allocation lock.
   * - On payment failure, ticket reverts to ACTIVE and spot remains OCCUPIED.
   * - On payment success, spot is atomically released under its per-spot lock and ticket is CLOSED.
   */
  public async exitVehicle(ticketId: string, options: ExitOptions = {}): Promise<ExitReceipt> {
    return this.ticketLocks.runExclusive(ticketId, async () => {
      const ticket = this.getTicketOrThrow(ticketId);
      if (ticket.status === TicketStatus.CLOSED || ticket.status === TicketStatus.PAID) {
        throw new InvalidTicketError(
          ticketId,
          `Ticket ${ticketId} has already been settled and closed.`
        );
      }

      const spot = this.spotsById.get(ticket.spotId);
      if (!spot) {
        throw new SpotUnavailableError(
          ticket.spotId,
          `Spot ${ticket.spotId} referenced by ticket ${ticketId} does not exist.`
        );
      }

      const exitTime = options.exitTime ?? this.now();
      const mode =
        ticket.status === TicketStatus.LOST
          ? PricingMode.LOST_TICKET
          : (options.mode ?? PricingMode.STANDARD);

      const breakdown = this.feeCalculator.calculate(
        ticket.vehicleType,
        ticket.entryTime,
        exitTime,
        {
          mode,
          ...(options.forcePeakMultiplier !== undefined
            ? { forcePeakMultiplier: options.forcePeakMultiplier }
            : {}),
        }
      );

      ticket.markPaymentPending(exitTime, breakdown);

      const idempotencyKey = options.idempotencyKey ?? `exit:${ticket.id}:${exitTime.getTime()}`;
      const transaction = await this.paymentProcessor.process({
        ticketId: ticket.id,
        amount: breakdown.totalAmount,
        currency: breakdown.currency,
        method: options.paymentMethod ?? PaymentMethod.UPI,
        idempotencyKey,
      });

      this.transactionsById.set(transaction.id, transaction);

      if (transaction.status !== PaymentStatus.COMPLETED) {
        ticket.revertToActive();
        throw new PaymentFailedError(
          ticket.id,
          transaction.failureReason ?? "Unknown payment failure",
          transaction.id
        );
      }

      ticket.markPaid(transaction.id);

      await this.spotLocks.runExclusive(spot.id, () => {
        spot.release();
      });

      ticket.close();

      await this.allocationMutex.runExclusive(() => {
        if (this.activeTicketByPlate.get(ticket.licensePlate) === ticket.id) {
          this.activeTicketByPlate.delete(ticket.licensePlate);
        }
      });

      return {
        ticket,
        transaction,
        breakdown,
        releasedSpotId: spot.id,
      };
    });
  }

  public reportLostTicket(ticketId: string): ParkingTicket {
    const ticket = this.getTicketOrThrow(ticketId);
    if (ticket.status !== TicketStatus.ACTIVE) {
      throw new InvalidTicketError(
        ticketId,
        `Only ACTIVE tickets can be marked lost (current: ${ticket.status}).`
      );
    }
    ticket.markLost();
    return ticket;
  }

  public async setSpotMaintenance(spotId: string, outOfService: boolean): Promise<void> {
    const spot = this.spotsById.get(spotId);
    if (!spot) {
      throw new SpotUnavailableError(spotId, `Spot ${spotId} does not exist.`);
    }
    await this.spotLocks.runExclusive(spot.id, () => {
      spot.setOutOfService(outOfService);
    });
  }

  public getTicket(ticketId: string): ParkingTicket | undefined {
    return this.ticketsById.get(ticketId);
  }

  public getTransaction(transactionId: string): PaymentTransaction | undefined {
    return this.transactionsById.get(transactionId);
  }

  public getSpot(spotId: string): ParkingSpot | undefined {
    return this.spotsById.get(spotId);
  }

  public getStatus(): ParkingLotStatus {
    const floorSummaries = this.floors.map((floor) => floor.getAvailabilitySummary());

    let totalSpots = 0;
    let availableSpots = 0;
    let reservedSpots = 0;
    let occupiedSpots = 0;
    let outOfServiceSpots = 0;

    for (const summary of floorSummaries) {
      totalSpots += summary.total;
      availableSpots += summary.available;
      reservedSpots += summary.reserved;
      occupiedSpots += summary.occupied;
      outOfServiceSpots += summary.outOfService;
    }

    let activeTickets = 0;
    for (const ticket of this.ticketsById.values()) {
      if (ticket.status !== TicketStatus.CLOSED) {
        activeTickets += 1;
      }
    }

    return {
      name: this.name,
      strategy: this.allocationStrategy.name,
      totalSpots,
      availableSpots,
      reservedSpots,
      occupiedSpots,
      outOfServiceSpots,
      activeTickets,
      floors: floorSummaries,
    };
  }

  private getTicketOrThrow(ticketId: string): ParkingTicket {
    const ticket = this.ticketsById.get(ticketId);
    if (!ticket) {
      throw new InvalidTicketError(ticketId, `Ticket ${ticketId} not found.`);
    }
    return ticket;
  }
}
