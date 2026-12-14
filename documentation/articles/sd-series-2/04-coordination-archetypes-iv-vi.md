# Chapter 9. State, Consistency & Coordination Archetypes

**Status:** Established Archetypes (IV, VI) + Candidate Extensions Boundary Analysis  
**Root Domain:** Domain III — State, Consistency & Coordination

Domain III addresses the hardest invariants in distributed systems: enforcing strict exclusivity over scarce resources (**Archetype IV**) and scaling authoritative mutable state across machines while surviving partial network partitions (**Archetype VI**).

---

## Archetype IV: Contended Resource Allocation

**Status:** Established

### 1. Recurring Problem & Signature
Guaranteeing exclusive ownership or strict inventory bounds when thousands of concurrent actors compete for a finite, indivisible resource (concert seats, hotel rooms, flash-sale inventory, ride-hailing drivers, singleton cron leadership).

- **Recognition Triggers:** Finite scarce inventory, "no double-booking" / "no overselling" hard business invariants, bursty flash-sale contention on identical keys, short-lived reservation holds with expiration.

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** Extreme hot-key write contention (thousands of concurrent requests targeting one SKU or seat ID), short reservation hold periods ($30\text{ s}\text{--}10\text{ min}$), strict linearizability required at the claim boundary.
- **Physical Constraints:** Independent processes experience unbounded scheduling delays (GC pauses, OS paging, network queuing) and lack synchronized physical clocks.

### 3. Correctness Invariants & Guarantees
1. **Mutual Exclusion (No Conflicting Confirmed Claims):** At most one confirmed owner holds a given indivisible unit at any point in logical time.
2. **Non-Negative Inventory Conservation:** $\text{Allocated} + \text{Reserved} + \text{Available} = \text{TotalCapacity}$ holds across all committed states and crash recoveries.
3. **Liveness Under Client Abandonment:** Unconfirmed holds must automatically revert to available capacity when a client crashes or abandons checkout.

### 4. Foundational Principles
- **Optimistic Check-Then-Act Is Broken Under Concurrency:** Reading availability and subsequently writing a reservation in separate steps guarantees overselling; the guard condition and state transition must execute atomically.
- **Destination-Validated Authority (Fencing):** A time-based lease alone cannot guarantee mutual exclusion because a paused client can wake after lease expiry and issue a stale write; the authoritative storage sink must reject any write bearing an obsolete monotonic fencing token.

### 5. Architectural Structure & Responsibility Boundaries
- **Authoritative Allocation Store:** Linearizable datastore owning resource state, inventory counts, hold expiration timestamps, and monotonic fencing epochs.
- **Reservation / Hold Coordinator:** Executes atomic conditional claims (`AVAILABLE -> HELD(lease_id, expires_at, token)`) and transitions confirmed holds (`HELD -> CONFIRMED`) upon payment/workflow completion.
- **Admission / Virtual Waiting Room (Flash-Sale Shield):** Shapes extreme burst traffic ahead of the allocation store so lock contention does not trigger database connection exhaustion.
- **Boundary Separation:** Discovery/search caches (**Archetypes IX / X**) may display stale availability, but allocation authority rests exclusively in the linearizable claim boundary.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Atomic Conditional Compare-And-Swap (CAS):** `UPDATE seats SET status = 'HELD', owner = ?, version = version + 1, expires_at = ? WHERE seat_id = ? AND (status = 'AVAILABLE' OR (status = 'HELD' AND expires_at < NOW()))`.
- **Pessimistic Row Locking (`SELECT ... FOR UPDATE SKIP LOCKED`):** Effective for fungible pool allocation (e.g., claiming any available worker or SKU bucket) without lock-queue convoying.
- **Sub-Sharded Inventory Buckets (Bucketized Counters):** Splits 10,000 units of a hot flash-sale SKU into 100 independent buckets of 100 units each, increasing write concurrency $100\times$ while preserving non-negativity via per-bucket `CHECK (remaining >= 0)` constraints.
- **Leases with Monotonic Fencing Tokens:** Lock/lease manager issues a strictly increasing 64-bit token per acquisition; every downstream storage mutation checks `incoming_token >= last_seen_token`.
- **Two-Phase Reservation & Confirmation:** Decouples short-lived synchronous hold acquisition from slow external side effects (e.g., payment gateway RPCs), preventing external latency from holding database locks open.

