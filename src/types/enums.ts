/**
 * Typed domain enums implemented as `as const` objects so they remain
 * 100% compatible with both `tsc` (erasableSyntaxOnly) and Node.js native
 * TypeScript execution.
 */

export const VehicleType = {
  MOTORCYCLE: "MOTORCYCLE",
  CAR: "CAR",
  EV: "EV",
  TRUCK: "TRUCK",
} as const;
export type VehicleType = (typeof VehicleType)[keyof typeof VehicleType];

export const SpotType = {
  MOTORCYCLE: "MOTORCYCLE",
  COMPACT: "COMPACT",
  LARGE: "LARGE",
  EV_CHARGING: "EV_CHARGING",
} as const;
export type SpotType = (typeof SpotType)[keyof typeof SpotType];

export const SpotStatus = {
  AVAILABLE: "AVAILABLE",
  RESERVED: "RESERVED",
  OCCUPIED: "OCCUPIED",
  OUT_OF_SERVICE: "OUT_OF_SERVICE",
} as const;
export type SpotStatus = (typeof SpotStatus)[keyof typeof SpotStatus];

export const TicketStatus = {
  ACTIVE: "ACTIVE",
  PAYMENT_PENDING: "PAYMENT_PENDING",
  PAID: "PAID",
  LOST: "LOST",
  CLOSED: "CLOSED",
} as const;
export type TicketStatus = (typeof TicketStatus)[keyof typeof TicketStatus];

export const PaymentStatus = {
  PENDING: "PENDING",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  REFUNDED: "REFUNDED",
} as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const PaymentMethod = {
  CARD: "CARD",
  UPI: "UPI",
  CASH: "CASH",
  PASS: "PASS",
} as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

export const PricingMode = {
  STANDARD: "STANDARD",
  FLAT: "FLAT",
  LOST_TICKET: "LOST_TICKET",
} as const;
export type PricingMode = (typeof PricingMode)[keyof typeof PricingMode];
