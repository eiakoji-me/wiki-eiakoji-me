# 03. Control Plane vs. Functional Core, State & Operational Planes

Inside the System Boundary, separating perimeter interfaces from business execution is necessary but insufficient. Production systems repeatedly fail when low-frequency administrative changes share fate with high-frequency request execution, when caches are mistaken for ground truth, or when operational telemetry pipelines exert backpressure on user transactions. The middle and lower tiers of the workload-agnostic reference template isolate these failure domains explicitly.

---

## 1. Control Plane vs. Functional Core / Data Plane

Separating **Configure & Manage** from **Process & Execute** is one of the highest-leverage reliability invariants in distributed systems.

| Property | Control Plane (Configure & Manage) | Functional Core / Data Plane (Process & Execute) |
| :--- | :--- | :--- |
| **Core Responsibilities** | Configuration, Policies (routing, quotas, access rules, feature flags), Lifecycle (provisioning, rollouts, draining), Administration | Business Services, Domain Subsystems, Processing Workers, Workflow Execution |
| **Traffic Profile** | Low QPS, human/operator or CI/CD initiated, complex validation workflows | High QPS, latency-sensitive or high-throughput continuous execution |
| **Consistency Requirement** | Strong consistency, strict schema validation, full audit trail | Tuned per invariant (linearizable on contended claims, bounded staleness on read projections) |
| **Failure Mode Under Partition** | **Fail closed** for new administrative mutations to prevent invalid configuration | **Static stability**: continue serving existing workloads using cached, versioned last-known-good snapshots |

### The Static-Stability Contract Between Planes
The bidirectional arrow between the Control Plane and the Functional Core / Data Plane is **asynchronous and versioned**, never a synchronous hot-path dependency:

1. **Control → Data (Policy & Config Distribution):** The Control Plane validates a configuration or policy change, persists it to its authoritative configuration store with a monotonically increasing version, and publishes immutable snapshots (or Control Bus messages) that Data Plane nodes pull or stream into local memory.
2. **Data → Control (Health & State Reporting):** Data Plane nodes report heartbeats, active config versions, and lifecycle readiness back to the Control Plane out-of-band.
3. **Hard Invariant:** No Data Plane request path may issue a synchronous RPC to the Control Plane database to authorize a request, resolve a routing rule, or read a feature flag. If the Control Plane suffers a complete outage, the Data Plane continues processing traffic cleanly on its last-known-good snapshot while operators recover the Control Plane without user-facing downtime.

---

## 2. Data & State Management

State is not homogeneous. Grouping every persistence engine into a single "Database" box blurs the boundary between authoritative truth and disposable performance structures. The template partitions Data & State Management into five distinct roles:

- **Configuration Stores:** Authoritative storage for Control Plane state (tenant metadata, routing tables, policy rules, consensus-backed coordination state). Low volume, strongly consistent, versioned.
- **Transactional Databases:** Authoritative system-of-record storage for core domain entities and ledgers (ACID relational or strongly consistent distributed transactional stores). Ground truth lives here.
- **Caches:** Ephemeral, low-latency memory tiers accelerating hot reads and absorbing read skew. **Invariant:** A cache is never authoritative; flushing an entire cache cluster may degrade latency but must never lose committed business state.
- **Object Storage:** Immutable, high-durability storage for large binary artifacts, media segments, workflow checkpoints, audit archives, and raw analytical data lakes.
- **Indexes:** Specialized, rebuildable retrieval projections—inverted full-text indexes, geospatial grids (S2/H3), graph adjacency structures, and vector ANN indexes—continuously synchronized from authoritative stores via CDC or event logs.

---

## 3. Infrastructure Foundation

Beneath Data & State Management sits the **Infrastructure Foundation**: Compute (VMs, containers, serverless workers), Networking (VPCs, private service meshes, egress NAT/proxies, load-balancing fabric), Storage (NVMe block volumes, distributed filesystems, replicated object backends), and Runtime environments spanning Cloud, On-Premises, or Hybrid topologies.