### 7. Scaling Behavior & Capacity Limits
- **Single-Row Serialization Wall:** On a single indivisible item (Seat 1A), throughput is fundamentally bounded by single-row lock acquisition latency ($\approx 1{,}000\text{--}5{,}000\text{ tx/s}$). Horizontal sharding spreads *distinct* items across shards, not contention on *one* seat.
- **Lock Convoy Collapse:** Without bounded request queues or admission control, 50,000 concurrent attempts on Seat 1A exhaust connection pools and stall unrelated items on the same shard.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Zombie Writer After GC Pause:** Worker A acquires a 10-second lease (token `33`), pauses for 15 seconds during a stop-the-world GC cycle, while Worker B acquires token `34` and commits state. Worker A wakes and submits a write with token `33`. *Mitigation:* Storage layer enforces `token >= stored_token`, deterministically rejecting Worker A's stale write.
- **Payment Succeeds After Hold Expires:** User submits checkout at `t = 599s`; payment processor responds at `t = 602s` after the 600s seat hold expired and was reallocated to User B. *Mitigation:* Confirm step atomically checks `status = 'HELD' AND hold_id = ?`; on mismatch, **Archetype VII (Durable Workflow)** executes an automatic compensating refund rather than double-booking.
- **Clock Skew Between Replicas:** Relying on application server clocks for `expires_at` allows one node to reclaim an active hold prematurely. *Mitigation:* Evaluate hold expiry exclusively using the authoritative database/leader monotonic clock.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** A single ACID relational database with conditional `UPDATE` statements (`WHERE status = 'AVAILABLE'`) and indexed expiration sweeps. Avoid distributed lock services (Redlock/ZooKeeper) when the resource itself already lives in a transactional database.
- **Strict Prevention vs. Controlled Overbooking:** Airlines and some e-commerce systems intentionally relax strict exclusivity at booking time and handle rare conflicts via business compensation, trading invariant strictness for higher conversion and throughput.

### 10. Composition with Other Archetypes
- Receives candidate sets from **Archetype IX (Geospatial)** (Uber driver candidates) or **Archetype X (Search)** (hotel search results) and acts as the authoritative claim gate.
- Hands confirmed holds to **Archetype VII (Durable Workflow)** for payment capture and compensation.
- Publishes availability updates downstream via **Archetype V (Fan-Out)** to refresh search/UI caches.

### 11. Real-World Applications & Reference Systems
- Ticketmaster seat allocation, Uber driver-rider dispatch matching, Stripe idempotent ledger holds, Google Chubby / etcd lease fencing, e-commerce flash-sale inventory engines.

---

## Archetype VI: Partitioned & Replicated State

**Status:** Established

### 1. Recurring Problem & Signature
Storing and mutating authoritative operational state whose total volume, write throughput, or geographic availability requirements exceed the physical capacity and fault boundary of a single machine.

- **Recognition Triggers:** Dataset exceeds single-node RAM/SSD, write rate saturates one primary node, strict high-availability SLOs require surviving rack/zone/region outages without data loss.

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** Low-latency point reads and writes ($1\text{--}20\text{ ms}$), mixed read/write operational workloads, multi-key transactions within shard boundaries.
- **Physical Constraints:** Network partitions are inevitable (CAP); even without partitions, synchronous cross-zone/cross-region replication imposes irreducible speed-of-light RTT latency (PACELC).

### 3. Correctness Invariants & Guarantees
1. **Explicit Consistency Model:** Every read and write operation declares its guarantee—linearizability, sequential consistency, causal consistency, read-your-writes, or eventual consistency—and enforces it mechanistically.
2. **Placement Authority (No Split-Brain Ownership):** At any logical epoch, exactly one consensus group or routing epoch owns writes for a given partition key range.
3. **Fault-Tolerant Durability:** Committed writes survive the loss of up to $\lfloor (N-1)/2 \rfloor$ replicas in a quorum group.

### 4. Foundational Principles
- **CAP & PACELC:** Under a network partition, a replicated store must choose between rejecting writes (Consistency) or allowing divergent histories (Availability); in normal operation, it chooses between replication Latency and Consistency.
- **Quorum Intersection ($R + W > N$):** In leaderless or quorum systems, overlapping read and write quorums guarantee that at least one node in the read set holds the latest acknowledged version (assuming non-sloppy quorums and stable membership).

### 5. Architectural Structure & Responsibility Boundaries
- **Routing / Metadata Control Plane:** Maintains the partition map (key ranges or hash rings to replica groups), tracks replica health, and coordinates shard splits/merges.
- **Partitioned Storage Nodes (Data Plane):** Host multiple independent replica groups (Raft/Paxos groups or primary-backup shards) over local WAL + B-Tree/LSM engines.
- **Transaction Coordinator (Optional Cross-Shard Layer):** Executes 2PC over replicated shards when multi-partition ACID transactions are required.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Partitioning Strategies:**
  - *Hash Partitioning with Consistent Hashing & Virtual Nodes:* Distributes point lookups uniformly and minimizes key movement ($O(K/N)$) when nodes join/leave; sacrifices efficient range scans.
  - *Range Partitioning with Dynamic Splitting:* Preserves lexicographical locality for range queries; requires active load-based splitting to counter monotonic-key hotspots.
