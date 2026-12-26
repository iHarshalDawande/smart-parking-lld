# Smart Parking Lot — Concurrency-Safe LLD (TypeScript / Node.js)

A production-minded, zero-runtime-dependency **Low-Level Design (LLD)** implementation of a multi-floor **Smart Parking Lot** in TypeScript and Node.js. It combines clean OOP modeling, runtime-swappable **Strategy pattern** spot allocation, configurable **dynamic tiered pricing**, and **fine-grained concurrency control** that eliminates double-bookings, duplicate vehicle entries, and double-charges under simultaneous load.

---

## Architecture Overview

The system separates domain state, concurrency primitives, allocation algorithms, pricing rules, and payment orchestration into focused modules:

```text
02-smart-parking-lld/
├── package.json
├── tsconfig.json
├── .gitignore
├── README.md
├── src/
│   ├── index.ts                          # Public barrel exports
│   ├── demo.ts                           # End-to-end runnable CLI walkthrough
│   ├── types/
│   │   └── enums.ts                      # Typed enums (as const objects, erasable syntax)
│   ├── errors/
│   │   └── ParkingError.ts               # Domain error hierarchy (LotFull, DuplicateVehicle, etc.)
│   ├── concurrency/
│   │   └── AsyncMutex.ts                 # Fair FIFO AsyncMutex + KeyedLockManager
│   ├── models/
│   │   ├── Vehicle.ts                    # License plate normalization, type, EV charging flag
│   │   ├── ParkingSpot.ts                # Spot state machine (AVAILABLE -> RESERVED -> OCCUPIED)
│   │   ├── Floor.ts                      # Floor spot registry & availability summaries
│   │   ├── ParkingTicket.ts              # Ticket lifecycle & itemized pricing breakdown
│   │   └── PaymentTransaction.ts         # Payment record with idempotency key & status
│   ├── strategies/
│   │   ├── SpotAllocationStrategy.ts     # Extensible allocation strategy interface
│   │   ├── NearestSpotStrategy.ts        # Minimum distance from entry across all floors
│   │   └── LowestFloorFirstStrategy.ts   # Fill lower floors before upper floors
│   ├── pricing/
│   │   ├── PricingPolicy.ts              # Configurable per-VehicleType tiers & peak windows
│   │   └── FeeCalculator.ts              # Grace period, tiered hourly, peak, flat & lost-ticket
│   └── services/
│       ├── PaymentProcessor.ts           # Processor interface + idempotent in-memory adapter
│       └── ParkingLot.ts                 # Concurrency-safe entry/exit orchestrator
└── tests/
    ├── parking-lot.test.ts               # Unit & integration test suite (11 tests)
    └── concurrency.stress.test.ts        # Concurrent race & stress test suite (4 tests)
```

---

## Key Design Decisions

1. **Two-Phase Fine-Grained Concurrency Control**
   - A global `allocationMutex` (strict FIFO `AsyncMutex`) guards only the fast in-memory critical section: duplicate-plate check, strategy selection, and atomic `AVAILABLE → RESERVED` transition with a unique reservation token.
   - Slow asynchronous work (gate travel delay on entry, payment gateway round-trips on exit) executes **outside** the global lock so other gates remain unblocked.
   - A `KeyedLockManager` provides **per-spot** locks for `RESERVED → OCCUPIED` / `release()` / maintenance toggles, and **per-ticket** locks so concurrent exit taps on the same ticket cannot double-charge or double-release.
   - Unused keyed mutexes are evicted once drained to prevent unbounded memory growth.

2. **Strategy Pattern for Spot Allocation**
   - `SpotAllocationStrategy` decouples selection policy from `ParkingLot`.
   - Ships with `NearestSpotStrategy` (minimum `distanceFromEntry`, tie-breaking by floor then spot ID) and `LowestFloorFirstStrategy` (lowest floor first, tie-breaking by distance then spot ID).
   - Supports runtime swapping via `lot.setAllocationStrategy(...)` under the allocation mutex.

3. **Configurable Dynamic Tiered Pricing**
   - Per-`VehicleType` pricing rules in `PricingPolicy.ts` define `baseFee`, `graceMinutes`, progressive hourly `tiers`, `flatDailyRate`, and `lostTicketFee`.
   - Supports UTC or local `peakWindows` with multipliers (e.g. `1.25x` morning rush, `1.5x` evening rush).
   - Returns an itemized `PricingBreakdown` attached to the ticket.

