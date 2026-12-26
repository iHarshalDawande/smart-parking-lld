import type { VehicleType } from "../types/enums.ts";

export class Vehicle {
  public readonly licensePlate: string;
  public readonly type: VehicleType;
  public readonly requiresCharging: boolean;

  constructor(licensePlate: string, type: VehicleType, requiresCharging = false) {
    const normalized = licensePlate.trim().toUpperCase();
    if (!normalized) {
      throw new Error("Vehicle license plate must be non-empty.");
    }
    this.licensePlate = normalized;
    this.type = type;
    this.requiresCharging = requiresCharging;
  }
}
