# Chapter 17. Worked Case Studies: Transactional & Coordinated Systems

**Status:** Established Worked Solutions (Tier A)  
**Primary Domains:** Domain III (State & Coordination), Domain IV (Durable Execution)

This chapter works through two systems where linearizable correctness is non-negotiable and partial failures carry direct financial or legal liability: a flash-sale ticket reservation platform and an idempotent distributed payment ledger.

---

## 17.1. Case Study C: Flash-Sale Ticket Reservation System (Ticketmaster)

### Step 1 — Problem Interpretation
- **Actors:** Fans browsing interactive venue seat maps and reserving specific seats during high-demand on-sale drops; payment gateway completing card capture; venue operators publishing event inventory.
- **Core Paths:** (1) View seat map availability, (2) hold seats for a bounded checkout window (e.g., 8 minutes), (3) confirm booking after payment capture (or release hold on expiry/abort).

### Step 2 — Requirements & Constraints
- **Traffic Spike:** $50{,}000$ seats for a stadium concert; $2 \times 10^6$ concurrent fans hitting the on-sale page at `10:00:00 AM` ($10^5\text{--}5 \times 10^5$ read QPS on seat maps; thousands of concurrent write attempts targeting the same front-row seats).
- **Correctness:** Strictly zero double-booked seats (`Invariant 1`); seats held by abandoned checkouts must return to the available pool automatically (`Invariant 2`).
- **Latency:** Seat map reads $< 100\text{ ms}$ (1–3 seconds staleness acceptable); seat hold claim $< 300\text{ ms}$.

### Step 3 & Step 4 — Domain Classification & Archetype Nomination
- **Dominant Domain:** Domain III (State, Consistency & Coordination).
- **Composed Archetypes:** **Archetype IV** (Contended Resource Allocation — dominant) + **Archetype VII** (Durable Workflow for payment capture & refund Saga) + **Archetype V** (Availability projection fan-out to read caches) + edge admission control (virtual waiting room).

### Step 5 — First-Principles Derivation & Start-Simply Gate
- *Why holding DB locks across payment RPCs collapses the system:* Payment processors take $500\text{ ms}\text{--}10\text{ s}$ and occasionally time out; holding a relational row lock open during an external HTTP call exhausts database connection pools within seconds.
- *Derived Mechanism:* Two-phase **Hold $\rightarrow$ Confirm** state machine (`AVAILABLE -> HELD(hold_id, expires_at, fencing_token) -> CONFIRMED`) where the hold transition is a single sub-5 ms atomic CAS inside the event's shard, and payment capture executes asynchronously outside the DB transaction under a durable Saga.

### Step 6 — Architectural Composition & Seam Boundaries
1. **Virtual Waiting Room (Edge Admission Gate):** Issues signed short-lived queue tokens at the CDN/edge to cap active checkout concurrency entering the venue shard (e.g., $\le 2{,}000$ active buyers per event simultaneously), absorbing the $2 \times 10^6$ thundering herd before it hits database locks.
2. **Seat Map Read Projection (Derived View — Non-Authoritative):** CDN + Redis cache holding a compact bitset/status map per event, refreshed every 1–2 seconds via CDC from the authoritative store. Explicitly tolerant of minor staleness because the claim gate arbitrates truth.
3. **Authoritative Allocation Service (Archetype IV):** Partitioned by `event_id` (co-locating all 50,000 seats of one concert on one strongly consistent primary shard so multi-seat atomic holds like "4 adjacent seats" require zero distributed 2PC).
   - Atomic hold query:
     `UPDATE seats SET status = 'HELD', hold_id = $1, fencing_token = fencing_token + 1, expires_at = NOW() + INTERVAL '8 minutes' WHERE event_id = $2 AND seat_id = ANY($3) AND (status = 'AVAILABLE' OR (status = 'HELD' AND expires_at < NOW())) RETURNING seat_id, fencing_token`
   - Verify `returned_count == requested_count`; otherwise roll back the transaction atomically (no partial 3-of-4 seat holds).
4. **Checkout Saga Orchestrator (Archetype VII):** Drives external payment capture with deterministic `idempotency_key = hold_id`, then issues conditional confirmation (`WHERE hold_id = $1 AND status = 'HELD' AND expires_at >= NOW()`).

### Step 7 — Capacity Sizing & Technology Selection
- **Event State Size:** $50{,}000\text{ seats} \times 200\text{ B} \approx 10\text{ MB}$ per stadium event—entire hot venue fits inside PostgreSQL shared buffers (RAM).
- **Concurrency:** With waiting-room admission capping active claim traffic to $2{,}000\text{ writes/s}$ per event shard, a single primary PostgreSQL instance with synchronous standby easily handles atomic conditional updates without lock convoy collapse.

### Step 8 — Reverse Failure & Operational Analysis
- **Late Payment Capture After Hold Expiry:** User clicks "Pay" at `t = 479s`; card processor takes 5 seconds and settles at `t = 484s`, 4 seconds after the 480s hold expired and another buyer claimed the seat. *Mitigation:* Confirmation `UPDATE` fails (`0 rows updated`) because `hold_id` no longer matches; the **Archetype VII** Saga transitions to compensating state and issues an idempotent refund automatically—preserving the zero-double-booking invariant deterministically.
- **Ambiguous Payment Gateway Timeout:** Network drops after `Stripe.charge(idempotency_key=hold_id)`. *Mitigation:* Saga polls/retries with the identical `idempotency_key` until definitive `SUCCEEDED` or `FAILED` before deciding confirm vs. release.
- **Stale Seat Map Cache Causing Repeated 409s:** During hot drops, users click already-held seats. *Mitigation:* Publish delta seat-status changes over **Archetype V** SSE/WebSocket channels for active waiting-room buyers, and return alternative adjacent seat recommendations on `409 Conflict`.

