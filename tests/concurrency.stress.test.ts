import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DuplicateVehicleError,
  Floor,
  InMemoryPaymentProcessor,
  InvalidTicketError,
  LotFullError,
  NearestSpotStrategy,
  ParkingLot,
  ParkingSpot,
  PaymentMethod,
  SpotStatus,
  SpotType,
  TicketStatus,
  Vehicle,
  VehicleType,
} from "../src/index.ts";

function createTwentySpotLot(options?: {
  simulatedGateDelayMs?: number;
  paymentDelayMs?: number;
}): { lot: ParkingLot; processor: InMemoryPaymentProcessor } {
  const floor1 = new Floor(
    1,
    Array.from({ length: 10 }, (_, idx) =>
      new ParkingSpot(`F1-C${String(idx + 1).padStart(2, "0")}`, 1, SpotType.COMPACT, idx + 1)
    )
  );
  const floor2 = new Floor(
    2,
    Array.from({ length: 10 }, (_, idx) =>
      new ParkingSpot(`F2-C${String(idx + 1).padStart(2, "0")}`, 2, SpotType.COMPACT, idx + 1)
    )
  );

  const processor = new InMemoryPaymentProcessor({
    simulatedDelayMs: options?.paymentDelayMs ?? 2,
  });

  const lot = new ParkingLot({
    name: "Stress Test 20-Spot Garage",
    floors: [floor1, floor2],
    allocationStrategy: new NearestSpotStrategy(),
    paymentProcessor: processor,
    simulatedGateDelayMs: options?.simulatedGateDelayMs ?? 5,
  });

  return { lot, processor };
}

