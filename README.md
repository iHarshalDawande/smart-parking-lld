<div align="center">

# Smart Parking Lot — Concurrency-Safe LLD

**Multi-floor parking orchestration with zero double-bookings, swappable allocation strategies, and dynamic tiered pricing.**

[![CI](https://github.com/iHarshalDawande/smart-parking-lld/actions/workflows/ci.yml/badge.svg)](https://github.com/iHarshalDawande/smart-parking-lld/actions/workflows/ci.yml)
![License: MIT](https://img.shields.io/badge/License-MIT-0f766e?style=flat-square)
![Last Commit](https://img.shields.io/github/last-commit/iHarshalDawande/smart-parking-lld?style=flat-square&color=1d4ed8)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Zero Deps](https://img.shields.io/badge/runtime%20deps-0-0f766e?style=flat-square)
![Tests](https://img.shields.io/badge/tests-15%2F15%20PASS-0f766e?style=flat-square)

[Architecture](#system-architecture) · [Concurrency Proof](#concurrency-benchmarks--stress-tests) · [Structure](#project-structure) · [Quick Start](#quick-start)

</div>

<br/>

<details>
<summary><strong>Design rationale, trade-offs & what's next</strong></summary>

<br/>

- **Why this shape:** Most LLD implementations break the moment two vehicles arrive in the same tick. Two-phase locking pairs a brief FIFO mutex for atomic spot reservation with keyed per-spot and per-ticket locks so slow payment I/O never stalls other entries.
- **Key trade-off:** In-memory state keeps the runtime zero-dependency and trivially reproducible under a 60-vehicle simultaneous burst on a 20-spot lot (**0 double-bookings, 0 double-charges**).
- **What's next:** A Redis-backed distributed `KeyedLockManager` for multi-gate deployments.

</details>

---

## System Architecture

```mermaid
flowchart LR
    %% Left-to-right flow separates external gate triggers from locked core orchestration and state stores
    Entry["Entry Gate"]
    Exit["Exit Gate"]
    Lot["ParkingLot Service"]
    Locks["AsyncMutex & KeyedLockManager"]
    Strategy["SpotAllocationStrategy"]
    Fees["FeeCalculator"]
    Pay["PaymentProcessor"]
    Store["In-Memory State (Floors, Spots, Tickets, Transactions)"]

    Entry -->|"parkVehicle(vehicle)"| Lot
    Exit -->|"exitVehicle(ticketId, opts)"| Lot
    Lot -->|"1. Serialize reserve & spot/ticket ops"| Locks
    Lot -->|"2. Select compatible spot"| Strategy
    Lot -->|"3. Tiered + peak pricing"| Fees
    Lot -->|"4. Idempotent charge"| Pay
    Strategy -->|"Read availability"| Store
    Locks -->|"Atomic state transitions"| Store
    Pay -->|"COMPLETED or FAILED"| Lot
```

---

## Project Structure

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
   - `KeyedLockManager` provides **per-spot** locks for `RESERVED → OCCUPIED` / `release()` / maintenance toggles, and **per-ticket** locks so concurrent exit taps on the same ticket cannot double-charge or double-release.
   - Idle keyed mutexes are evicted immediately once drained to prevent unbounded memory growth.

2. **Strategy Pattern for Spot Allocation**
   - `SpotAllocationStrategy` decouples selection policy from `ParkingLot`.
   - Runtime swapping is supported via `lot.setAllocationStrategy(...)` under `allocationMutex`.

3. **Payment Failure Rollback & Idempotency**
   - If `PaymentProcessor` returns `FAILED`, the ticket reverts cleanly from `PAYMENT_PENDING` to `ACTIVE` and the spot remains `OCCUPIED`.
   - `PaymentTransaction` carries an `idempotencyKey`, and `InMemoryPaymentProcessor` deduplicates repeated completed requests.

4. **Erasable TypeScript Syntax (`as const` Enums)**
   - All domain enums use `as const` objects paired with union types, keeping the codebase compatible with both `tsc` (`erasableSyntaxOnly: true`) and Node.js native TypeScript execution with zero build step.

---

## Allocation Strategy & Pricing Policy Matrix

### Spot Allocation Strategies

| Strategy | Selection Rule | Tie-Breaker | Runtime Swappable | Best For |
| --- | --- | --- | --- | --- |
| `NearestSpotStrategy` | Minimum `distanceFromEntry` across all floors | Lower floor, then spot ID | Yes | Minimizing walk time & gate queues |
| `LowestFloorFirstStrategy` | Lowest `floorNumber` with a compatible spot | Shortest distance, then spot ID | Yes | Closing upper floors off-peak to save energy |
| Custom `SpotAllocationStrategy` | Any class/object implementing `selectSpot(floors, vehicle)` | Defined by caller | Yes | VIP, accessibility, or fleet-priority policies |

### Dynamic Pricing Policy (`DEFAULT_PRICING_POLICY`, INR, UTC)

| Vehicle Type | Compatible Spots | Grace Period | Base Fee | Hourly Tiers | Flat Daily | Lost Ticket |
| --- | --- | --- | --- | --- | --- | --- |
| `MOTORCYCLE` | `MOTORCYCLE`, `COMPACT`, `LARGE` | 15 min | INR 10 | 0–2h: 20/h; 2–6h: 15/h; 6h+: 10/h | INR 120 | INR 250 |
| `CAR` | `COMPACT`, `LARGE` | 15 min | INR 20 | 0–2h: 50/h; 2–6h: 40/h; 6h+: 30/h | INR 300 | INR 500 |
| `EV` | `EV_CHARGING` (or `COMPACT`/`LARGE` if no charge needed) | 15 min | INR 25 | 0–2h: 60/h; 2–6h: 45/h; 6h+: 35/h | INR 360 | INR 600 |
| `TRUCK` | `LARGE` | 10 min | INR 50 | 0–2h: 100/h; 2–6h: 80/h; 6h+: 60/h | INR 650 | INR 1,200 |

- **Peak Windows:** `09:00–11:00 UTC` (**1.25×** multiplier) and `17:00–21:00 UTC` (**1.50×** multiplier).
- **Pricing Modes:** `STANDARD` (grace + tiered + peak), `FLAT` (daily cap), `LOST_TICKET` (fixed penalty).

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

## Two-Phase Reservation & Payment Rollback Sequence

```mermaid
sequenceDiagram
    autonumber
    participant G as "Entry / Exit Gate"
    participant PL as "ParkingLot"
    participant AM as "allocationMutex"
    participant ST as "SpotAllocationStrategy"
    participant SL as "spotLocks[spotId]"
    participant TL as "ticketLocks[ticketId]"
    participant FC as "FeeCalculator"
    participant PP as "PaymentProcessor"
    participant SP as "ParkingSpot"

    %% Phase 1 & 2: Two-phase entry reservation
    rect rgb(240, 253, 250)
        G->>PL: parkVehicle(vehicle)
        PL->>AM: acquire()
        AM-->>PL: lock granted
        PL->>PL: reject if activeTicketByPlate has plate
        PL->>ST: selectSpot(floors, vehicle)
        ST-->>PL: compatible spot or null (LotFullError)
        PL->>SP: reserve(vehicle, reservationToken)
        Note right of SP: AVAILABLE -> RESERVED
        PL->>AM: release()
        Note over PL,SP: Gate drive delay runs outside global lock
        PL->>SL: runExclusive(spotId)
        PL->>SP: occupy(vehicle, reservationToken)
        Note right of SP: RESERVED -> OCCUPIED
        PL->>PL: issue ParkingTicket & map active plate
        SL-->>PL: release
        PL-->>G: ParkingTicket
    end

    %% Exit, idempotent payment, and rollback
    rect rgb(255, 251, 235)
        G->>PL: exitVehicle(ticketId, idempotencyKey)
        PL->>TL: acquire()
        TL-->>PL: lock granted
        PL->>FC: calculate(vehicleType, entryTime, exitTime, mode)
        FC-->>PL: PricingBreakdown
        PL->>PL: ticket.markPaymentPending()
        PL->>PP: process(ticketId, amount, idempotencyKey)

        alt Payment FAILED
            PP-->>PL: PaymentTransaction(FAILED)
            PL->>PL: ticket.revertToActive()
            PL->>TL: release()
            PL-->>G: throw PaymentFailedError (spot stays OCCUPIED)
        else Payment COMPLETED
            PP-->>PL: PaymentTransaction(COMPLETED)
            PL->>PL: ticket.markPaid(tx.id)
            PL->>SL: runExclusive(spotId)
            PL->>SP: release()
            Note right of SP: OCCUPIED -> AVAILABLE
            PL->>PL: ticket.close() & remove active plate
            PL->>TL: release()
            PL-->>G: ExitReceipt
        end
    end
```

---

## Concurrency Benchmark & Stress Test Results

Verified via `node --test tests/parking-lot.test.ts tests/concurrency.stress.test.ts` (**15/15 passing**, **3 suites**, **0 failures**):

| Scenario | Lot Capacity | Concurrent Load | Succeeded | Rejected | Error Type | Double-Bookings / Charges | Duration |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Burst Entry + Full Exit + Wave 2 Reuse | 20 compact spots | 60 entries → 20 exits → 25 re-entries | 20 (W1), 20 (exits), 20 (W2) | 40 (W1), 5 (W2) | `LotFullError` | **0** (20 unique spots & plates) | 122 ms |
| Duplicate License Plate Race | 20 compact spots | 20 simultaneous same-plate entries | 1 | 19 | `DuplicateVehicleError` | **0** | 32 ms |
| Concurrent Exit / Double-Tap Race | 20 compact spots | 10 simultaneous exits on 1 ticket | 1 | 9 | `InvalidTicketError` | **0** (1 completed tx) | 29 ms |
| Mixed Fleet Compatibility Race | 6 spots (2 EV, 2 L, 2 M) | 15 simultaneous mixed entries | 6 (2 EV, 2 Truck, 2 Moto) | 9 | `LotFullError` | **0** (0 compatibility violations) | 29 ms |

Additional unit & integration coverage in `tests/parking-lot.test.ts` (11 tests):
- `NearestSpotStrategy`, `LowestFloorFirstStrategy`, runtime strategy swap, and custom extensible strategy.
- Duplicate vehicle guard & plate release after exit.
- Out-of-service maintenance toggle & invalid state transition guards.
- Grace period, progressive hourly tiers, peak multipliers, `FLAT` daily rate, and `LOST_TICKET` penalty.
- Payment failure rollback (ticket reverts to `ACTIVE`, spot remains `OCCUPIED`, clean retry succeeds).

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

Optional TypeScript type-checking and compilation (after `npm install`):

```bash
npm run typecheck
npm run build
```

---

<div align="center">
  <a href="https://github.com/iHarshalDawande">
    <img src="./assets/hrshl-mark.png" alt="hrshl." width="110" />
  </a>
  <br/>
  <sub>Built by <a href="https://github.com/iHarshalDawande">Harshal Dawande</a> · <a href="https://github.com/iHarshalDawande/portfolio-showcase-site">Portfolio</a> · MIT License</sub>
</div>
