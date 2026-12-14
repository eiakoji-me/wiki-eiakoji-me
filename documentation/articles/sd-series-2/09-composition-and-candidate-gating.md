# Chapter 14. Archetype Selection and Composition

**Status:** Established Synthesis (Version 1.0)  
**Scope:** Selecting dominant archetypes, enforcing cross-archetype boundaries, preventing over-engineering, and formal verdicts on all 17 candidate extensions.

---

## 14.1. Identifying the Dominant Archetype

Industrial systems rarely map cleanly to a single archetype, yet almost every system has **one dominant architectural constraint** whose failure mode breaks the entire product. Identifying the dominant archetype first prevents wasted engineering effort on secondary subsystems.

| System Prompt | Dominant Archetype | Why It Governs the Design | Secondary Composed Archetypes |
| :--- | :--- | :--- | :--- |
| **Concert Ticket Booking (Ticketmaster)** | **Archetype IV** (Contended Resource Allocation) | Double-selling a seat is an unrecoverable business failure under extreme flash-sale hot-key contention. | Archetype VII (payment saga), Archetype V (waitlist/availability fan-out) |
| **Video Publishing & Streaming (YouTube)** | **Archetype I** (Large Object Storage & Distribution) | Petabyte-scale immutable media egress dominates cost and bandwidth; control/data plane separation is mandatory. | Archetype VII (transcoding DAG), Archetype III (view counters), Archetype X (video search) |
| **Collaborative Document Editor (Google Docs)** | **Archetype VIII** (Real-Time Synchronization) | Concurrent sub-50 ms edits over WAN links must converge deterministically without locking the editor. | Archetype VI (revision log), Archetype XIV (Drive folder hierarchy), Archetype I (embedded assets) |
| **Ride-Hailing Dispatch (Uber)** | **Archetype IX** (Geospatial Indexing) + **Archetype IV** (Contended Allocation) | Discovery must narrow millions of drivers spatially in milliseconds; dispatch must guarantee single-rider exclusivity. | Archetype II (GPS log), Archetype VI (trip state), Archetype VII (trip saga) |
| **Social Media Feed & Professional Graph (LinkedIn)** | **Archetype XI** (Graph Traversal) + **Archetype V** (Fan-Out) | Power-law celebrity degree skew breaks naive push or pull; 2nd-degree filters require bounded graph lookups. | Archetype X (people/post search), Archetype III (engagement counters) |
| **Cluster Orchestrator (Kubernetes / Borg)** | **Archetype XII** (Scheduling & Placement) | Hard capacity, affinity, and commit authority must hold under continuous node churn and concurrent controllers. | Archetype VI (etcd state store), Archetype VII (reconciliation loops), Archetype IV (leader leases) |

---

## 14.2. Enforcing Cross-Archetype Ownership and Consistency Boundaries

When composing multiple archetypes, architectural failures occur almost exclusively **at the seams between archetypes**, not inside individual components. Four seam rules prevent systemic corruption:

1. **Authoritative vs. Derived Seam (Archetypes I / VI / XIV $\longrightarrow$ III / IX / X / XI):**
   - Authoritative stores own ground truth and enforce durability/exclusivity invariants.
   - Derived retrieval/aggregation tiers may lag or become temporarily inconsistent; they must never be promoted to the write authority.
   - *Concrete example:* In ride-hailing, the geospatial index (**Archetype IX**) can safely serve 5-second-stale driver locations to propose candidates, because the allocation gate (**Archetype IV**) performs an authoritative conditional claim before confirming the ride.
2. **Lease Authority vs. Storage Sink Seam (Archetypes IV / VIII / XII $\longrightarrow$ I / VI):**
   - Any subsystem issuing leases (lock manager, scheduler, room coordinator) cannot guarantee exclusivity on its own due to GC pauses and asymmetric partitions.
   - Every protected storage sink must validate the caller's monotonic fencing token before committing mutations.
3. **Synchronous Request vs. Asynchronous Durability Seam (Archetypes IV / VI $\longrightarrow$ II / VII):**
   - Mutating local authoritative state and publishing an event to a message log must execute atomically via a Transactional Outbox or WAL-based CDC—never as two independent network calls.
4. **Control Plane vs. Data Plane Seam (Archetypes I / XII / XIII):**
   - Metadata coordinators must never sit inline on bulk byte transfers, shuffle streams, or edge media egress.

---

## 14.3. Avoiding Unnecessary Architectural Complexity ("Start Simply")

Every archetype introduces operational overhead (replication lag, rebalancing, schema migration, partial failure debugging). Use the **Start-Simply Baseline Table** as a gate before adopting distributed infrastructure:

