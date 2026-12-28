# smart parking lot lld

a zero-runtime-dependency, concurrency-safe low-level design of a multi-floor parking lot in TypeScript and Node.js. it assigns compatible spots, calculates dynamic tiered fees, rolls back failed payments cleanly, and prevents double-booking under simultaneous bursts.

## quick start

requires Node.js 22.6+ (native TypeScript execution). zero external dependencies needed to run tests or the demo.

```bash
npm test
```

| command | purpose |
| :--- | :--- |
| `npm test` | runs unit, integration, and concurrency stress tests (15/15 passing) |
| `npm run test:stress` | runs only the concurrency stress suite |
| `npm run demo` | runs the interactive CLI walkthrough |
| `npm run typecheck` | optional TypeScript type-check (after `npm install`) |

## how it works

```mermaid
flowchart LR
  Entry["Entry Gate"] --> Lot["ParkingLot Service"]
  Exit["Exit Gate"] --> Lot
  Lot --> Locks["AsyncMutex & KeyedLockManager"]
  Lot --> Strategy["SpotAllocationStrategy"]
  Lot --> Fees["FeeCalculator"]
  Lot --> Pay["PaymentProcessor"]
  Strategy --> Store["In-Memory State"]
  Locks --> Store
```

- **two-phase locking (`src/concurrency/AsyncMutex.ts`).** a brief FIFO mutex serializes spot selection and reservation, while keyed per-spot and per-ticket locks keep slow payment I/O from blocking other incoming vehicles.
- **swappable allocation (`src/strategies/`).** ships with `NearestSpotStrategy` and `LowestFloorFirstStrategy`, changeable at runtime behind the `SpotAllocationStrategy` interface.
- **dynamic pricing (`src/pricing/FeeCalculator.ts`).** configurable grace period, progressive hourly tiers per `VehicleType`, peak-window multipliers, `FLAT`, and `LOST_TICKET` modes.
- **idempotent exit & rollback (`src/services/PaymentProcessor.ts`).** duplicate exit calls on the same ticket return cleanly without double-charging; failed payments roll back the ticket and keep the spot occupied.

## stress test results

verified with `node --test tests/parking-lot.test.ts tests/concurrency.stress.test.ts` (15/15 passing):

| scenario | result |
| :--- | :--- |
| 60 concurrent entries on a 20-spot lot | 20 succeed, 40 `LotFullError`, 0 double-bookings |
| 20 concurrent entries with the same license plate | 1 succeeds, 19 `DuplicateVehicleError` |
| 10 concurrent exits on the same ticket | 1 charge completes, 9 rejected safely |
| wave 2 reuse after full exit | 25 cars tested cleanly against freed spots |

## structure

```text
src/
  concurrency/   AsyncMutex, KeyedLockManager
  errors/        typed domain errors
  models/        Vehicle, ParkingSpot, Floor, ParkingTicket, PaymentTransaction
  pricing/       PricingPolicy, FeeCalculator
  services/      ParkingLot, PaymentProcessor
  strategies/    SpotAllocationStrategy, NearestSpot, LowestFloorFirst
  types/         VehicleType, SpotType, SpotStatus, PaymentStatus enums
tests/
  parking-lot.test.ts
  concurrency.stress.test.ts
```

## limitations & next

- in-memory state keeps the design simple and fast to stress-test; a multi-gate production deployment would swap `KeyedLockManager` for a Redis-backed distributed lock and persistent storage.

## license

[MIT](./LICENSE)

---

<div align="center">
  <a href="https://github.com/iHarshalDawande">
    <img src="./assets/hrshl-mark.png" alt="hrshl." width="96" />
  </a>
</div>
