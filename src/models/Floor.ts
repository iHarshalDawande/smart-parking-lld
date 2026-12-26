import { SpotStatus, SpotType } from "../types/enums.ts";
import { ParkingSpot, type ParkingSpotSnapshot } from "./ParkingSpot.ts";
import { Vehicle } from "./Vehicle.ts";

export interface FloorAvailabilitySummary {
  readonly floorNumber: number;
  readonly total: number;
  readonly available: number;
  readonly reserved: number;
  readonly occupied: number;
  readonly outOfService: number;
  readonly availableByType: Record<SpotType, number>;
}

export class Floor {
  public readonly floorNumber: number;
  private readonly spots: ParkingSpot[] = [];
  private readonly spotsById = new Map<string, ParkingSpot>();

  constructor(floorNumber: number, spots: readonly ParkingSpot[] = []) {
    this.floorNumber = floorNumber;
    for (const spot of spots) {
      this.addSpot(spot);
    }
  }

  public addSpot(spot: ParkingSpot): void {
    if (spot.floorNumber !== this.floorNumber) {
      throw new Error(
        `Spot ${spot.id} belongs to floor ${spot.floorNumber}, not floor ${this.floorNumber}.`
      );
    }
    if (this.spotsById.has(spot.id)) {
      throw new Error(`Duplicate spot id ${spot.id} on floor ${this.floorNumber}.`);
    }
    this.spots.push(spot);
    this.spotsById.set(spot.id, spot);
  }

  public getSpotById(spotId: string): ParkingSpot | undefined {
    return this.spotsById.get(spotId);
  }

  public getAllSpots(): readonly ParkingSpot[] {
    return this.spots;
  }

  public getAvailableSpotsForVehicle(vehicle: Vehicle): ParkingSpot[] {
    return this.spots.filter((spot) => spot.isAvailable() && spot.canFit(vehicle));
  }

  public getAvailabilitySummary(): FloorAvailabilitySummary {
    const availableByType: Record<SpotType, number> = {
      [SpotType.MOTORCYCLE]: 0,
      [SpotType.COMPACT]: 0,
      [SpotType.LARGE]: 0,
      [SpotType.EV_CHARGING]: 0,
    };

    let available = 0;
    let reserved = 0;
    let occupied = 0;
    let outOfService = 0;

    for (const spot of this.spots) {
      switch (spot.status) {
        case SpotStatus.AVAILABLE:
          available += 1;
          availableByType[spot.type] += 1;
          break;
        case SpotStatus.RESERVED:
          reserved += 1;
          break;
        case SpotStatus.OCCUPIED:
          occupied += 1;
          break;
        case SpotStatus.OUT_OF_SERVICE:
          outOfService += 1;
          break;
      }
    }

    return {
      floorNumber: this.floorNumber,
      total: this.spots.length,
      available,
      reserved,
      occupied,
      outOfService,
      availableByType,
    };
  }

  public getSnapshots(): ParkingSpotSnapshot[] {
    return this.spots.map((spot) => spot.snapshot());
  }
}
