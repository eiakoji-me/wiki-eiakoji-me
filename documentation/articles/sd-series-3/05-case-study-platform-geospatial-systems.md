# Chapter 19. Worked Case Studies: Computation, Search & Platform Systems

**Status:** Established Worked Solutions (Tier A)  
**Primary Domains:** Domain IV (Execution/Placement), Domain VI (Geospatial/Search), Domain VII (Computation)

This chapter applies the nine-step playbook to two infrastructure and real-world-discovery systems: a global ride-hailing dispatch engine and a multi-tenant distributed job scheduler.

---

## 19.1. Case Study G: Global Ride-Hailing Dispatch & ETA Platform (Uber)

### Step 1 — Problem Interpretation
- **Actors:** Active drivers streaming GPS coordinates continuously; riders requesting pickups and viewing nearby cars + ETAs; dispatch service matching one rider to one driver exclusively.
- **Core Paths:** (1) Continuous driver location ingestion, (2) radial driver discovery + road-network ETA ranking, (3) exclusive driver-rider assignment & trip lifecycle execution.

### Step 2 — Requirements & Constraints
- **Scale:** $2 \times 10^6$ active online drivers pinging GPS every 4 seconds ($5 \times 10^5$ location writes/sec); $5 \times 10^4$ ride requests/sec globally at peak commute hours.
- **Latency & Freshness:** Driver location index freshness $\le 8\text{ s}$; match proposal p99 $< 1\text{ s}$.
- **Correctness:** Strictly zero double-assigned drivers (`Invariant 1`); discovery queries must never miss nearby drivers across spatial grid boundaries (`Invariant 2`); interrupted trips must complete or cancel with deterministic payment/refund reconciliation (`Invariant 3`).

### Step 3 & Step 4 — Domain Classification & Archetype Nomination
- **Dominant Domains:** Domain VI (Geospatial Discovery) + Domain III (Contended Allocation).
- **Composed Archetypes:** **Archetype IX** (Geospatial Indexing & Routing) + **Archetype IV** (Contended Resource Allocation) + **Archetype II** (High-Write Location Ingestion Log) + **Archetype VII** (Durable Trip Workflow Saga) + **Archetype XIII** (Offline Surge & Incentive Batch Analytics).

### Step 5 — First-Principles Derivation & Start-Simply Gate
- *Why combining discovery and locking in one database fails:* Updating $5 \times 10^5$ rows/sec inside a transactional spatial R-tree destroys disk IOPS and lock concurrency.
- *Derived Seam:* Decouple **ephemeral in-memory spatial discovery** (Archetype IX, tolerating 4–8s staleness) from **linearizable driver-claim allocation** (Archetype IV, enforcing strict exclusivity with fencing tokens and short offer leases).

### Step 6 — Architectural Composition & Seam Boundaries
1. **Location Ingestion & Telemetry Bus (Archetype II):** Mobile edge gateways ingest driver WebSocket/gRPC GPS pings into a regionally partitioned commit log (`key = driver_id`), fanning out asynchronously to both the in-memory spatial index and cold object storage for batch surge pricing (**Archetype XIII**).
2. **In-Memory Geospatial Index Fleet (Archetype IX):** Sharded by metropolitan region / coarse H3 parent cell. Maps `h3_cell_res8 -> Set<driver_id, lat, lng, status, last_ping_ts>` with a 20-second heartbeat TTL evicting offline drivers automatically.
3. **Filter-and-Refine Dispatch Ranker (Archetype IX):** Given rider `(lat, lng)`, computes an H3 $k$-ring covering guaranteeing full enclosure of a 3 km radius, extracts top-30 available candidate drivers, and ranks the top-5 using a **Customizable Route Planning (CRP)** road-graph ETA matrix (eliminating straight-line river/highway distortions).
4. **Authoritative Allocation Gate (Archetype IV):** Attempts an atomic conditional claim (`AVAILABLE -> OFFERED(trip_id, offer_expires_at, fencing_token)`) on the highest-ranked driver in the regional trip state store (**Archetype VI**). If the driver is already claimed or rejects/times out after 15 seconds, the dispatcher advances immediately to candidate #2.
5. **Durable Trip Workflow (Archetype VII):** Once accepted, executes `EN_ROUTE -> ARRIVED -> IN_PROGRESS -> COMPLETED -> PAYMENT_CAPTURED` as a crash-recoverable Saga with deterministic payment idempotency keys.