Two structural rules connect Infrastructure Foundation to upper layers:
- **Blast-Radius Cellularization:** Partition compute, state shards, and queues into isolated fault domains (availability zones, cells, or tenant shards) so a localized infrastructure failure cannot cascade globally.
- **Network-Tier Isolation:** Enforce private routing between Boundary Interfaces, Functional Core, Data & State Management, and Control Plane; restrict outbound internet egress solely to audited M2M Egress proxies.

---

## 4. Observability & Operations vs. Analytics & Insights

Both planes consume data emitted by the running system, yet they serve fundamentally different consumers, latency windows, and reliability budgets:

### 4.1 Observability & Operations
- **Artifacts:** Metrics (SLIs, saturation, queue depth), structured Logs, distributed Traces (propagating `trace_id` and `correlation_id` across Edge, HMI, M2M, and Coordination), Alerts, and SLO error budgets.
- **Operational Constraint:** Telemetry emission must be asynchronous and non-blocking (bounded local buffers, drop-on-overflow rather than blocking Data Plane threads). High-cardinality labels (raw user IDs or unbounded request URLs) must be scrubbed from metrics and reserved for structured logs and sampled traces.

### 4.2 Analytics & Insights
- **Artifacts:** Batch and streaming Data Processing, operational and executive Reporting, and Business Intelligence (BI) warehouses.
- **Operational Constraint:** Analytical queries perform full-table scans, multi-way joins, and historical aggregations. They must consume decoupled change streams (CDC/Outbox event feeds or immutable object-storage snapshots) rather than running directly against primary OLTP transactional databases.

---

## 5. Cross-Cutting Concerns

Spanning every layer—from Edge admission down to Infrastructure and Analytics—are eight non-negotiable Cross-Cutting Concerns:

1. **Security:** Zero-trust authentication/authorization across every trust boundary, encryption in transit and at rest, least-privilege IAM, and secret custody.
2. **Reliability:** Fault isolation, timeouts, bounded retries with jitter, circuit breakers, idempotency, and static stability.
3. **Scalability:** Horizontal statelessness at the Edge and HMI, explicit shard keys in State Management, and partition-aware worker scaling.
4. **Performance:** End-to-end tail-latency (p95/p99) budgets allocated explicitly across Edge, Boundary, Functional Core, and State hops.
5. **Consistency:** Explicit declaration of which seams require linearizability or serializability versus bounded eventual consistency.
6. **Governance:** Schema registries, audit logging, data lineage, retention policies, and policy-as-code enforcement.
7. **Maintainability:** Versioned contracts, explicit Domain Subsystem ownership, and clean separation of domain logic from vendor adapters.
8. **Cost (FinOps):** Unit-economics visibility per plane (compute utilization, cross-AZ/internet egress, storage tiering, observability ingestion volume).

---

## 6. Bidirectional Reverse Failure Audit: Plane & State Boundaries

1. **Failure Mode — Control Plane Outage Collapsing Data Plane Traffic:** Every API request synchronously queries a central configuration service to check tenant flags. A bad Control Plane deployment takes down the configuration service and causes 100% Data Plane outage within seconds.
   - *Structural Mitigation:* Enforce asynchronous snapshot distribution and local in-memory policy caching on Data Plane nodes; verify static stability via game-day tests that block Control Plane connectivity while load-testing the Data Plane.
2. **Failure Mode — Synchronous Logging Exhausting Data Plane Threads:** The centralized log aggregator slows down during an incident; application workers block waiting on TCP log writes, turning a minor telemetry outage into a full customer-facing outage.
   - *Structural Mitigation:* Emit telemetry via local non-blocking agents or bounded ring buffers that shed telemetry under backpressure instead of stalling request threads.
3. **Failure Mode — BI Queries Locking OLTP Tables:** An ad-hoc reporting query runs an unindexed scan over the authoritative shipment or ledger database during peak traffic, exhausting buffer pool RAM and IOPS.
   - *Structural Mitigation:* Feed Analytics & Insights exclusively via CDC/event-log sinks into dedicated analytical storage or isolated read replicas.
