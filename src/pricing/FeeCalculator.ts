import { PricingMode, VehicleType } from "../types/enums.ts";
import type { PricingBreakdown } from "../models/ParkingTicket.ts";
import {
  DEFAULT_PRICING_POLICY,
  type PricingPolicyConfig,
  type VehiclePricingRule,
} from "./PricingPolicy.ts";

export interface FeeCalculationOptions {
  readonly mode?: PricingMode;
  readonly forcePeakMultiplier?: number;
}

function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100;
}

export class FeeCalculator {
  private readonly policy: PricingPolicyConfig;

  constructor(policy: PricingPolicyConfig = DEFAULT_PRICING_POLICY) {
    this.policy = policy;
  }

  public calculate(
    vehicleType: VehicleType,
    entryTime: Date,
    exitTime: Date,
    options: FeeCalculationOptions = {}
  ): PricingBreakdown {
    const mode = options.mode ?? PricingMode.STANDARD;
    const rule = this.policy.rules[vehicleType];
    const diffMs = Math.max(0, exitTime.getTime() - entryTime.getTime());
    const durationMinutes = Math.ceil(diffMs / 60_000);

    if (mode === PricingMode.LOST_TICKET) {
      return {
        mode,
        vehicleType,
        durationMinutes,
        billedHours: 0,
        baseAmount: roundMoney(rule.lostTicketFee),
        peakMultiplier: 1,
        peakSurcharge: 0,
        totalAmount: roundMoney(rule.lostTicketFee),
        currency: this.policy.currency,
      };
    }

    if (mode === PricingMode.FLAT) {
      return {
        mode,
        vehicleType,
        durationMinutes,
        billedHours: Math.ceil(durationMinutes / 60),
        baseAmount: roundMoney(rule.flatDailyRate),
        peakMultiplier: 1,
        peakSurcharge: 0,
        totalAmount: roundMoney(rule.flatDailyRate),
        currency: this.policy.currency,
      };
    }

    // Standard tiered hourly pricing with configurable grace period.
    if (durationMinutes <= rule.graceMinutes) {
      return {
        mode,
        vehicleType,
        durationMinutes,
        billedHours: 0,
        baseAmount: 0,
        peakMultiplier: 1,
        peakSurcharge: 0,
        totalAmount: 0,
        currency: this.policy.currency,
      };
    }

    const billedHours = Math.max(1, Math.ceil(durationMinutes / 60));
    const baseAmount = roundMoney(this.computeTieredAmount(rule, billedHours));
    const peakMultiplier =
      options.forcePeakMultiplier ?? this.resolvePeakMultiplier(entryTime, exitTime);
    const totalAmount = roundMoney(baseAmount * peakMultiplier);
    const peakSurcharge = roundMoney(totalAmount - baseAmount);

    return {
      mode,
      vehicleType,
      durationMinutes,
      billedHours,
      baseAmount,
      peakMultiplier,
      peakSurcharge,
      totalAmount,
      currency: this.policy.currency,
    };
  }

  private computeTieredAmount(rule: VehiclePricingRule, billedHours: number): number {
    let total = rule.baseFee;
    let previousUpperBound = 0;

    for (const tier of rule.tiers) {
      if (billedHours <= previousUpperBound) {
        break;
      }
      const hoursInTier = Math.min(billedHours, tier.upToHour) - previousUpperBound;
      if (hoursInTier > 0) {
        total += hoursInTier * tier.ratePerHour;
      }
      previousUpperBound = tier.upToHour;
    }

    return total;
  }

  private resolvePeakMultiplier(entryTime: Date, exitTime: Date): number {
    const entryHour = this.policy.useUtc
      ? entryTime.getUTCHours()
      : entryTime.getHours();
    const exitHour = this.policy.useUtc
      ? exitTime.getUTCHours()
      : exitTime.getHours();

    let multiplier = 1;
    for (const window of this.policy.peakWindows) {
      const entryInWindow = entryHour >= window.startHour && entryHour < window.endHour;
      const exitInWindow = exitHour >= window.startHour && exitHour < window.endHour;
      if (entryInWindow || exitInWindow) {
        multiplier = Math.max(multiplier, window.multiplier);
      }
    }
    return multiplier;
  }
}