### Step 7 — Capacity Sizing & Technology Selection
- **Spatial RAM Footprint:** $2 \times 10^6\text{ drivers} \times 128\text{ B/entry} \approx 256\text{ MB}$ total active position state—the entire global active driver fleet fits comfortably in DRAM of a handful of regional shard pairs (replicated per metro region for fault isolation).
- **Location Write Load:** $5 \times 10^5\text{ pings/s}$ across 20 metropolitan shard clusters $= 25{,}000\text{ in-memory hash/cell updates/s}$ per regional cluster—well within single-digit millisecond latency.

### Step 8 — Reverse Failure & Operational Analysis
- **Race Condition Between Two Simultaneous Riders:** Both riders query the spatial index at `t = 0` and see `driver_77` as candidate #1. *Mitigation:* Spatial discovery is non-authoritative; both dispatchers race at **Archetype IV**'s atomic CAS (`WHERE driver_id = 77 AND status = 'AVAILABLE'`). Exactly one succeeds; the loser receives `0 rows updated` and seamlessly claims candidate #2 within 10 ms.
- **Ghost Driver Entering a Tunnel:** Driver loses LTE signal; GPS stops arriving. *Mitigation:* 20-second heartbeat TTL automatically removes `driver_77` from the H3 candidate pool, and any in-flight offer times out cleanly in 15 seconds.
- **Regional Metro Outage Isolation:** Never route San Francisco dispatch through a global centralized lock store; isolate each metropolitan region as an independent cellular fault domain (**cell-based architecture**) so a failure in one city cannot cascade globally.

### Step 9 — Staff-Level Architectural Judgment
- **Start Simply:** Launch a single city on PostGIS or Redis `GEO` + a single PostgreSQL `drivers`/`trips` database; extract the regional H3 in-memory fleet and CRP routing engine only once ping throughput crosses $\approx 10^4\text{ writes/s}$ or road-ETA accuracy dominates conversion.
- **Seam Discipline:** Keeping spatial discovery rebuildable from live GPS streams means losing an entire spatial index shard recovers automatically within 8 seconds (two ping intervals) with zero data loss.

---

## 19.2. Case Study H: Multi-Tenant Cluster Job Scheduler (Kubernetes / Borg / Batch ML)

### Step 1 — Problem Interpretation
- **Actors:** Platform tenants submitting latency-sensitive long-running services and multi-GPU batch training jobs; cluster worker nodes reporting available CPU/RAM/GPU capacity and task health.
- **Core Paths:** (1) Submit job specification with resource requests & anti-affinity predicates, (2) place tasks onto feasible worker nodes honoring fairness & priority, (3) recover or preempt tasks upon node failure or high-priority arrival.

### Step 2 — Requirements & Constraints
- **Scale:** $20{,}000$ worker nodes; $2 \times 10^6$ active containers/tasks; burst submission rate of $5{,}000$ short batch tasks/sec alongside strict gang-scheduled 64-GPU training jobs.
- **Correctness:** Never overcommit hard guaranteed memory or violate anti-affinity fault-zone rules (`Invariant 1`); never allow a partitioned zombie worker to commit outputs after its task was rescheduled (`Invariant 2`); prevent GPU gang-scheduling deadlocks (`Invariant 3`).

### Step 3 & Step 4 — Domain Classification & Archetype Nomination
- **Dominant Domain:** Domain IV (Execution & Resource Management).
- **Composed Archetypes:** **Archetype XII** (Scheduling & Resource Placement — dominant) + **Archetype VI** (Consistent Cluster State Store — etcd/Raft) + **Archetype VII** (Reconciliation & Job Lifecycle Controller) + **Archetype IV** (Fencing Epoch Authority).

