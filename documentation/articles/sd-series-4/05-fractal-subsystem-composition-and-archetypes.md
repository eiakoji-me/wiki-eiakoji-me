# 05. Fractal Subsystem Composition & Archetype I–XIV Placement

A single monolithic box labeled "Functional Core / Data Plane" describes a small startup service cleanly, yet industrial platforms contain dozens of distinct bounded contexts—billing ledgers, search indexes, geospatial dispatchers, notification fan-out pipelines, and media transcoding clusters—each governed by different computational invariants. The workload-agnostic reference template handles this scale without inventing a second visual language because the template is **fractal (scale-invariant)**.

---

## 1. Recursive / Fractal Decomposition Inside the Functional Core

Zooming into any **Domain Subsystem** box inside the Functional Core / Data Plane reveals the exact same reference anatomy at a smaller scope:

1. **Local Design Drivers:** The subsystem's own latency SLOs, durability RPO/RTO, consistency contract, and tenant isolation boundary.
2. **Local Boundary Interfaces (Peer M2M):** Peer Domain Subsystems interact strictly across explicit **System-to-System (M2M)** interfaces—versioned synchronous RPCs for commands or queries, and asynchronous event channels (backed by Transactional Outbox/CDC) for domain facts. Internal triggers inside the subsystem (local compaction, lease sweeps, saga timers) enter its local Execution & Coordination layer.
3. **Local Control vs. Data Plane (When Stateful):** A complex subsystem such as a partitioned search or routing engine separates its own index/shard placement Control Plane from its high-QPS query Data Plane.
4. **Private Data & State Management:** Each Domain Subsystem owns its authoritative storage exclusively. **Hard Composition Rule:** Two Domain Subsystems never read or write the same database table directly. Cross-subsystem visibility is achieved exclusively through APIs or subscribed derived projections.
5. **Local Observability & Cross-Cutting Enforcement:** Every subsystem emits correlated traces, local SLIs, and structured audit events into the shared platform Observability & Operations plane while enforcing mutual authentication at every peer seam.

---

## 2. Plugging Archetypes I–XIV Strictly by Invariant

Series II established fourteen architectural archetypes anchored across Series I's seven root computational domains, each paired with a **Start-Simply baseline gate** so distributed machinery is introduced only when physical bounds falsify simpler designs. Rather than bolting archetypes arbitrarily onto a whiteboard, each archetype plugs into a deterministic region of the workload-agnostic reference template according to the invariant it enforces:

| Template Region / Plane | Anchored Archetypes (Series II) | Core Invariant Enforced at This Layer | Start-Simply Gate Before Adopting |
| :--- | :--- | :--- | :--- |
| **Data & State Management (Authoritative & Blobs)** | **I.** Large Object Storage & Distribution<br>**VI.** Partitioned & Replicated State<br>**XIV.** Hierarchical Namespace & Metadata | Durable erasure-coded binary storage; fault-tolerant sharded state beyond single-node RAM/IOPS; linearizable directory/tree metadata invariants | Single-node relational DB + standard cloud object bucket until single-node IOPS, working-set RAM, or namespace lock contention saturates |
| **Data & State Management (Derived Retrieval Indexes)** | **IX.** Geospatial Indexing & Routing<br>**X.** Search & Information Retrieval<br>**XI.** Graph Relationships & Traversal | Fast candidate discovery over spatial grids (S2/H3), inverted/vector indexes, or CSR graph adjacency—**always rebuildable**, never authoritative | SQL `LIKE`/B-tree/PostGIS queries or recursive CTEs until scan latency or multi-hop fan-out violates p99 bounds |
| **Boundary Interfaces (M2M / HMI Ingestion & Real-Time)** | **II.** High-Write Ingestion & Logs<br>**V.** Fan-Out & Information Distribution<br>**VIII.** Real-Time Synchronization & Collaboration | Sequential append durability decoupling write bursts; bounded read/write amplification across followers; convergent stateful real-time sync (OT/CRDT) | Direct synchronous DB writes, simple polling, or single-instance WebSockets until burst ingestion or fan-out amplification exhausts origin IOPS |
| **Execution & Coordination (Async Orchestration & Placement)** | **VII.** Durable Workflow & Asynchronous Orchestration<br>**XII.** Scheduling & Placement | Externalized Saga/state-machine durability with idempotent compensation; multi-tenant capacity-aware task placement (DRF / optimistic scheduling) | In-process retries or simple cron/queue worker until multi-step external calls require crash-safe compensation or bin-packing contention appears |
| **Functional Core / Data Plane (Linearizable Core & Materialization)** | **III.** Aggregation & Derived Views<br>**IV.** Contended Resource Allocation | Windowed/watermarked stream materialization into read views; strict linearizable CAS + monotonic fencing preventing double-allocation on hot keys | Periodic SQL rollups or single-row ACID transactions until streaming freshness SLAs or distributed cross-node lease fencing is physically required |
| **Analytics & Insights (Offline / Batch Plane)** | **XIII.** Distributed Computation & Analytics | Fault-tolerant DAG shuffles, lineage recovery, and idempotent sink commits over petabyte-scale immutable historical datasets | SQL analytics on an isolated read replica until working datasets exceed single-machine memory/disk or require distributed shuffles |

