# Chapter 8. Data Movement & Transformation Archetypes

**Status:** Established Archetypes (II, III, V) + Candidate Extensions Boundary Analysis  
**Root Domain:** Domain II — Data Movement & Transformation

Domain II governs data in motion: absorbing write bursts faster than downstream stores can index them (**Archetype II**), collapsing unbounded streams into bounded analytical views (**Archetype III**), and amplifying a single published event to millions of subscribers (**Archetype V**).

---

## Archetype II: High-Write Ingestion & Logs

**Status:** Established

### 1. Recurring Problem & Signature
Absorbing sustained, bursty write streams (telemetry, clickstreams, audit logs, IoT sensor pings) at rates that would saturate random-I/O transactional databases, while preserving durability and decoupling producers from heterogeneous downstream consumers.

- **Recognition Triggers:** Append-only event streams, write-dominated ratios ($>80\%$ writes), bursty traffic spikes ($10\times$ nominal load), multiple independent downstream consumers reading at different speeds.

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** High-velocity small-to-medium records ($100\text{ B}\text{--}100\text{ KB}$), sequential writes, sequential tail reads (real-time consumers) plus occasional historical catch-up reads (replay/backfill).
- **Physical Constraints:** Network ingress bandwidth, disk sequential write throughput, and `fsync` latency; downstream consumers cannot be allowed to propagate stalls directly back into synchronous user-facing write paths.

### 3. Correctness Invariants & Guarantees
1. **Durable Acknowledgement Barrier:** An acknowledged record must survive broker process crashes and up to $f$ replica failures under the configured replication factor (`acks=all`, min-ISR).
2. **Partition-Level Total Ordering:** Within a single partition key, consumers observe records in the exact sequence they were committed.
3. **Explicit Delivery Semantics:** At-least-once delivery is the baseline distributed guarantee; exactly-once *effects* require idempotent producers (sequence numbers) paired with idempotent or transactional sinks.

### 4. Foundational Principles
- **Sequential I/O Exploitation:** Appending to segmented log files turns random write workloads into sequential disk operations operating near hardware bandwidth limits.
- **Pull-Based Backpressure:** Consumers track their own offsets and pull batches at their sustainable rate, isolating slow consumers from brokers and fast siblings.
- **Zero-Copy Transfer (`sendfile`):** Brokers stream log segments from OS page cache directly to NIC buffers without user-space memory copies.

### 5. Architectural Structure & Responsibility Boundaries
- **Edge Ingestion Gateway:** Authenticates producers, enforces per-tenant quotas, batches records, and applies admission control (load shedding) when buffers saturate.
- **Partitioned Commit Log Cluster:** Shards topics into ordered, replicated, immutable log segments on disk with leader-follower replication.
- **Consumer Group Coordinator:** Assigns partitions to worker instances and persists committed consumer offsets.
- **Boundary Contract:** The log owns *buffered transit and replayable history* within a retention window—it is not an arbitrary-query relational store.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Segmented Append-Only Log:** Splits partitions into bounded segment files (e.g., $1\text{ GB}$) with sparse offset indexes for $O(\log N)$ seek and $O(1)$ retention deletion (unlink whole segments).
- **In-Sync Replicas (ISR) & High Watermark:** Followers replicate sequentially from the partition leader; a record becomes visible to consumers only once its offset advances past the high watermark (replicated to all ISR members).
- **Group Commit & Producer Batching:** Amortizes network RTT and `fsync` overhead across hundreds of events per batch (`linger.ms`, `batch.size`).
- **LSM-Tree Storage Backing:** When ingested logs must also support keyed lookups (time-series or trace stores), records append to a WAL and flush via Memtables into immutable SSTables.