### Step 5 — First-Principles Derivation & Start-Simply Gate
- *Why a single naive scoring loop stalls at 20,000 nodes:* Evaluating all predicates and scoring functions across 20,000 nodes for 5,000 tasks/sec requires $10^8$ node evaluations/sec.
- *Derived Mechanisms:* Combine **equivalence-class predicate caching**, **bounded random node sampling** (evaluate until $N_{\text{feasible}} = 100$ nodes found, then score those 100), **Dominant Resource Fairness (DRF)** across multi-tenant queues, and **optimistic CAS placement commits** (Omega/Nomad model) with monotonic placement fencing epochs.

### Step 6 — Architectural Composition & Seam Boundaries
1. **Cluster State Store (Archetype VI — Raft/etcd):** Owns canonical desired state (job specs, resource quotas, node capacities, committed bindings with monotonic `resource_version` and `attempt_epoch`).
2. **Multi-Queue Admission & Gang Reservation Layer (Archetype XII):** Enforces multi-tenant DRF quotas and reserves all $M$ GPU slots atomically (with a bounded reservation timeout) before releasing a gang job to placement—eliminating partial-allocation deadlocks.
3. **Scheduler Pool (Archetype XII):** Watches state changes via streaming deltas, filters nodes with hard predicates (capacity, GPU model, fault-zone anti-affinity), scores sampled feasible nodes (bin-packing batch vs. spreading services), and commits bindings via optimistic CAS against the state store.
4. **Node Agents & Storage Sink Fencing:** Node agents enforce cgroup/GPU isolation, emit heartbeats, and pass `attempt_epoch` into every task environment so shared storage/object sinks reject writes from partitioned zombie workers.

### Step 7 — Capacity Sizing & Technology Selection
- **State Watch Bandwidth:** $20{,}000$ nodes sending compact 500 B health leases every 10 seconds $= 2{,}000$ lease renewals/sec ($\approx 1\text{ MB/s}$—isolate node heartbeats into a dedicated lease store or Lease API partition so heartbeat churn never starves scheduling writes).
- **Placement Latency:** Sampling $100\text{--}200$ feasible nodes per task bounds scheduling latency to $\approx 1\text{--}5\text{ ms}$ per task, sustaining thousands of placements/sec across optimistic parallel schedulers.

### Step 8 — Reverse Failure & Operational Analysis
- **Partitioned Zombie Worker Outliving Lease:** Worker Node 42 loses control-plane connectivity for 60 seconds; the controller marks its task `LOST` and schedules Attempt #2 (`epoch = 2`) on Node 88 while Attempt #1 (`epoch = 1`) keeps running on Node 42. *Mitigation:* Output storage/checkpoints validate `epoch >= latest_attempt_epoch`, deterministically dropping stale writes from Node 42.
- **Preemption Cascade Under Cluster Overload:** High-priority pods evict medium-priority pods, which immediately re-enter the queue and trigger further evictions across degraded zones. *Mitigation:* Enforce Pod Disruption Budgets (PDBs), per-minute preemption rate caps, and reserve a dedicated emergency headroom buffer (e.g., 10% capacity).
- **Control-Plane State Store Saturation:** Heavy `LIST` queries from thousands of node agents during cluster restart OOM the consensus store. *Mitigation:* Serve read-heavy watches through an in-memory API-server watch cache backed by the Raft log revision index.

### Step 9 — Staff-Level Architectural Judgment
- **Utilization vs. Tail Latency:** Bin-packing batch jobs tightly onto high-utilization nodes saves millions in GPU/cloud spend, whereas latency-sensitive services must spread across zones with burst headroom. Separate scheduling profiles by workload tier rather than applying one heuristic cluster-wide.
- **Evolution:** Start with managed Kubernetes (`kube-scheduler` + Kueue for gang/DRF batch queues) before ever authoring a custom shared-state scheduler.
