import {
  Floor,
  LotFullError,
  LowestFloorFirstStrategy,
  NearestSpotStrategy,
  ParkingLot,
  ParkingSpot,
  PaymentMethod,
  PricingMode,
  SpotType,
  Vehicle,
  VehicleType,
} from "./index.ts";

function buildDemoLot(): ParkingLot {
  const f1 = new Floor(1, [
    new ParkingSpot("F1-C1", 1, SpotType.COMPACT, 10),
    new ParkingSpot("F1-C2", 1, SpotType.COMPACT, 20),
    new ParkingSpot("F1-EV1", 1, SpotType.EV_CHARGING, 12),
    new ParkingSpot("F1-M1", 1, SpotType.MOTORCYCLE, 5),
    new ParkingSpot("F1-L1", 1, SpotType.LARGE, 30),
  ]);

  const f2 = new Floor(2, [
    new ParkingSpot("F2-C1", 2, SpotType.COMPACT, 8),
    new ParkingSpot("F2-C2", 2, SpotType.COMPACT, 18),
    new ParkingSpot("F2-EV1", 2, SpotType.EV_CHARGING, 14),
    new ParkingSpot("F2-L1", 2, SpotType.LARGE, 25),
    new ParkingSpot("F2-M1", 2, SpotType.MOTORCYCLE, 6),
  ]);

  return new ParkingLot({
    name: "Central Plaza Smart Parking",
    floors: [f1, f2],
    allocationStrategy: new NearestSpotStrategy(),
    simulatedGateDelayMs: 5,
  });
}

async function main(): Promise<void> {
  const lot = buildDemoLot();
  const baseTime = new Date("2026-06-15T18:00:00Z"); // Peak hour window (17:00-21:00 UTC)

  console.log(`=== ${lot.name} ===`);
  console.log(`Initial strategy: ${lot.getAllocationStrategyName()}`);
  console.log(`Total spots: ${lot.getStatus().totalSpots}\n`);

  // 1. Park vehicles using NearestSpotStrategy
  const car1 = await lot.parkVehicle(new Vehicle("MH12AB1001", VehicleType.CAR), baseTime);
  console.log(`Parked ${car1.licensePlate} -> spot ${car1.spotId} (Floor ${car1.floorNumber}) [Nearest]`);

  // 2. Switch strategy at runtime to LowestFloorFirstStrategy
  await lot.setAllocationStrategy(new LowestFloorFirstStrategy());
  const car2 = await lot.parkVehicle(new Vehicle("MH12AB1002", VehicleType.CAR), baseTime);
  console.log(`Parked ${car2.licensePlate} -> spot ${car2.spotId} (Floor ${car2.floorNumber}) [LowestFloorFirst]`);

  // 3. EV requiring charging gets EV_CHARGING spot
  const ev = await lot.parkVehicle(new Vehicle("KA01EV9001", VehicleType.EV, true), baseTime);
  console.log(`Parked ${ev.licensePlate} -> spot ${ev.spotId} (Floor ${ev.floorNumber}) [EV Charging]`);

  // 4. Exit car1 after 3 hours during peak window
  const exitTime = new Date(baseTime.getTime() + 3 * 60 * 60_000);
  const receipt = await lot.exitVehicle(car1.id, {
    exitTime,
    paymentMethod: PaymentMethod.UPI,
  });
  console.log(
    `\nExited ${receipt.ticket.licensePlate} from ${receipt.releasedSpotId}: ` +
      `${receipt.breakdown.billedHours}h, multiplier=${receipt.breakdown.peakMultiplier}x, ` +
      `total=${receipt.breakdown.currency} ${receipt.breakdown.totalAmount} (${receipt.transaction.status})`
  );

  // 5. Lost ticket pricing example
  lot.reportLostTicket(car2.id);
  const lostReceipt = await lot.exitVehicle(car2.id, {
    exitTime,
    paymentMethod: PaymentMethod.CARD,
    mode: PricingMode.LOST_TICKET,
  });
  console.log(
    `Lost ticket exit ${lostReceipt.ticket.licensePlate}: ` +
      `total=${lostReceipt.breakdown.currency} ${lostReceipt.breakdown.totalAmount}`
  );

  // 6. Burst demo: 15 concurrent cars competing for remaining spots
  const burst = Array.from({ length: 15 }, (_, idx) =>
    lot.parkVehicle(new Vehicle(`BURST-${idx + 1}`, VehicleType.CAR), baseTime)
  );
  const results = await Promise.allSettled(burst);
  const parked = results.filter((r) => r.status === "fulfilled").length;
  const full = results.filter(
    (r) => r.status === "rejected" && r.reason instanceof LotFullError
  ).length;
  console.log(`\nConcurrent burst (15 cars): ${parked} parked, ${full} rejected (LotFullError)`);

  const status = lot.getStatus();
  console.log(
    `Final status -> available=${status.availableSpots}, occupied=${status.occupiedSpots}, ` +
      `reserved=${status.reservedSpots}, activeTickets=${status.activeTickets}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