### 7. Scaling Behavior & Capacity Limits
- **Horizontal Throughput:** Scales linearly with partition count, bounded by the single-leader throughput of the hottest partition.
- **Partition Count Ceiling:** Excessive partitions increase file descriptor overhead, replication fan-out, leader election recovery time, and controller metadata pressure.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Hot Partition Skew:** Partitioning by a skewed key (e.g., a celebrity `user_id` or default `tenant_id`) saturates one broker while peers sit idle. *Mitigation:* Composite salted keys when strict global per-key ordering is not required, or dedicated isolated topics for whale tenants.
- **Unclean Leader Election (Data Loss):** If all ISR replicas fail and an out-of-sync follower is promoted, acknowledged records are silently truncated. *Mitigation:* Disable unclean leader election for durable domains; trade temporary partition unavailability for zero committed data loss.
- **Consumer Poison Pill & Lag Spiral:** One malformed record causes a consumer to crash-loop indefinitely, blocking the entire partition until retention expires and drops unprocessed events. *Mitigation:* Bounded retry policy with Dead Letter Queue (DLQ) quarantine and alert on consumer lag approaching retention horizon.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** A relational database table with batched inserts or a managed queue (SQS/Pub/Sub) suffices until throughput exceeds $\approx 10^4\text{ events/sec}$ or multi-consumer replayable history is required.
- **Latency vs. Throughput:** Larger producer batches and relaxed `fsync` intervals multiply throughput while increasing tail latency and potential crash-loss windows.

### 10. Composition with Other Archetypes
- Feeds raw event streams into **Archetype III (Aggregation & Derived Views)** and **Archetype V (Fan-Out)**.
- Serves as the durable transport backbone behind **Archetype VII (Durable Workflow)** via the Transactional Outbox pattern.
- Archives aged log segments to **Archetype I (Large Object Storage)** for cold replay and **Archetype XIII (Distributed Computation)**.

### 11. Real-World Applications & Reference Systems
- Apache Kafka, Apache Pulsar, Redpanda, AWS Kinesis Data Streams, Google Cloud Pub/Sub, RocksDB/Cassandra write paths.

---

## Archetype III: Aggregation & Derived Views

**Status:** Established

### 1. Recurring Problem & Signature
Serving low-latency analytical queries, counters, leaderboards, or precomputed rollups over massive event streams where scanning raw source records at read time is computationally prohibitive.

- **Recognition Triggers:** Repeated `COUNT`/`SUM`/`AVG`/percentile queries over sliding time intervals, dashboards, billing meters, view counters, materialized read models (CQRS).

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** High-rate continuous event ingestion paired with low-latency point or range reads over summarized dimensions.
- **Constraints:** Events arrive out of order due to mobile offline buffering, network retries, and heterogeneous clock skew; unbounded raw state cannot reside in memory indefinitely.

### 3. Correctness Invariants & Guarantees
1. **Explicit Freshness & Completeness Contract:** Every derived view declares its bounded staleness window and whether late-arriving events trigger retractions/updates or drop to a correction batch path.
2. **Monotonic Watermark Progression:** Window closure decisions advance monotonically in event time rather than arbitrary wall-clock processing time.
3. **Rebuildability from Authoritative Source:** Derived views are disposable projections; corrupting a view must never cause permanent data loss because it can be recomputed from the authoritative log or store.

### 4. Foundational Principles
- **Incremental State Maintenance:** Associative and commutative operators (`SUM`, `COUNT`, `MIN`, `MAX`, HyperLogLog) reduce $O(N)$ raw scans to $O(1)$ per-event state updates.
- **Event Time vs. Processing Time Separation:** Grouping by event timestamp preserves deterministic results across replays and outages; grouping by processing time couples business metrics to pipeline lag.

### 5. Architectural Structure & Responsibility Boundaries
- **Stream Ingestion Source:** Partitioned durable log (**Archetype II**).
- **Stateful Stream Processor:** Partitioned workers maintaining local embedded state stores (e.g., RocksDB) checkpointed periodically to durable object storage.
- **Serving Read Store:** Optimized query store (key-value store, OLAP columnar DB, or Redis sorted sets) serving pre-aggregated views.
- **Reconciliation / Backfill Path:** Batch recomputation job (**Archetype XIII**) capable of regenerating views after schema or logic changes.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Windowing Semantics:** Tumbling (fixed non-overlapping), Sliding/Hopping (overlapping fixed intervals), and Session windows (inactivity-gap bounded).
- **Event-Time Watermarks & Allowed Lateness:** Heuristic timestamp $W(t)$ asserting that no events with timestamp $< W(t)$ are expected; late events arriving within the allowed-lateness horizon emit corrective updates.
- **Distributed Snapshotting (Chandy-Lamport / Asynchronous Barrier Snapshots):** Injects checkpoint barriers into data streams to capture consistent distributed operator state plus input offsets without halting processing.
- **Probabilistic Sketches:** HyperLogLog (cardinality), Count-Min Sketch (heavy hitters), and $t$-Digest / DDSketch (streaming quantiles) bound memory to kilobytes per key at known error bounds.
- **Multi-Resolution Rollups:** Pre-aggregate 1-second buckets into 1-minute, 1-hour, and 1-day tiers to bound storage growth across long retention windows.

