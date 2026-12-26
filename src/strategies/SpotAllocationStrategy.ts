import { Floor } from "../models/Floor.ts";
import { ParkingSpot } from "../models/ParkingSpot.ts";
import { Vehicle } from "../models/Vehicle.ts";

/**
 * Extensible Strategy interface for selecting an available parking spot.
 * Implementations must return an available spot that can fit the vehicle,
 * or `null` if no compatible spot exists.
 */
export interface SpotAllocationStrategy {
  readonly name: string;
  selectSpot(floors: readonly Floor[], vehicle: Vehicle): ParkingSpot | null;
}

export function collectCompatibleAvailableSpots(
  floors: readonly Floor[],
  vehicle: Vehicle
): ParkingSpot[] {
  const candidates: ParkingSpot[] = [];
  for (const floor of floors) {
    for (const spot of floor.getAllSpots()) {
      if (spot.isAvailable() && spot.canFit(vehicle)) {
        candidates.push(spot);
      }
    }
  }
  return candidates;
}