| Archetype | Simpler Starting Baseline | Measured Trigger That Justifies Full Archetype |
| :--- | :--- | :--- |
| **I. Large Object Storage** | Managed S3/GCS with presigned URLs + relational metadata table | Custom chunking/CAS only when delta-sync bandwidth or multi-GB resumability dominates |
| **II. High-Write Ingestion** | Batched relational inserts or managed queue (SQS/Pub/Sub) | Sustained writes $> 10^4\text{ events/s}$, multi-consumer replay, or severe burst decoupling |
| **III. Aggregation & Views** | Periodic SQL rollups or database materialized views | Sub-second freshness over $>10^5\text{ events/s}$ or raw scans breaking OLTP SLOs |
| **IV. Contended Allocation** | Single ACID database `UPDATE ... WHERE status = 'AVAILABLE'` | Single-row lock saturation under flash-sale bursts or multi-service fenced leases |
| **V. Fan-Out** | Indexed SQL query (`WHERE author_id IN (...)`) | Power-law celebrity skew ($>10^5$ followers) or p99 read merge latency breaching SLA |
| **VI. Partitioned State** | Vertically scaled primary DB + synchronous standby + read replicas | Working set or write IOPS exceeds largest single-node hardware, or multi-region writes required |
| **VII. Durable Workflow** | Relational `jobs` table with status state machine + `SKIP LOCKED` | Long-running multi-service Sagas requiring deterministic replay, versioning, and timers |
| **VIII. Real-Time Sync** | HTTP `ETag` / optimistic version check with conflict resolution | Sub-100 ms concurrent multi-user character/object editing or offline-first merge |
| **IX. Geospatial** | PostGIS `GiST` index or Redis `GEO` | High-frequency moving telemetry ($>10^4\text{ GPS pings/s}$) or live road-graph ETA routing |
| **X. Search** | PostgreSQL `tsvector` + GIN (`pgvector` for modest embeddings) | Multi-million document corpora, custom BM25/hybrid RRF ranking, or faceted aggregations |
| **XI. Graph Traversal** | Relational edge table with bidirectional composite indexes | $k \ge 3$-hop interactive traversals or supernode degree skew saturating SQL joins |
| **XII. Scheduling** | Managed container orchestrator or `SKIP LOCKED` worker pool | Multi-dimensional GPU/CPU bin-packing, gang scheduling, or custom multi-tenant DRF |
| **XIII. Distributed Compute** | Single-node DuckDB / Polars / PostgreSQL analytical instance | Datasets exceeding single-machine SSD/RAM ($>1\text{ TB}$) or multi-hour parallel ETL DAGs |
| **XIV. Hierarchical Namespace** | Single-shard relational adjacency table partitioned by `tenant_id` | Cross-shard directory trees requiring distributed subtree partitioning and global acyclicity |

---

## 14.4. Archetype Composition Reference Matrix

The matrix below summarizes primary composition synergies and boundary risks across the fourteen established archetypes:

| Upstream / Primary Archetype | Frequently Composed With | Seam Contract & Critical Invariant |
| :--- | :--- | :--- |
| **I. Large Object Storage** | **XIV** (Namespace), **VII** (Transcode Workflow), **XIII** (Data Lake) | Manifest commits only after all chunks durable; GC grace window prevents premature chunk deletion |
| **II. High-Write Ingestion** | **III** (Derived Views), **V** (Fan-Out), **X** (Search Indexing) | At-least-once delivery with partition key ordering; downstream sinks must be idempotent/versioned |
| **III. Aggregation & Views** | **II** (Stream Source), **XIII** (Batch Backfill) | Declared freshness & watermark lateness contract; disposable views rebuildable from source |
| **IV. Contended Allocation** | **IX / X** (Discovery), **VII** (Payment/Fulfillment Saga) | Discovery proposes stale candidates; allocation enforces atomic CAS + fencing; Saga compensates timeouts |
| **V. Fan-Out** | **II** (Publish Log), **XI** (Follower Graph), **VIII** (Live Edge Push) | Pointer-only inboxes; hybrid push/pull threshold bounds amplification; auth/block checks at read hydration |
| **VI. Partitioned State** | **IV** (Allocation), **VII** (Workflow State), **XIV** (Namespace) | Explicit consistency model per read; quorum/consensus prevents split-brain placement |
| **VII. Durable Workflow** | **IV** (Holds), **VI** (History Store), **XII** (Worker Placement) | Transactional outbox eliminates dual-writes; every external activity carries deterministic idempotency key |
| **VIII. Real-Time Sync** | **VI** (Revision Log), **XIV** (Folder Tree), **V** (Viewer Fan-Out) | Fenced single-room coordinator prevents revision fork; separate ephemeral presence from durable op-log |
| **IX. Geospatial** | **II** (GPS Stream), **IV** (Driver Claim), **X** (Geo-Text Search) | Covering guarantees no boundary false negatives; TTL evicts ghost entities |
| **X. Search & Retrieval** | **II** (CDC Stream), **XIII** (Offline Reindex), **IV** (Booking Gate) | External monotonic version guards against out-of-order CDC overwrites |
| **XI. Graph Traversal** | **VI** (Edge Store), **V** (Fan-Out), **XIII** (Graph Analytics) | Strict depth/edge expansion budgets prevent supernode OOM; causal tokens (`Zookie`) prevent stale ACL reads |
| **XII. Scheduling** | **VI** (Cluster State), **VII** (Job Lifecycle), **XIII** (Compute) | Optimistic/CAS placement commit + storage-sink fencing protects against stale worker leases |
| **XIII. Distributed Compute** | **I** (Columnar Lake), **XII** (Cluster Placement), **III** (Backfill) | Atomic two-phase staging manifest commit (Iceberg/Delta) neutralizes speculative retry duplicates |
| **XIV. Hierarchical Namespace** | **I** (Object Blobs), **VI** (Replicated Metadata), **X** (ACL Search) | Serializable ancestor-chain locking prevents concurrent cross-move cycles |

