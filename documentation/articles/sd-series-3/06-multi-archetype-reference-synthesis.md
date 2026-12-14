# Chapter 20. Multi-Archetype Reference Architectures Synthesis

**Status:** Established Synthesis (Version 1.0)  
**Scope:** Cross-system synthesis comparing seven industrial reference architectures by dominant archetype, critical seams, capacity bottleneck, and disqualifying failure modes.

---

## 20.1. Seven Industrial Reference Architectures Compared

No production system is a single archetype. The table below distills seven canonical multi-archetype systems into their governing structures, highlighting the single seam where naive designs most frequently break:

| Reference System | Dominant Archetype(s) | Supporting Composed Archetypes | Critical Cross-Archetype Seam | Disqualifying Failure Mode |
| :--- | :--- | :--- | :--- | :--- |
| **YouTube** (Media Publishing & Streaming) | **I** (Large Object Storage & CDN) | **VII** (Transcode DAG), **III** (View Counters), **X** (Video Search), **II** (Telemetry Log) | `CompleteUpload` manifest commit $\rightarrow$ async transcoding DAG trigger | Routing raw video bytes through app servers or publishing playable metadata before segments exist |
| **Uber** (Ride-Hailing Dispatch) | **IX** (Geospatial) + **IV** (Contended Allocation) | **II** (GPS Log), **VI** (Trip State), **VII** (Trip Saga), **XIII** (Surge Batch) | Stale spatial candidates (IX) $\rightarrow$ linearizable conditional driver claim (IV) | Treating the spatial index as authoritative, allowing two riders to be assigned the same driver |
| **LinkedIn** (Professional Graph & Feed) | **XI** (Graph Traversal) + **V** (Fan-Out) | **X** (Search), **III** (Derived Views), **II** (Event Log), **XIII** (Offline ML) | Authoritative edge writes (XI/VI) $\rightarrow$ async search & feed projection visibility | Unbounded 3-hop supernode traversal or synchronous fan-out-on-write for $10^7$-follower accounts |
| **Ticketmaster** (Flash-Sale Reservations) | **IV** (Contended Allocation) | **VII** (Payment/Refund Saga), **V** (Seat Map Projection), Edge Waiting Room | Short-lived DB seat hold (IV) $\rightarrow$ slow external payment capture (VII) | Holding relational row locks open across external payment RPCs or failing to refund late post-expiry captures |
| **Google Drive** (Cloud File Sync) | **I** (CAS Object Storage) + **XIV** (Hierarchical Namespace) | **VI** (Partitioned Metadata), **V** (Sync Notifications), **X** (Document Search) | Content-defined CAS chunk upload (I) $\rightarrow$ cycle-safe atomic tree move (XIV) | Snapshot-isolation cross-move cycle (`X <-> Y`) or cross-tenant CAS deduplication hash oracle leak |
| **Kubernetes / Borg** (Cluster Control Plane) | **XII** (Scheduling & Placement) | **VI** (Raft/etcd State), **VII** (Reconciliation Controllers), **IV** (Leader/Placement Fencing) | Scheduler placement commit (XII) $\rightarrow$ partitioned worker execution (sink fencing) | Accepting storage mutations from a partitioned worker whose placement lease expired |
| **Observability Platform** (Logs & Metrics) | **II** (High-Write Ingestion) + **I** (Compressed Chunks) | **III** (Rollup Alerts), **X** (Label/Chunk Index), **XIII** (Cold Analytics) | Unbounded tenant burst ingress (II) $\rightarrow$ immutable compressed chunk flush (I) | Indexing unbounded high-cardinality labels (e.g., `request_id`) in memory or allowing one tenant to starve others |

---

## 20.2. Recurring Cross-System Architectural Laws

Synthesizing all seven reference architectures reveals five invariant design laws that transfer across every Staff-level system design problem:

1. **Isolate Authoritative Truth From Rebuildable Projections:** In every composite system (Uber, Ticketmaster, LinkedIn, Drive, Observability), fast read models are explicitly permitted to lag by seconds because every state mutation passes through a narrow, strongly consistent authoritative boundary.
2. **Co-Locate Entities Around Atomic Transaction Boundaries:** Partitioning Ticketmaster by `event_id`, Google Drive by `namespace_id`, and Uber dispatch by metropolitan cell keeps the most frequent multi-entity invariants single-shard ACID—eliminating cross-shard distributed 2PC from the hot path.
3. **Never Hold Locks Across Untrusted Network Boundaries:** Separate fast local state reservations (sub-5 ms CAS holds) from slow external side effects (payment gateways, transcoding, webhooks) using **Archetype VII** Sagas and deterministic idempotency keys.
4. **Enforce Authority at the Destination, Not Just the Issuer:** Leases in schedulers, room coordinators, and allocation engines cannot prevent stale zombie writes alone; monotonic fencing epochs validated by the storage sink close the safety proof.
5. **Shape Bursts at the Edge Before They Reach Stateful Cores:** Virtual waiting rooms (Ticketmaster), per-tenant token buckets (Observability), and staggered drain/jittered reconnects (Docs) protect stateful databases and coordinators from thundering-herd collapse.
