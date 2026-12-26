import { Floor } from "../models/Floor.ts";
import { ParkingSpot } from "../models/ParkingSpot.ts";
import { Vehicle } from "../models/Vehicle.ts";
import {
  collectCompatibleAvailableSpots,
  type SpotAllocationStrategy,
} from "./SpotAllocationStrategy.ts";

/**
 * Selects the compatible available spot with the smallest distance from the
 * entry gate. Tie-breaks by lower floor number, then lexicographic spot ID.
 */
export class NearestSpotStrategy implements SpotAllocationStrategy {
  public readonly name = "NearestSpotStrategy";

  public selectSpot(floors: readonly Floor[], vehicle: Vehicle): ParkingSpot | null {
    const candidates = collectCompatibleAvailableSpots(floors, vehicle);
    if (candidates.length === 0) {
      return null;
    }

    candidates.sort((a, b) => {
      if (a.distanceFromEntry !== b.distanceFromEntry) {
        return a.distanceFromEntry - b.distanceFromEntry;
      }
      if (a.floorNumber !== b.floorNumber) {
        return a.floorNumber - b.floorNumber;
      }
      return a.id.localeCompare(b.id);
    });

    return candidates[0] ?? null;
  }
}
