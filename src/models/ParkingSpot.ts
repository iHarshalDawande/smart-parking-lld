import { SpotStatus, SpotType, VehicleType } from "../types/enums.ts";
import { SpotUnavailableError } from "../errors/ParkingError.ts";
import { Vehicle } from "./Vehicle.ts";

export const DEFAULT_COMPATIBILITY: Readonly<Record<VehicleType, readonly SpotType[]>> = {
  [VehicleType.MOTORCYCLE]: [
    SpotType.MOTORCYCLE,
    SpotType.COMPACT,
    SpotType.LARGE,
  ],
  [VehicleType.CAR]: [
    SpotType.COMPACT,
    SpotType.LARGE,
  ],
  [VehicleType.EV]: [
    SpotType.EV_CHARGING,
    SpotType.COMPACT,
    SpotType.LARGE,
  ],
  [VehicleType.TRUCK]: [
    SpotType.LARGE,
  ],
};

export interface ParkingSpotSnapshot {
  readonly id: string;
  readonly floorNumber: number;
  readonly type: SpotType;
  readonly distanceFromEntry: number;
  readonly status: SpotStatus;
  readonly vehiclePlate: string | null;
}

export class ParkingSpot {
  public readonly id: string;
  public readonly floorNumber: number;
  public readonly type: SpotType;
  public readonly distanceFromEntry: number;

  private _status: SpotStatus;
  private _currentVehicle: Vehicle | null = null;
  private _reservedByPlate: string | null = null;
  private _reservationToken: string | null = null;

  constructor(
    id: string,
    floorNumber: number,
    type: SpotType,
    distanceFromEntry: number,
    initialStatus: SpotStatus = SpotStatus.AVAILABLE
  ) {
    this.id = id;
    this.floorNumber = floorNumber;
    this.type = type;
    this.distanceFromEntry = distanceFromEntry;
    this._status = initialStatus;
  }

  public get status(): SpotStatus {
    return this._status;
  }

  public get currentVehicle(): Vehicle | null {
    return this._currentVehicle;
  }

  public get reservedByPlate(): string | null {
    return this._reservedByPlate;
  }

  public isAvailable(): boolean {
    return this._status === SpotStatus.AVAILABLE;
  }

  public canFit(vehicle: Vehicle): boolean {
    if (vehicle.requiresCharging && this.type !== SpotType.EV_CHARGING) {
      return false;
    }
    const allowedSpotTypes = DEFAULT_COMPATIBILITY[vehicle.type];
    return allowedSpotTypes.includes(this.type);
  }

  /**
   * Atomically transitions AVAILABLE -> RESERVED.
   * Caller must hold the spot's fine-grained mutex or allocation lock.
   */
  public reserve(vehicle: Vehicle, reservationToken: string): void {
    if (this._status !== SpotStatus.AVAILABLE) {
      throw new SpotUnavailableError(
        this.id,
        `Cannot reserve spot ${this.id}; current status is ${this._status}.`
      );
    }
    if (!this.canFit(vehicle)) {
      throw new SpotUnavailableError(
        this.id,
        `Vehicle ${vehicle.licensePlate} (${vehicle.type}) cannot fit in ${this.type} spot ${this.id}.`
      );
    }
    this._status = SpotStatus.RESERVED;
    this._reservedByPlate = vehicle.licensePlate;
    this._reservationToken = reservationToken;
  }

  /**
   * Transitions RESERVED -> OCCUPIED when the reservation token matches.
   */
  public occupy(vehicle: Vehicle, reservationToken: string): void {
    if (this._status !== SpotStatus.RESERVED) {
      throw new SpotUnavailableError(
        this.id,
        `Cannot occupy spot ${this.id}; expected RESERVED, got ${this._status}.`
      );
    }
    if (this._reservationToken !== reservationToken) {
      throw new SpotUnavailableError(
        this.id,
        `Reservation token mismatch for spot ${this.id}.`
      );
    }
    this._status = SpotStatus.OCCUPIED;
    this._currentVehicle = vehicle;
    this._reservedByPlate = null;
    this._reservationToken = null;
  }

  /**
   * Releases a RESERVED or OCCUPIED spot back to AVAILABLE.
   */
  public release(): Vehicle | null {
    if (this._status === SpotStatus.OUT_OF_SERVICE) {
      throw new SpotUnavailableError(
        this.id,
        `Cannot release OUT_OF_SERVICE spot ${this.id}.`
      );
    }
    const previous = this._currentVehicle;
    this._currentVehicle = null;
    this._reservedByPlate = null;
    this._reservationToken = null;
    this._status = SpotStatus.AVAILABLE;
    return previous;
  }

  public setOutOfService(outOfService: boolean): void {
    if (outOfService) {
      if (this._status === SpotStatus.OCCUPIED || this._status === SpotStatus.RESERVED) {
        throw new SpotUnavailableError(
          this.id,
          `Cannot mark active spot ${this.id} (${this._status}) as OUT_OF_SERVICE.`
        );
      }
      this._status = SpotStatus.OUT_OF_SERVICE;
    } else if (this._status === SpotStatus.OUT_OF_SERVICE) {
      this._status = SpotStatus.AVAILABLE;
    }
  }

  public snapshot(): ParkingSpotSnapshot {
    return {
      id: this.id,
      floorNumber: this.floorNumber,
      type: this.type,
      distanceFromEntry: this.distanceFromEntry,
      status: this._status,
      vehiclePlate: this._currentVehicle?.licensePlate ?? this._reservedByPlate,
    };
  }
}