### Step 9 — Staff-Level Architectural Judgment
- **Co-Location Key Choice:** Sharding by `event_id` (not `seat_id`) eliminates distributed transactions for multi-seat group bookings while scaling horizontally across thousands of concurrent events.
- **Evolution:** Launch on a single PostgreSQL instance + edge rate limiting; add the edge virtual waiting room and SSE seat-map projections only when single-event drop bursts exceed $\approx 5{,}000$ concurrent buyers.

---

## 17.2. Case Study D: Idempotent Distributed Payment Ledger

### Step 1 — Problem Interpretation
- **Actors:** Merchants initiating charges/refunds; card networks and banks settling funds asynchronously; finance auditors verifying double-entry balance reconciliation.
- **Core Paths:** (1) Create payment intent & authorize funds, (2) record immutable double-entry ledger postings, (3) execute asynchronous settlement and reconciliation.

### Step 2 — Requirements & Constraints
- **Correctness Invariants:**
  1. **Zero Sum Double-Entry Conservation:** Every ledger transaction sums strictly to zero ($\sum \text{debits} = \sum \text{credits}$) in the same currency.
  2. **Exactly-Once Financial Effect:** Retrying a payment API call 10 times across network timeouts must result in at most one charge and one ledger journal entry.
  3. **Immutability:** Posted ledger entries are never updated or deleted; corrections execute strictly as offsetting reversing entries.

### Step 3 & Step 4 — Domain Classification & Archetype Nomination
- **Dominant Domains:** Domain III (Transactional State & Coordination) + Domain IV (Durable Execution).
- **Composed Archetypes:** **Archetype VI** (Partitioned & Replicated State — strongly consistent ledger) + **Archetype VII** (Durable Workflow for external card-network execution + Transactional Outbox) + **Archetype III** (Derived Balance & Reconciliation Views).

### Step 5 — First-Principles Derivation & Start-Simply Gate
- *Why mutable `UPDATE accounts SET balance = balance - 100` alone is dangerous:* Updating balances in place loses audit provenance and causes hot-row lock contention on high-volume merchant settlement accounts (e.g., a marketplace platform account receiving 5,000 credits/sec).
- *Derived Mechanism:* Append-only double-entry `journal_entries` + `ledger_lines` table with unique `(merchant_id, idempotency_key)` guard, paired with atomic optimistic/serializable balance updates for customer wallets and asynchronous micro-batched rollup buckets for hot merchant/platform house accounts.

### Step 6 — Architectural Composition & Seam Boundaries
1. **Idempotency Gate:** Every mutating API request requires a client-generated `Idempotency-Key`. The gateway acquires an atomic lock/record `(key, request_hash, status='IN_PROGRESS')` inside the ledger DB before calling external processors; concurrent duplicate calls receive `409 Retry-Later`, while completed duplicate calls return the cached serialized response.
2. **Double-Entry Ledger Store (Archetype VI):** Strongly consistent relational / NewSQL cluster (PostgreSQL or Spanner/CockroachDB) enforcing `CHECK (sum_debits == sum_credits)` atomically per journal transaction alongside a **Transactional Outbox** row for downstream webhooks and settlement pipelines.
3. **External PSP Workflow Engine (Archetype VII):** Orchestrates `AUTHORIZE -> CAPTURE -> SETTLE` state transitions with external card networks, ensuring every external call records its intent *before* network dispatch so post-crash recovery queries the PSP status before retrying.

### Step 7 — Capacity Sizing & Technology Selection
- **Throughput:** $2{,}000$ payment authorizations/sec $\times 4$ ledger lines/tx $= 8{,}000$ append-only inserts/sec ($\approx 4\text{ MB/s}$—well within a vertically scaled multi-AZ PostgreSQL primary or a 3-node Spanner/CockroachDB cluster).
- **Hot House Account Mitigation:** Partition the platform fee account into $N = 64$ logical sub-accounts (`platform_fees_00..63`) hashed by `tx_id`, summing across all 64 buckets during balance reads (**Archetype IV** bucketized counter technique).

### Step 8 — Reverse Failure & Operational Analysis
- **Crash Between PSP Charge and Local Commit:** The worker charges the card successfully, then OOM-kills before recording `CAPTURED` in the ledger. *Mitigation:* Write an explicit `ATTEMPTING_CAPTURE` state *before* invoking the PSP; on restart, the durable workflow reconciler queries the PSP by `payment_intent_id` to resolve the ambiguous outcome before emitting a ledger entry or retry.
- **Idempotency Key Payload Mismatch:** A buggy client reuses an old `Idempotency-Key` with a different amount ($50 instead of $10). *Mitigation:* Store `SHA-256(canonical_request_body)` alongside the key and reject mismatches with HTTP `422 Unprocessable Entity`.
- **Reconciliation Drift Against Bank Settlement Files:** End-of-day bank settlement files (T+1) disagree with internal ledger state due to unnotified chargebacks or silent PSP drops. *Mitigation:* Nightly deterministic batch diff (**Archetype XIII**) comparing bank settlement records against internal journal entries and raising automatic discrepancy tickets.

### Step 9 — Staff-Level Architectural Judgment
- **Consistency Over Latency:** For financial ledgers, synchronous multi-AZ replication (zero RPO) and serializable double-entry integrity strictly outweigh saving 15 ms of write latency.
- **Compliance & Governance:** Immutable append-only journal tables paired with cryptographic hash chains or tamper-evident audit logs satisfy SOX/PCI auditability by construction rather than bolted-on reporting scripts.