### 7. Scaling Behavior & Capacity Limits
- **State Size Explosion:** High-cardinality grouping keys (e.g., per-session or per-URL windows across millions of keys) exhaust local SSD/RAM state stores and elongate checkpoint durations.
- **Watermark Straggler Stall:** One idle or lagging upstream partition holds back the global watermark, stalling window emissions across the entire topology.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Duplicate Counting Under Retry:** At-least-once stream delivery replays a batch after a worker crash, inflating billing or ad-impression counters. *Mitigation:* Store deduplication keys within the window horizon, use idempotent upserts keyed by `(window_id, entity_id, checkpoint_epoch)`, or enable two-phase transactional sinks.
- **Clock Skew & Late-Event Drops:** Mobile clients with clocks skewed hours behind emit events older than the active watermark, causing silent undercounting. *Mitigation:* Clamp client timestamps against server ingestion time, route late events to a side output, and run periodic batch reconciliation.
- **Schema / Logic Evolution Drift:** Changing an aggregation formula mid-stream produces inconsistent historical vs. live numbers. *Mitigation:* Versioned derived views built via parallel replay from the immutable log, followed by atomic read-alias cutover.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** Scheduled SQL rollups (`INSERT ... ON CONFLICT DO UPDATE` every minute) or database materialized views before operating a stateful distributed stream-processing cluster.
- **Exactness vs. Memory/Latency:** Exact distinct counts (`COUNT(DISTINCT)`) require $O(K)$ memory per window; HyperLogLog trades $\approx 0.8\text{--}2\%$ relative error for constant $\approx 12\text{ KB}$ state.

### 10. Composition with Other Archetypes
- Consumes from **Archetype II (High-Write Ingestion)** and reconciles with **Archetype XIII (Distributed Computation)**.
- Supplies low-latency counters and feeds to **Archetype V (Fan-Out)** and **Archetype X (Search)** ranking signals.

### 11. Real-World Applications & Reference Systems
- Apache Flink, Kafka Streams, Apache Druid, ClickHouse Materialized Views, Prometheus recording rules, YouTube view-counter aggregation pipeline.

---

## Archetype V: Fan-Out & Information Distribution

**Status:** Established

### 1. Recurring Problem & Signature
Propagating a single authored event or state change to a dynamically varying set of $1$ to $10^7$ subscribers under tight read-latency budgets while controlling write amplification and delivery lag.

- **Recognition Triggers:** Social media timelines/feeds, pub/sub notification brokers, live sports score broadcasts, market-data tickers, webhook delivery engines.

### 2. Workload Characteristics & Constraints
- **Power-Law Degree Distribution:** 99% of publishers have small fan-out ($<1{,}000$ followers), while 0.01% ("celebrities" / high-degree nodes) have $10^6\text{--}10^8$ followers.
- **Asymmetry:** Read-heavy consumption ($100:1$ to $1000:1$ reads to writes) where feed assembly latency must stay under $\approx 50\text{--}200\text{ ms}$.

### 3. Correctness Invariants & Guarantees
1. **Bounded Amplification:** A single high-degree publish event must never trigger an unbounded synchronous write storm that starves normal traffic.
2. **Visibility & Authorization Consistency:** Subscribers must not observe deleted, blocked, or unauthorized items beyond the declared cache/invalidation window.
3. **Per-Subscriber Failure Isolation:** A slow or failing downstream delivery target (e.g., broken webhook endpoint or offline mobile client) must never delay delivery to healthy subscribers.

### 4. Foundational Principles
- **Work Placement Trade-off (Write-Time vs. Read-Time):** Every distribution system chooses whether to pay $O(\text{out-degree})$ work on publish (fan-out-on-write) or $O(\text{in-degree})$ merge work on read (fan-out-on-read).
- **Hybrid Thresholding:** Splitting the population at a calibrated follower threshold $K^*$ bounds both worst-case write amplification and worst-case read merge cost.

