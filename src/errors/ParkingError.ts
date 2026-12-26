import type { VehicleType } from "../types/enums.ts";

export class ParkingError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class LotFullError extends ParkingError {
  public readonly vehicleType: VehicleType;

  constructor(vehicleType: VehicleType, message?: string) {
    super(
      "LOT_FULL",
      message ?? `No available parking spots for vehicle type ${vehicleType}.`
    );
    this.vehicleType = vehicleType;
  }
}

export class InvalidTicketError extends ParkingError {
  public readonly ticketId: string;

  constructor(ticketId: string, reason?: string) {
    super(
      "INVALID_TICKET",
      reason ?? `Ticket ${ticketId} is invalid or cannot be processed.`
    );
    this.ticketId = ticketId;
  }
}

export class DuplicateVehicleError extends ParkingError {
  public readonly licensePlate: string;

  constructor(licensePlate: string) {
    super(
      "DUPLICATE_VEHICLE",
      `Vehicle ${licensePlate} already has an active parking session.`
    );
    this.licensePlate = licensePlate;
  }
}

export class SpotUnavailableError extends ParkingError {
  public readonly spotId: string;

  constructor(spotId: string, reason?: string) {
    super(
      "SPOT_UNAVAILABLE",
      reason ?? `Parking spot ${spotId} is not available for this transition.`
    );
    this.spotId = spotId;
  }
}

export class PaymentFailedError extends ParkingError {
  public readonly ticketId: string;
  public readonly transactionId: string | undefined;

  constructor(ticketId: string, reason: string, transactionId?: string) {
    super(
      "PAYMENT_FAILED",
      `Payment failed for ticket ${ticketId}: ${reason}`
    );
    this.ticketId = ticketId;
    this.transactionId = transactionId;
  }
}
