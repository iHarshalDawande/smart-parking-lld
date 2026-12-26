import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DuplicateVehicleError,
  FeeCalculator,
  Floor,
  InMemoryPaymentProcessor,
  InvalidTicketError,
  LotFullError,
  LowestFloorFirstStrategy,
  NearestSpotStrategy,
  ParkingLot,
  ParkingSpot,
  PaymentFailedError,
  PaymentMethod,
  PaymentStatus,
  PricingMode,
  SpotStatus,
  SpotType,
  SpotUnavailableError,
  TicketStatus,
  Vehicle,
  VehicleType,
  type SpotAllocationStrategy,
} from "../src/index.ts";

function createMultiFloorLot(overrides?: {
  strategy?: SpotAllocationStrategy;
  paymentProcessor?: InMemoryPaymentProcessor;
}): ParkingLot {
  const floor1 = new Floor(1, [
    new ParkingSpot("F1-M1", 1, SpotType.MOTORCYCLE, 5),
    new ParkingSpot("F1-C1", 1, SpotType.COMPACT, 12),
    new ParkingSpot("F1-C2", 1, SpotType.COMPACT, 25),
    new ParkingSpot("F1-EV1", 1, SpotType.EV_CHARGING, 15),
    new ParkingSpot("F1-L1", 1, SpotType.LARGE, 30),
  ]);

  const floor2 = new Floor(2, [
    new ParkingSpot("F2-C1", 2, SpotType.COMPACT, 8),
    new ParkingSpot("F2-EV1", 2, SpotType.EV_CHARGING, 10),
    new ParkingSpot("F2-L1", 2, SpotType.LARGE, 20),
  ]);

  return new ParkingLot({
    name: "Test Plaza",
    floors: [floor2, floor1], // Deliberately unsorted to verify floor ordering.
    ...(overrides?.strategy ? { allocationStrategy: overrides.strategy } : {}),
    ...(overrides?.paymentProcessor
      ? { paymentProcessor: overrides.paymentProcessor }
      : {}),
  });
}