describe("Concurrency Stress Tests", () => {
  it("60 concurrent entries on a 20-spot lot: exactly 20 succeed, 40 rejected, 0 double-bookings, full exit & reuse", async () => {
    const { lot, processor } = createTwentySpotLot({
      simulatedGateDelayMs: 6,
      paymentDelayMs: 3,
    });
    const entryTime = new Date("2026-06-15T12:00:00Z");

    // Wave 1: 60 simultaneous vehicles racing for 20 spots.
    const totalAttempts = 60;
    const wave1 = await Promise.allSettled(
      Array.from({ length: totalAttempts }, (_, i) =>
        lot.parkVehicle(
          new Vehicle(`WAVE1-${String(i + 1).padStart(3, "0")}`, VehicleType.CAR),
          entryTime
        )
      )
    );

    const succeeded = wave1
      .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<ParkingLot["parkVehicle"]>>> => r.status === "fulfilled")
      .map((r) => r.value);

    const rejected = wave1
      .filter((r): r is PromiseRejectedResult => r.status === "rejected")
      .map((r) => r.reason);

    assert.equal(succeeded.length, 20, "Exactly 20 vehicles should be parked.");
    assert.equal(rejected.length, 40, "Exactly 40 vehicles should be rejected.");

    for (const reason of rejected) {
      assert.ok(
        reason instanceof LotFullError,
        `Expected LotFullError, got ${String(reason)}`
      );
    }

    // Verify 0 double-bookings (20 distinct spotIds and 20 distinct plates).
    const assignedSpotIds = new Set(succeeded.map((t) => t.spotId));
    const assignedPlates = new Set(succeeded.map((t) => t.licensePlate));
    assert.equal(assignedSpotIds.size, 20, "Every spot must be assigned at most once.");
    assert.equal(assignedPlates.size, 20, "Every parked vehicle plate must be unique.");

    // Verify accurate lot availability snapshot.
    const fullStatus = lot.getStatus();
    assert.equal(fullStatus.totalSpots, 20);
    assert.equal(fullStatus.availableSpots, 0);
    assert.equal(fullStatus.reservedSpots, 0);
    assert.equal(fullStatus.occupiedSpots, 20);
    assert.equal(fullStatus.activeTickets, 20);

    // Concurrent exit & payment for all 20 parked vehicles.
    const exitTime = new Date(entryTime.getTime() + 2 * 60 * 60_000);
    const exits = await Promise.all(
      succeeded.map((ticket) =>
        lot.exitVehicle(ticket.id, {
          exitTime,
          paymentMethod: PaymentMethod.UPI,
        })
      )
    );

    assert.equal(exits.length, 20);
    assert.equal(processor.getCompletedTransactionCount(), 20);

    for (const receipt of exits) {
      assert.equal(receipt.ticket.status, TicketStatus.CLOSED);
      assert.equal(receipt.breakdown.totalAmount, 120); // 20 base + 2*50
      assert.equal(lot.getSpot(receipt.releasedSpotId)?.status, SpotStatus.AVAILABLE);
    }

    const emptyStatus = lot.getStatus();
    assert.equal(emptyStatus.availableSpots, 20);
    assert.equal(emptyStatus.occupiedSpots, 0);
    assert.equal(emptyStatus.reservedSpots, 0);
    assert.equal(emptyStatus.activeTickets, 0);

    // Wave 2: 25 new concurrent vehicles reusing all 20 released spots.
    const wave2 = await Promise.allSettled(
      Array.from({ length: 25 }, (_, i) =>
        lot.parkVehicle(
          new Vehicle(`WAVE2-${String(i + 1).padStart(3, "0")}`, VehicleType.CAR),
          exitTime
        )
      )
    );

    const wave2Success = wave2.filter((r) => r.status === "fulfilled");
    const wave2Rejected = wave2.filter(
      (r) => r.status === "rejected" && r.reason instanceof LotFullError
    );

    assert.equal(wave2Success.length, 20);
    assert.equal(wave2Rejected.length, 5);
    assert.equal(lot.getStatus().availableSpots, 0);
    assert.equal(lot.getStatus().occupiedSpots, 20);
  });

  it("20 concurrent entries with the same license plate allow only 1", async () => {
    const { lot } = createTwentySpotLot({ simulatedGateDelayMs: 4 });

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        lot.parkVehicle(new Vehicle("MH12RACE1", VehicleType.CAR))
      )
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const duplicateErrors = results.filter(
      (r) => r.status === "rejected" && r.reason instanceof DuplicateVehicleError
    );

    assert.equal(fulfilled.length, 1);
    assert.equal(duplicateErrors.length, 19);
    assert.equal(lot.getStatus().occupiedSpots, 1);
    assert.equal(lot.getStatus().availableSpots, 19);
  });

  it("10 concurrent exits on the same ticket charge and release exactly once", async () => {
    const { lot, processor } = createTwentySpotLot({
      simulatedGateDelayMs: 1,
      paymentDelayMs: 5,
    });
    const entry = new Date("2026-06-15T12:00:00Z");
    const exit = new Date("2026-06-15T13:00:00Z");

    const ticket = await lot.parkVehicle(new Vehicle("MH12EXIT1", VehicleType.CAR), entry);

    const attempts = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        lot.exitVehicle(ticket.id, { exitTime: exit, paymentMethod: PaymentMethod.CARD })
      )
    );

    const succeeded = attempts.filter((r) => r.status === "fulfilled");
    const invalidTicket = attempts.filter(
      (r) => r.status === "rejected" && r.reason instanceof InvalidTicketError
    );

    assert.equal(succeeded.length, 1);
    assert.equal(invalidTicket.length, 9);
    assert.equal(processor.getCompletedTransactionCount(), 1);
    assert.equal(lot.getSpot(ticket.spotId)?.status, SpotStatus.AVAILABLE);
    assert.equal(lot.getStatus().availableSpots, 20);
  });

  it("handles concurrent mixed vehicle types without violating compatibility", async () => {
    const floor = new Floor(1, [
      new ParkingSpot("EV-1", 1, SpotType.EV_CHARGING, 1),
      new ParkingSpot("EV-2", 1, SpotType.EV_CHARGING, 2),
      new ParkingSpot("L-1", 1, SpotType.LARGE, 3),
      new ParkingSpot("L-2", 1, SpotType.LARGE, 4),
      new ParkingSpot("M-1", 1, SpotType.MOTORCYCLE, 5),
      new ParkingSpot("M-2", 1, SpotType.MOTORCYCLE, 6),
    ]);

    const lot = new ParkingLot({
      name: "Mixed Fleet Lot",
      floors: [floor],
      simulatedGateDelayMs: 4,
    });

    const requests = [
      ...Array.from({ length: 5 }, (_, i) => new Vehicle(`EV-${i}`, VehicleType.EV, true)),
      ...Array.from({ length: 5 }, (_, i) => new Vehicle(`TRK-${i}`, VehicleType.TRUCK)),
      ...Array.from({ length: 5 }, (_, i) => new Vehicle(`MOTO-${i}`, VehicleType.MOTORCYCLE)),
    ];

    const settled = await Promise.allSettled(requests.map((v) => lot.parkVehicle(v)));
    const tickets = settled
      .filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<ParkingLot["parkVehicle"]>>> => r.status === "fulfilled")
      .map((r) => r.value);

    const evTickets = tickets.filter((t) => t.vehicleType === VehicleType.EV);
    const truckTickets = tickets.filter((t) => t.vehicleType === VehicleType.TRUCK);
    const motoTickets = tickets.filter((t) => t.vehicleType === VehicleType.MOTORCYCLE);

    assert.equal(evTickets.length, 2);
    assert.ok(evTickets.every((t) => t.spotType === SpotType.EV_CHARGING));

    assert.equal(truckTickets.length, 2);
    assert.ok(truckTickets.every((t) => t.spotType === SpotType.LARGE));

    assert.equal(motoTickets.length, 2);
    assert.ok(motoTickets.every((t) => t.spotType === SpotType.MOTORCYCLE));

    assert.equal(lot.getStatus().occupiedSpots, 6);
    assert.equal(lot.getStatus().availableSpots, 0);
  });
});