4. **Payment Failure Rollback & Idempotency**
   - On payment failure, the ticket cleanly reverts from `PAYMENT_PENDING` back to `ACTIVE` and the spot stays `OCCUPIED` (no premature release).
   - `PaymentTransaction` carries an `idempotencyKey`, and `InMemoryPaymentProcessor` deduplicates repeated completed requests.

5. **Erasable TypeScript Syntax (`as const` Enums)**
   - All enums (`VehicleType`, `SpotType`, `SpotStatus`, `TicketStatus`, `PaymentStatus`, `PaymentMethod`, `PricingMode`) use `as const` objects paired with union types, making the codebase compatible with both `tsc` (`erasableSyntaxOnly: true`) and Node.js native TypeScript execution with zero build step.

---

## UML Class Diagram

```mermaid
classDiagram
    class ParkingLot {
        +String name
        -Floor[] floors
        -SpotAllocationStrategy allocationStrategy
        -FeeCalculator feeCalculator
        -PaymentProcessor paymentProcessor
        -AsyncMutex allocationMutex
        -KeyedLockManager spotLocks
        -KeyedLockManager ticketLocks
        +setAllocationStrategy(strategy) Promise~void~
        +parkVehicle(vehicle, entryTime) Promise~ParkingTicket~
        +previewFee(ticketId, options) PricingBreakdown
        +exitVehicle(ticketId, options) Promise~ExitReceipt~
        +reportLostTicket(ticketId) ParkingTicket
        +setSpotMaintenance(spotId, outOfService) Promise~void~
        +getStatus() ParkingLotStatus
    }

    class Floor {
        +number floorNumber
        -ParkingSpot[] spots
        +addSpot(spot) void
        +getAvailableSpotsForVehicle(vehicle) ParkingSpot[]
        +getAvailabilitySummary() FloorAvailabilitySummary
    }

    class ParkingSpot {
        +String id
        +number floorNumber
        +SpotType type
        +number distanceFromEntry
        -SpotStatus status
        -Vehicle currentVehicle
        +canFit(vehicle) boolean
        +reserve(vehicle, token) void
        +occupy(vehicle, token) void
        +release() Vehicle
        +setOutOfService(flag) void
    }

    class Vehicle {
        +String licensePlate
        +VehicleType type
        +boolean requiresCharging
    }

    class ParkingTicket {
        +String id
        +String licensePlate
        +VehicleType vehicleType
        +number floorNumber
        +String spotId
        +SpotType spotType
        +Date entryTime
        -TicketStatus status
        -PricingBreakdown pricingBreakdown
        +markPaymentPending(exitTime, breakdown) void
        +revertToActive() void
        +markPaid(transactionId) void
        +markLost() void
        +close() void
    }

    class PaymentTransaction {
        +String id
        +String ticketId
        +number amount
        +String currency
        +PaymentMethod method
        +String idempotencyKey
        -PaymentStatus status
        +markCompleted() void
        +markFailed(reason) void
        +markRefunded() void
    }

    class SpotAllocationStrategy {
        <<interface>>
        +String name
        +selectSpot(floors, vehicle) ParkingSpot
    }

    class NearestSpotStrategy {
        +selectSpot(floors, vehicle) ParkingSpot
    }

    class LowestFloorFirstStrategy {
        +selectSpot(floors, vehicle) ParkingSpot
    }

    class FeeCalculator {
        -PricingPolicyConfig policy
        +calculate(vehicleType, entry, exit, options) PricingBreakdown
    }

    class PaymentProcessor {
        <<interface>>
        +process(request) Promise~PaymentTransaction~
    }

    class InMemoryPaymentProcessor {
        +process(request) Promise~PaymentTransaction~
    }

    class AsyncMutex {
        +acquire() Promise~release~
        +runExclusive(fn) Promise~T~
    }

    class KeyedLockManager {
        +runExclusive(key, fn) Promise~T~
    }

    ParkingLot o-- Floor : manages
    Floor *-- ParkingSpot : contains
    ParkingSpot o-- Vehicle : occupies
    ParkingLot --> SpotAllocationStrategy : delegates
    SpotAllocationStrategy <|.. NearestSpotStrategy
    SpotAllocationStrategy <|.. LowestFloorFirstStrategy
    ParkingLot --> FeeCalculator : calculates fees
    ParkingLot --> PaymentProcessor : settles payment
    PaymentProcessor <|.. InMemoryPaymentProcessor
    ParkingLot ..> ParkingTicket : issues
    ParkingLot ..> PaymentTransaction : records
    ParkingLot *-- AsyncMutex : allocationMutex
    ParkingLot *-- KeyedLockManager : spotLocks / ticketLocks
```