---

## 3. Connecting Series I, II, III, and IV Into One Unified Workflow

The four-part System Design Learning Series now forms a closed analytical loop:

1. **Classify (Series I):** Map the workload's physical tensions to its dominant and supporting Root Domains (I–VII).
2. **Derive (Series II):** Nominate candidate Architectural Archetypes (I–XIV), prove their invariants from first principles, and enforce the Start-Simply gate.
3. **Execute & Size (Series III):** Drive the 9-Step Playbook from Problem Interpretation through Capacity Sizing, Adversarial Failure Probes, and Staff Judgment.
4. **Place & Trace (Series IV):** Position every initiator, Edge gate, HMI/M2M/Coordination boundary, Control-vs.-Data Plane seam, and recursive Domain Subsystem onto the workload-agnostic reference template—verifying that no execution path violates isolation, static stability, or authoritative ownership.

---

## 4. Bidirectional Reverse Failure Audit: Composition Seams

1. **Failure Mode — Shared-Database Coupling Between Domain Subsystems:** Subsystem B queries Subsystem A's internal transactional tables directly to save one RPC hop. When Subsystem A migrates a schema or shards its table by a different partition key, Subsystem B breaks silently or causes catastrophic lock contention.
   - *Structural Mitigation:* Enforce strict per-subsystem database ownership; expose Subsystem A's facts via a versioned M2M API or a CDC/Transactional Outbox event stream feeding Subsystem B's private derived read store.
2. **Failure Mode — Promoting a Derived Index (Archetypes IX/X/XI) to Authoritative Truth:** A team writes mutations directly into Elasticsearch or an in-memory geospatial grid and treats it as the system of record. A cluster rebalance or node crash permanently drops committed user state.
   - *Structural Mitigation:* Keep authoritative ground truth inside the owning subsystem's Transactional Database (Archetype VI / ACID store) and treat every Retrieval index as a disposable projection rebuildable from the authoritative log.
3. **Failure Mode — Premature Archetype Sprawl Ignoring Start-Simply:** An early-stage subsystem deploys Kafka, Temporal, Elasticsearch, and Redis for a workload handling 20 requests per second, multiplying operational failure modes without physical justification.
   - *Structural Mitigation:* The reference template defines *logical separation of responsibilities*, not mandatory separate clusters. A Start-Simply deployment can host HMI, Functional Core, and an Outbox worker cleanly inside a modular monolith backed by one ACID database while preserving the logical boundaries needed to extract subsystems independently when physical limits demand it.