- **Consensus Replication (Raft / Multi-Paxos):** Elects a single leader per shard with term numbers; commits writes once replicated to a strict majority ($\lfloor N/2 \rfloor + 1$); serves linearizable reads via leader read-leases or `ReadIndex` quorum heartbeat.
- **Leaderless Quorum Replication (Dynamo-style):** Any coordinator writes to $W$ of $N$ replicas; relies on read-repair, hinted handoff, and Merkle-tree anti-entropy to converge divergent replicas using version vectors or LWW.
- **Multi-Version Concurrency Control (MVCC):** Maintains timestamped row versions so snapshot readers never block concurrent writers.

### 7. Scaling Behavior & Capacity Limits
- **Cross-Shard Amplification:** Distributed transactions (2PC across Raft groups) multiply latency and lock hold times; architectures must co-locate tightly coupled entities under a shared partition key (entity groups).
- **Rebalancing Storm:** Adding or losing a node triggers terabytes of background shard streaming; unthrottled rebalancing competes with foreground IOPS and induces cascading timeouts.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Split-Brain During Asymmetric Partition:** Two nodes both believe they are shard leader and accept divergent writes. *Mitigation:* Majority quorum commits with term-numbered consensus (Raft/Paxos) ensure at most one partition side can commit; isolated old leaders step down when lease renewals fail.
- **Sloppy Quorum & Phantom Reads:** Under Dynamo-style sloppy quorums + hinted handoff, $R + W > N$ no longer guarantees intersection with the home replicas, breaking strong read-your-writes.
- **Clock Drift Breaking Leader Read Leases:** If a leader relies on a local wall-clock lease to serve reads without a quorum check, a clock slow-down allows it to serve stale reads after a new leader has already been elected. *Mitigation:* Bound clock uncertainty explicitly (TrueTime) or use monotonic hardware clocks with conservative lease margins / `ReadIndex`.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** Vertically scaled primary relational database with synchronous standby replica and read replicas before introducing application-level sharding or distributed NewSQL consensus clusters.
- **Leader-Based Consensus vs. Leaderless Quorums:** Consensus (Spanner, CockroachDB, TiKV) yields strong linearizability and clean transactions at the cost of leader failover latency; leaderless quorums (Cassandra, DynamoDB-classic) maximize write availability during partitions at the cost of conflict resolution complexity.

### 10. Composition with Other Archetypes
- Underpins durable metadata for **Archetype XIV (Namespace)**, workflow state for **Archetype VII (Durable Workflow)**, and authoritative ownership for **Archetype IV (Contended Allocation)**.
- Emits state changes via CDC into **Archetype II (High-Write Ingestion)** to update **Archetype III (Derived Views)** and **Archetype X (Search)**.

### 11. Real-World Applications & Reference Systems
- Google Spanner, CockroachDB, TiKV / TiDB, Amazon DynamoDB, Apache Cassandra, etcd, FoundationDB.

---

## Candidate Extensions Boundary Analysis (Domain III)

### Candidate 5: Distributed Consensus & Leader Election
- **Proposed Scope:** Paxos, Raft, Zab, Viewstamped Replication, leader election protocols.
- **Gate Analysis:** Fails **Gate 2 (Non-Reducibility)**. Consensus is the foundational Tier 4 protocol embedded inside **Archetype VI (Partitioned & Replicated State)** and control planes of **Archetypes II, XII, and XIV**.
- **Verdict:** **Retain as Embedded Mechanism.**

### Candidate 6: Distributed Coordination, Leases & Fencing
- **Proposed Scope:** Time-bounded leases, monotonic epochs, barrier synchronization, configuration locks.
- **Gate Analysis:** Fails **Gate 2 (Non-Reducibility)**. Leases and fencing tokens are core correctness mechanisms inside **Archetype IV (Contended Resource Allocation)**, **Archetype VI**, and **Archetype XII (Scheduling)**.
- **Verdict:** **Retain as Embedded Mechanism.**

### Candidate 7: Distributed Rate Limiting & Admission Control
- **Proposed Scope:** Global/per-tenant quota enforcement (token bucket, sliding window log/counter, adaptive load shedding) protecting downstream services from overload.
- **Gate Analysis:** Passes **Gate 1** (distinct invariant: bounded resource consumption rate under bounded error across distributed gateways), **Gate 3** (local approximate counters + gossip vs. centralized Redis Lua atomic buckets vs. hierarchical quota leasing), and **Gate 4** (universal across API gateways, multi-tenant SaaS, cloud control planes). Warrants evaluation under **Gate 5** before formal catalog expansion.
- **Verdict:** **Candidate for Future Promotion (Archetype XV candidate).**