---

## Sequence Diagrams

### Entry & Concurrent Spot Allocation

```mermaid
sequenceDiagram
    autonumber
    participant G as Entry Gate
    participant PL as ParkingLot
    participant AM as allocationMutex
    participant ST as SpotAllocationStrategy
    participant SL as spotLocks[spotId]
    participant SP as ParkingSpot

    G->>PL: parkVehicle(vehicle)
    PL->>AM: acquire()
    AM-->>PL: lock granted
    PL->>PL: check activeTicketByPlate (reject DuplicateVehicleError)
    PL->>ST: selectSpot(floors, vehicle)
    ST-->>PL: selected spot (or null -> LotFullError)
    PL->>SP: reserve(vehicle, reservationToken)
    Note right of SP: AVAILABLE -> RESERVED
    PL->>AM: release()

    Note over PL,SP: Gate travel delay runs outside global lock

    PL->>SL: runExclusive(spot.id)
    PL->>SP: occupy(vehicle, reservationToken)
    Note right of SP: RESERVED -> OCCUPIED
    PL->>PL: create ParkingTicket & register active plate
    SL-->>PL: release
    PL-->>G: ParkingTicket
```

### Exit, Dynamic Pricing & Payment Rollback

```mermaid
sequenceDiagram
    autonumber
    participant G as Exit Gate
    participant PL as ParkingLot
    participant TL as ticketLocks[ticketId]
    participant FC as FeeCalculator
    participant PP as PaymentProcessor
    participant SL as spotLocks[spotId]
    participant SP as ParkingSpot

    G->>PL: exitVehicle(ticketId, options)
    PL->>TL: acquire()
    TL-->>PL: lock granted
    PL->>PL: validate ticket status (ACTIVE / LOST)
    PL->>FC: calculate(vehicleType, entryTime, exitTime, mode)
    FC-->>PL: PricingBreakdown
    PL->>PL: ticket.markPaymentPending()
    PL->>PP: process({ ticketId, amount, method, idempotencyKey })

    alt Payment FAILED
        PP-->>PL: PaymentTransaction(FAILED)
        PL->>PL: ticket.revertToActive()
        PL->>TL: release()
        PL-->>G: throw PaymentFailedError (spot stays OCCUPIED)
    else Payment COMPLETED
        PP-->>PL: PaymentTransaction(COMPLETED)
        PL->>PL: ticket.markPaid(tx.id)
        PL->>SL: runExclusive(spot.id)
        PL->>SP: release()
        Note right of SP: OCCUPIED -> AVAILABLE
        PL->>PL: ticket.close() & remove active plate
        PL->>TL: release()
        PL-->>G: ExitReceipt
    end
```

---

## Quick Start

Requires **Node.js >= 22.6.0** (tested on Node v26.7.0). Zero external dependencies are required to run the demo and test suite.

```bash
# Run the full test suite (unit, integration, and concurrency stress tests)
npm test

# Run only the concurrency stress tests
npm run test:stress

# Run the interactive CLI demo
npm run demo
```

If you install dev dependencies (`npm install`), you can also type-check and compile to `dist/`:

```bash
npm run typecheck
npm run build
```

---

## Test Results Summary

Executed via `node --test tests/parking-lot.test.ts tests/concurrency.stress.test.ts`:

- **Total tests:** 15 (3 suites)
- **Passed:** 15 | **Failed:** 0 | **Skipped:** 0

Key stress test verifications in `tests/concurrency.stress.test.ts`:
- **60 concurrent vehicle entries on a 20-spot lot** (with async gate delay): exactly **20 succeeded**, **40 rejected with `LotFullError`**, **0 double-bookings** (20 unique spots & plates), accurate status (`available=0, occupied=20, reserved=0, activeTickets=20`), all 20 exited cleanly with 20 unique completed payments, and a subsequent concurrent wave of **25 vehicles** cleanly reused all 20 released spots (20 succeeded, 5 rejected).
- **20 concurrent entries with the same license plate**: exactly **1 succeeded**, **19 rejected with `DuplicateVehicleError`**.
- **10 concurrent exits on the same ticket**: exactly **1 succeeded & charged**, **9 rejected with `InvalidTicketError`**.
- **Mixed concurrent fleet (EV charging, Truck, Motorcycle)**: zero compatibility violations across all allocations.