describe("ParkingLot Domain & Strategies", () => {
  it("NearestSpotStrategy picks closest compatible spot across floors", async () => {
    const lot = createMultiFloorLot({ strategy: new NearestSpotStrategy() });

    const carTicket = await lot.parkVehicle(new Vehicle("MH12AA0001", VehicleType.CAR));
    assert.equal(carTicket.spotId, "F2-C1"); // distance 8 < F1-C1 distance 12
    assert.equal(carTicket.floorNumber, 2);

    const truckTicket = await lot.parkVehicle(new Vehicle("MH12TR0001", VehicleType.TRUCK));
    assert.equal(truckTicket.spotId, "F2-L1"); // distance 20 < F1-L1 distance 30

    const evChargingTicket = await lot.parkVehicle(
      new Vehicle("MH12EV0001", VehicleType.EV, true)
    );
    assert.equal(evChargingTicket.spotId, "F2-EV1"); // distance 10 < F1-EV1 distance 15
  });

  it("LowestFloorFirstStrategy fills lower floor before upstairs and supports runtime swap", async () => {
    const lot = createMultiFloorLot({ strategy: new LowestFloorFirstStrategy() });

    const t1 = await lot.parkVehicle(new Vehicle("DL01AA1001", VehicleType.CAR));
    assert.equal(t1.floorNumber, 1);
    assert.equal(t1.spotId, "F1-C1");

    const t2 = await lot.parkVehicle(new Vehicle("DL01AA1002", VehicleType.CAR));
    assert.equal(t2.floorNumber, 1);
    assert.equal(t2.spotId, "F1-C2");

    // Swap strategy at runtime to NearestSpotStrategy.
    await lot.setAllocationStrategy(new NearestSpotStrategy());
    assert.equal(lot.getAllocationStrategyName(), "NearestSpotStrategy");

    const moto = await lot.parkVehicle(new Vehicle("DL01MB0001", VehicleType.MOTORCYCLE));
    assert.equal(moto.spotId, "F1-M1");
  });

  it("supports custom extensible SpotAllocationStrategy implementations", async () => {
    const largestSpotFirst: SpotAllocationStrategy = {
      name: "LargestSpotFirst",
      selectSpot(floors, vehicle) {
        const all = floors.flatMap((f) =>
          f.getAvailableSpotsForVehicle(vehicle)
        );
        return all.find((s) => s.type === SpotType.LARGE) ?? all[0] ?? null;
      },
    };

    const lot = createMultiFloorLot({ strategy: largestSpotFirst });
    const ticket = await lot.parkVehicle(new Vehicle("KA01CR0001", VehicleType.CAR));
    assert.equal(ticket.spotType, SpotType.LARGE);
  });

  it("enforces duplicate active vehicle guard and releases plate on exit", async () => {
    const lot = createMultiFloorLot();
    const car = new Vehicle("mh12dup01", VehicleType.CAR);

    const ticket = await lot.parkVehicle(car, new Date("2026-06-15T12:00:00Z"));
    await assert.rejects(
      () => lot.parkVehicle(new Vehicle("MH12DUP01", VehicleType.CAR)),
      DuplicateVehicleError
    );

    await lot.exitVehicle(ticket.id, { exitTime: new Date("2026-06-15T12:10:00Z") });

    // Vehicle can re-enter cleanly after exit.
    const secondTicket = await lot.parkVehicle(car, new Date("2026-06-15T13:00:00Z"));
    assert.notEqual(secondTicket.id, ticket.id);
    assert.equal(secondTicket.status, TicketStatus.ACTIVE);
  });

  it("respects out-of-service maintenance toggle and blocks invalid transitions", async () => {
    const lot = createMultiFloorLot({ strategy: new LowestFloorFirstStrategy() });
    await lot.setSpotMaintenance("F1-C1", true);
    assert.equal(lot.getSpot("F1-C1")?.status, SpotStatus.OUT_OF_SERVICE);

    const ticket = await lot.parkVehicle(new Vehicle("TN01AA0001", VehicleType.CAR));
    assert.equal(ticket.spotId, "F1-C2");

    await assert.rejects(
      () => lot.setSpotMaintenance("F1-C2", true),
      SpotUnavailableError
    );

    await lot.setSpotMaintenance("F1-C1", false);
    assert.equal(lot.getSpot("F1-C1")?.status, SpotStatus.AVAILABLE);
  });
});

