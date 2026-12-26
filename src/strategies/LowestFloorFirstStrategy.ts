import { Floor } from "../models/Floor.ts";
import { ParkingSpot } from "../models/ParkingSpot.ts";
import { Vehicle } from "../models/Vehicle.ts";
import {
  collectCompatibleAvailableSpots,
  type SpotAllocationStrategy,
} from "./SpotAllocationStrategy.ts";

/**
 * Fills the lowest floor first before directing vehicles upstairs.
 * Tie-breaks by shortest distance from entry, then lexicographic spot ID.
 */
export class LowestFloorFirstStrategy implements SpotAllocationStrategy {
  public readonly name = "LowestFloorFirstStrategy";

  public selectSpot(floors: readonly Floor[], vehicle: Vehicle): ParkingSpot | null {
    const candidates = collectCompatibleAvailableSpots(floors, vehicle);
    if (candidates.length === 0) {
      return null;
    }

    candidates.sort((a, b) => {
      if (a.floorNumber !== b.floorNumber) {
        return a.floorNumber - b.floorNumber;
      }
      if (a.distanceFromEntry !== b.distanceFromEntry) {
        return a.distanceFromEntry - b.distanceFromEntry;
      }
      return a.id.localeCompare(b.id);
    });

    return candidates[0] ?? null;
  }
}
