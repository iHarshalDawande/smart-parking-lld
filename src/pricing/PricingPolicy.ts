import { VehicleType } from "../types/enums.ts";

export interface PricingTier {
  /** Inclusive upper bound in hours (use `Infinity` for the final tier). */
  readonly upToHour: number;
  /** Hourly rate applied to each hour falling inside this tier. */
  readonly ratePerHour: number;
}

export interface VehiclePricingRule {
  readonly baseFee: number;
  readonly graceMinutes: number;
  readonly tiers: readonly PricingTier[];
  readonly flatDailyRate: number;
  readonly lostTicketFee: number;
}

export interface PeakWindow {
  /** Inclusive start hour (0-23) in local or UTC time depending on `useUtc`. */
  readonly startHour: number;
  /** Exclusive end hour (1-24). */
  readonly endHour: number;
  /** Multiplier applied when entry or exit overlaps the peak window. */
  readonly multiplier: number;
}

export interface PricingPolicyConfig {
  readonly currency: string;
  readonly useUtc: boolean;
  readonly peakWindows: readonly PeakWindow[];
  readonly rules: Record<VehicleType, VehiclePricingRule>;
}

export const DEFAULT_PRICING_POLICY: PricingPolicyConfig = {
  currency: "INR",
  useUtc: true,
  peakWindows: [
    { startHour: 9, endHour: 11, multiplier: 1.25 },
    { startHour: 17, endHour: 21, multiplier: 1.5 },
  ],
  rules: {
    [VehicleType.MOTORCYCLE]: {
      baseFee: 10,
      graceMinutes: 15,
      tiers: [
        { upToHour: 2, ratePerHour: 20 },
        { upToHour: 6, ratePerHour: 15 },
        { upToHour: Infinity, ratePerHour: 10 },
      ],
      flatDailyRate: 120,
      lostTicketFee: 250,
    },
    [VehicleType.CAR]: {
      baseFee: 20,
      graceMinutes: 15,
      tiers: [
        { upToHour: 2, ratePerHour: 50 },
        { upToHour: 6, ratePerHour: 40 },
        { upToHour: Infinity, ratePerHour: 30 },
      ],
      flatDailyRate: 300,
      lostTicketFee: 500,
    },
    [VehicleType.EV]: {
      baseFee: 25,
      graceMinutes: 15,
      tiers: [
        { upToHour: 2, ratePerHour: 60 },
        { upToHour: 6, ratePerHour: 45 },
        { upToHour: Infinity, ratePerHour: 35 },
      ],
      flatDailyRate: 360,
      lostTicketFee: 600,
    },
    [VehicleType.TRUCK]: {
      baseFee: 50,
      graceMinutes: 10,
      tiers: [
        { upToHour: 2, ratePerHour: 100 },
        { upToHour: 6, ratePerHour: 80 },
        { upToHour: Infinity, ratePerHour: 60 },
      ],
      flatDailyRate: 650,
      lostTicketFee: 1200,
    },
  },
};