describe("Dynamic Tiered Pricing", () => {
  const calculator = new FeeCalculator();

  it("applies grace period with zero charge", () => {
    const entry = new Date("2026-06-15T12:00:00Z"); // Off-peak UTC
    const exit = new Date("2026-06-15T12:12:00Z");
    const breakdown = calculator.calculate(VehicleType.CAR, entry, exit);
    assert.equal(breakdown.totalAmount, 0);
    assert.equal(breakdown.billedHours, 0);
  });

  it("computes tiered hourly pricing off-peak and peak multiplier during rush window", () => {
    // Car rule: base 20; 0-2h @ 50/h; 2-6h @ 40/h -> 4h = 20 + 2*50 + 2*40 = 200
    const offPeakEntry = new Date("2026-06-15T12:00:00Z");
    const offPeakExit = new Date("2026-06-15T16:00:00Z");
    const offPeak = calculator.calculate(VehicleType.CAR, offPeakEntry, offPeakExit);
    assert.equal(offPeak.billedHours, 4);
    assert.equal(offPeak.baseAmount, 200);
    assert.equal(offPeak.peakMultiplier, 1);
    assert.equal(offPeak.totalAmount, 200);

    // Peak window 17:00-21:00 UTC -> 1.5x multiplier -> 300
    const peakEntry = new Date("2026-06-15T17:00:00Z");
    const peakExit = new Date("2026-06-15T21:00:00Z");
    const peak = calculator.calculate(VehicleType.CAR, peakEntry, peakExit);
    assert.equal(peak.baseAmount, 200);
    assert.equal(peak.peakMultiplier, 1.5);
    assert.equal(peak.peakSurcharge, 100);
    assert.equal(peak.totalAmount, 300);
  });

  it("supports FLAT daily rate and LOST_TICKET pricing modes", () => {
    const entry = new Date("2026-06-15T06:00:00Z");
    const exit = new Date("2026-06-15T22:00:00Z");

    const flat = calculator.calculate(VehicleType.MOTORCYCLE, entry, exit, {
      mode: PricingMode.FLAT,
    });
    assert.equal(flat.mode, PricingMode.FLAT);
    assert.equal(flat.totalAmount, 120);

    const lost = calculator.calculate(VehicleType.TRUCK, entry, exit, {
      mode: PricingMode.LOST_TICKET,
    });
    assert.equal(lost.mode, PricingMode.LOST_TICKET);
    assert.equal(lost.totalAmount, 1200);
  });

  it("rolls back ticket to ACTIVE and retains spot when payment fails", async () => {
    let shouldFailNow = true;
    const processor = new InMemoryPaymentProcessor({
      shouldFail: () => (shouldFailNow ? "Insufficient funds" : null),
    });

    const lot = createMultiFloorLot({ paymentProcessor: processor });
    const entry = new Date("2026-06-15T12:00:00Z");
    const ticket = await lot.parkVehicle(new Vehicle("MH14FAIL1", VehicleType.CAR), entry);

    const preview = lot.previewFee(ticket.id, {
      exitTime: new Date("2026-06-15T14:00:00Z"),
    });
    assert.equal(preview.totalAmount, 120);

    await assert.rejects(
      () =>
        lot.exitVehicle(ticket.id, {
          exitTime: new Date("2026-06-15T14:00:00Z"),
          paymentMethod: PaymentMethod.CARD,
        }),
      PaymentFailedError
    );

    assert.equal(ticket.status, TicketStatus.ACTIVE);
    assert.equal(lot.getSpot(ticket.spotId)?.status, SpotStatus.OCCUPIED);

    // Retry succeeds cleanly and releases the spot.
    shouldFailNow = false;
    const receipt = await lot.exitVehicle(ticket.id, {
      exitTime: new Date("2026-06-15T14:00:00Z"),
      paymentMethod: PaymentMethod.UPI,
    });
    assert.equal(receipt.transaction.status, PaymentStatus.COMPLETED);
    assert.equal(ticket.status, TicketStatus.CLOSED);
    assert.equal(lot.getSpot(ticket.spotId)?.status, SpotStatus.AVAILABLE);
  });

  it("rejects exit on unknown or already-closed tickets and lost ticket enforces flat penalty", async () => {
    const lot = createMultiFloorLot();
    await assert.rejects(() => lot.exitVehicle("TKT-MISSING"), InvalidTicketError);

    const entry = new Date("2026-06-15T12:00:00Z");
    const ticket = await lot.parkVehicle(new Vehicle("MH14LOST1", VehicleType.CAR), entry);
    lot.reportLostTicket(ticket.id);

    const receipt = await lot.exitVehicle(ticket.id, {
      exitTime: new Date("2026-06-15T12:05:00Z"),
    });
    assert.equal(receipt.breakdown.mode, PricingMode.LOST_TICKET);
    assert.equal(receipt.breakdown.totalAmount, 500);

    await assert.rejects(() => lot.exitVehicle(ticket.id), InvalidTicketError);
  });

  it("throws LotFullError when compatible spots are exhausted", async () => {
    const lot = new ParkingLot({
      name: "Tiny Lot",
      floors: [new Floor(1, [new ParkingSpot("S1", 1, SpotType.MOTORCYCLE, 1)])],
    });

    await assert.rejects(
      () => lot.parkVehicle(new Vehicle("MH12BIG1", VehicleType.TRUCK)),
      LotFullError
    );
  });
});