### 5. Architectural Structure & Responsibility Boundaries
- **Authoritative Content & Graph Stores:** Own published posts and follower edges (**Archetype XI**).
- **Fan-Out Workers:** Consume publish events from **Archetype II**, fetch follower chunks, and append compact item pointers (`post_id`, `timestamp`)—never full mutable payloads—into precomputed inbox/timeline caches.
- **Feed Merge & Hydration Service:** Combines precomputed inbox pointers with real-time pulls from followed high-degree publishers, filters visibility/blocks, and hydrates full objects.
- **Edge Multiplexers (for Live Push):** Terminate millions of persistent connections and broadcast single upstream frames locally to connected subscribers.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Fan-Out-on-Write (Push):** Asynchronous workers push `(item_id, score)` into each active follower's bounded inbox (e.g., capped at last 800 items in Redis/KV). Inactive users are skipped to avoid wasted writes.
- **Fan-Out-on-Read (Pull):** Readers query recent posts from followed publishers and execute a $k$-way merge-sort at read time.
- **Hybrid Fan-Out:** Push for publishers with $< K^*$ followers (e.g., $10^4\text{--}10^5$); pull-and-merge at read time for celebrities ($\ge K^*$).
- **Pointer-Only Inboxes (Late Hydration):** Storing only `item_id` in timelines ensures edits, deletes, and like-count updates take effect globally without rewriting millions of follower inboxes.

### 7. Scaling Behavior & Capacity Limits
- **Pure Push Collapse:** One celebrity with $5 \times 10^7$ followers posting once generates $5 \times 10^7$ cache writes, saturating queues for minutes ("celebrity lag").
- **Pure Pull Collapse:** A user following $5{,}000$ accounts triggers $5{,}000$ scatter-gather reads per page load, blowing tail latency budgets.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Inbox Eviction & Cold-Start Rebuild:** Evicting a returning user's inbox cache causes an empty feed unless fallback backfill pulls from followed accounts.
- **Thundering Herd on Celebrity Post:** Pushing a push notification to $10^7$ devices simultaneously induces a synchronized read spike against the hydration store. *Mitigation:* Staggered notification pacing, edge caching of hot post payloads, and request coalescing (singleflight).
- **Mute/Block Leak in Precomputed Inboxes:** Blocking a user leaves historical pointers in the inbox. *Mitigation:* Apply block/mute and privacy filters during the read-time hydration step, never relying solely on write-time pruning.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** Indexed relational query (`WHERE author_id IN (...) ORDER BY created_at DESC LIMIT 50`) for small-to-medium follower counts before introducing asynchronous inbox materialization.
- **Storage Cost vs. Read Latency:** Precomputed inboxes multiply RAM/SSD footprint across active users to cut read p99 latency by an order of magnitude.

### 10. Composition with Other Archetypes
- Triggered asynchronously via **Archetype II (High-Write Ingestion)**.
- Queries subscriber lists from **Archetype XI (Graph Relationships)** and ranks candidates alongside **Archetype X (Search / Retrieval)**.
- Delivers live updates over **Archetype VIII (Real-Time Synchronization / Edge WebSockets)**.

### 11. Real-World Applications & Reference Systems
- X/Twitter Home Timeline (hybrid fan-out), Instagram Feed, LinkedIn Feed, Slack channel broadcast multiplexers, Stripe Webhook Delivery Engine.

---

## Candidate Extensions Boundary Analysis (Domain II)

### Candidate 3: Change Data Capture (CDC) & Data Synchronization
- **Proposed Scope:** Tailing database WAL/binlogs (Debezium) to publish committed mutations to downstream logs and indexes.
- **Gate Analysis:** Fails **Gate 2 (Non-Reducibility)**. CDC is an ingestion adapter mechanism bridging Domain I storage logs into **Archetype II (High-Write Ingestion)** and **Archetype III (Derived Views)**—eliminating dual-write anomalies without defining a separate standalone subsystem archetype.
- **Verdict:** **Retain as Embedded Mechanism.**

### Candidate 4: Data Transformation & Processing Pipelines (ETL/ELT)
- **Proposed Scope:** Schema normalization, enrichment, filtering, and routing stages between sources and sinks.
- **Gate Analysis:** Fails **Gate 1 (Distinct Invariant Space)**. Streaming transformations are stateless or windowed operators inside **Archetype II / III**, while large-scale multi-table relational transformations belong to **Archetype XIII (Distributed Computation)**.
- **Verdict:** **Retain as Specialization / Sub-Pattern.**