---

## 14.5. Candidate Archetype Gating Verdict Table (All 17 Candidates)

Applying the five-gate evaluation pipeline from Chapter 6.6 across all seventeen candidate extensions yields the following formal catalog dispositions:

| # | Candidate Extension | Domain | Gate Failure / Pass Summary | Formal Disposition |
| :--- | :--- | :--- | :--- | :--- |
| **1** | Distributed Caching & Materialized State | I | Fails Gates 1 & 2 (derived staleness covered by III/VI) | **Retain as Embedded Mechanism** |
| **2** | Storage Indexing & Query Execution | I | Fails Gate 2 (Tier 4 storage-engine internals) | **Retain as Embedded Mechanism** |
| **3** | Change Data Capture & Data Synchronization | II | Fails Gate 2 (ingestion bridge into II/III) | **Retain as Embedded Mechanism** |
| **4** | Data Transformation & Processing Pipelines | II | Fails Gate 1 (covered by II/III streaming and XIII batch) | **Retain as Specialization / Sub-Pattern** |
| **5** | Distributed Consensus & Leader Election | III | Fails Gate 2 (Tier 4 protocol inside VI, II, XII, XIV) | **Retain as Embedded Mechanism** |
| **6** | Distributed Coordination, Leases & Fencing | III | Fails Gate 2 (Tier 4 primitives inside IV, VI, XII) | **Retain as Embedded Mechanism** |
| **7** | **Distributed Rate Limiting & Admission Control** | III | Passes Gates 1, 3, 4; distinct bounded-rate quota invariant | **Candidate for Future Promotion** |
| **8** | Distributed Task Execution & Job Queues | IV | Fails Gate 1 (single-step degenerate case of VII + II) | **Retain as Specialization / Sub-Pattern** |
| **9** | Dependency-Aware Execution & DAG Scheduling | IV | Fails Gate 1 (structural mode of VII and XIII) | **Retain as Specialization / Sub-Pattern** |
| **10** | **Request Routing & Traffic Distribution** | V | Passes Gates 3 & 4; edge overload/routing boundary under audit | **Candidate for Future Promotion** |
| **11** | Service Discovery & Configuration Propagation | V | Fails Gate 1 (composition of VI registry + V watch fan-out) | **Retain as Specialization / Sub-Pattern** |
| **12** | Session Management & Connection Routing | V | Fails Gate 2 (gateway layer inside VIII and V) | **Retain as Embedded Mechanism** |
| **13** | Distributed Query Execution & Federation | VI | Fails Gate 1 (interactive OLAP execution under XIII) | **Retain as Specialization / Sub-Pattern** |
| **14** | Ranking & Retrieval Pipelines | VI | Fails Gate 2 (Tier 6 composition of X + III + XIII) | **Retain as Composition Pattern** |
| **15** | Distributed Graph Analytics | VII | Fails Gate 1 (BSP execution mode of XIII over XI) | **Retain as Specialization / Sub-Pattern** |
| **16** | Recommendation & Decision Computation | VII | Fails Gate 2 (Tier 6 composition of XIII + X + III + V) | **Retain as Composition Pattern** |
| **17** | Optimization & Constraint-Solving Systems | VII | Fails Gate 2 (algorithmic solver embedded in XII / XIII) | **Retain as Embedded Algorithm** |

**Catalog Discipline Conclusion:** Fifteen of the seventeen candidates resolve cleanly as embedded Tier 4 mechanisms, specializations, or Tier 6 compositions without expanding the core taxonomy. Only two candidates—**Distributed Rate Limiting & Admission Control** and **Request Routing & Traffic Distribution**—exhibit candidate-level subsystem boundaries warranting formal Gate 5 failure-audit validation before potential promotion in future editions.
