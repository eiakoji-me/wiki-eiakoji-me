# Chapter 16. Worked Case Studies: Data-Intensive Systems

**Status:** Established Worked Solutions (Tier A)  
**Primary Domains:** Domain I (Storage), Domain II (Movement), Domain VI (Retrieval)

This chapter applies the full nine-step playbook to two canonical data-intensive architectures: a multi-tenant distributed telemetry & logging platform, and a global cloud file storage system.

---

## 16.1. Case Study A: Multi-Tenant Distributed Logging & Observability Platform

### Step 1 — Problem Interpretation
- **Actors:** Thousands of application pods emitting structured JSON logs; on-call engineers executing live tail and time-bounded keyword/facet queries; automated alerting rules evaluating error-rate spikes.
- **Core Paths:** (1) High-throughput log ingestion (`POST /v1/logs`), (2) near-real-time log search over the last 7 days (`GET /v1/query`), (3) cold archive retrieval up to 90 days.
- **Out of Scope:** Distributed trace span assembly, billing dashboards.

### Step 2 — Requirements & Constraints
- **Ingestion:** $10^6\text{ log lines/sec}$ sustained, bursting to $5 \times 10^6\text{ lines/sec}$ during incidents; average payload $1\text{ KB}$ uncompressed ($\approx 1\text{ GB/s}$ raw, $\approx 200\text{ MB/s}$ compressed with Zstd).
- **Visibility & Latency:** Ingested logs searchable within $\le 10\text{ s}$; interactive queries over recent 1 hour return p99 $< 2\text{ s}$.
- **Durability & Isolation:** No silent data loss once acknowledged by the edge collector; one runaway noisy tenant emitting debug logs in a tight loop must never drop logs from healthy tenants.

### Step 3 & Step 4 — Domain Classification & Archetype Nomination
- **Dominant Domains:** Domain II (High-Write Movement) + Domain I (Immutable Object Storage) + Domain VI (Retrieval).
- **Composed Archetypes:** **Archetype II** (High-Write Ingestion & Logs) + **Archetype I** (Large Object Storage for immutable compressed chunks) + **Archetype X** (Search / Inverted & Label Indexes) + **Archetype III** (Metric Rollups for alerting).

### Step 5 — First-Principles Derivation & Start-Simply Gate
- *Why a single Elasticsearch cluster fails at this scale:* Full-text inverted indexing of every field across $86\text{ TB/day}$ of raw logs creates massive CPU, heap, and disk write amplification ($3\text{--}5\times$ raw size).
- *Key Invariant:* Separate **low-cardinality metadata indexing** (service, env, severity, trace_id) from **compressed immutable log chunks** stored in cheap object storage (Loki / ClickHouse model), reserving full-text inverted indexes only for opt-in hot tiers or bloom-filtered chunk scans.
- *Start-Simply Baseline:* Below $\approx 50\text{ MB/s}$, a single ClickHouse or OpenSearch cluster with daily time-based index rollover suffices without custom ingestion tiers.

### Step 6 — Architectural Composition & Seam Boundaries
1. **Edge Collector Agents (Fluent Bit / OpenTelemetry Collector):** Local disk ring-buffer on host nodes, batching and compressing log frames before shipping.
2. **Ingestion Gateway + Partitioned Commit Log (Archetype II):** Enforces per-tenant token-bucket rate limits; partitions by `(tenant_id, stream_hash)` into Kafka/Redpanda (retention 24h) to absorb $5\times$ incident bursts.
3. **Ingester / Chunk Builder Tier:** Consumes from the log, buffers active streams in memory + local WAL, builds immutable Zstd-compressed $2\text{ MB}$ chunks + per-chunk Bloom filters, and flushes every 15 minutes or $2\text{ MB}$ to **Archetype I (Object Storage)**.
4. **Index & Query Tier (Archetype X / III):** Writes compact `(tenant_id, label_set, time_range -> chunk_uri)` entries into a time-partitioned index; stateless query workers fan out parallel byte-range reads against object storage chunks for matching time windows.

### Step 7 — Capacity Sizing & Technology Selection
- **Raw Daily Volume:** $10^6\text{ lines/s} \times 1\text{ KB} \times 10^5\text{ s/day} = 100\text{ TB/day}$ raw.
- **Compressed Object Storage (5:1 Zstd):** $20\text{ TB/day} \times 90\text{ days} = 1.8\text{ PB}$ in S3/GCS (erasure-coded, no $3\times$ SSD replication tax).
- **Kafka Ingestion Buffer:** $200\text{ MB/s}$ compressed $\times 3$ replicas $= 600\text{ MB/s}$ aggregate broker write throughput ($\approx 12\text{--}15$ broker nodes with headroom for $5\times$ incident bursts).

### Step 8 — Reverse Failure & Operational Analysis
- **Noisy-Neighbor Ingestion Storm:** A buggy deployment emits $50\times$ normal log volume, saturating shared log partitions. *Mitigation:* Per-tenant ingestion quotas at the edge gateway with explicit `429` shedding + isolated high-volume partition pools; emit metric `dropped_lines_total{tenant}` so teams see truncation immediately.
- **Ingester Crash Before Chunk Flush:** Unflushed 15-minute memory buffers are lost unless backed by local WAL or replayed from the Kafka consumer offset. *Mitigation:* Commit Kafka consumer offsets *only after* the immutable chunk PUT to object storage and its index pointer both succeed (idempotent chunk naming via deterministic `(stream_id, min_offset, max_offset)` prevents duplicates on replay).
- **High-Cardinality Label Explosion:** A tenant accidentally puts `request_id` or `user_id` into an indexed label, creating $10^8$ tiny streams and OOMing ingesters. *Mitigation:* Enforce strict per-tenant active-stream limits and reject unbounded dynamic label keys at ingress.

### Step 9 — Staff-Level Architectural Judgment
- **Cost Driver:** Object storage + stateless query compute cuts TCO by $5\text{--}10\times$ compared to keeping 90 days of full-text inverted indexes on hot NVMe clusters, at the trade-off of slightly higher cold-query latency ($2\text{--}8\text{ s}$ vs. $200\text{ ms}$).
- **Evolution:** Start with managed log ingestion or single-node ClickHouse; introduce the Kafka decoupling buffer and S3 chunk tier once daily compressed ingest crosses $\approx 1\text{ TB/day}$.

---

## 16.2. Case Study B: Global Cloud File Storage & Sync (Google Drive / Dropbox)

### Step 1 — Problem Interpretation
- **Actors:** Desktop, mobile, and web clients creating, editing, renaming, moving, and sharing files and nested folders across devices.
- **Core Paths:** (1) Upload/sync file delta, (2) atomic folder move/rename, (3) cross-device change notification and offline reconciliation.

### Step 2 — Requirements & Constraints
- **Scale:** $5 \times 10^7$ daily active users; $10^9$ files/folders; file sizes from $1\text{ KB}$ to $50\text{ GB}$; heavy bandwidth waste if editing 1 KB of a 500 MB file re-uploads the entire file.
- **Correctness:** Zero corrupted files; zero folder cycles under concurrent moves; conflicting offline edits must never silently overwrite each other.

### Step 3 & Step 4 — Domain Classification & Archetype Nomination
- **Dominant Domains:** Domain I (Storage & Namespace) + Domain III (State Coordination).
- **Composed Archetypes:** **Archetype I** (Large Object Storage with CAS chunking) + **Archetype XIV** (Hierarchical Namespace & Metadata) + **Archetype VI** (Partitioned Metadata State) + **Archetype V** (Sync Notification Fan-Out).

### Step 5 — First-Principles Derivation & Start-Simply Gate
- **Delta-Sync Invariant:** Splitting files into content-defined chunks (Rabin fingerprinting, avg $4\text{ MB}$) addressed by $\text{SHA-256}(\text{chunk})$ ensures editing 1 KB inside a 500 MB binary uploads only 1–2 mutated chunks instead of 125 chunks.
- **Acyclicity Invariant (Archetype XIV):** Moving folder `A` under `B` while another device concurrently moves `B` under `A` must fail one transaction cleanly—never detaching both subtrees into an orphan cycle.

### Step 6 — Architectural Composition & Seam Boundaries
1. **Desktop/Web Sync Client:** Computes rolling content-defined chunk hashes locally, asks the Metadata Control Plane which chunk hashes are missing (`POST /v1/chunks/check`), and uploads *only missing chunks* directly to **Archetype I (CAS Block Store)** via presigned URLs.
2. **Namespace & Metadata Service (Archetype XIV atop Archetype VI):** Partitioned by `namespace_id` (shared root folder / tenant) so every directory move inside a shared drive executes inside a single-shard `SERIALIZABLE` (or ancestor-locked) ACID transaction. Stores `(node_id, parent_id, name, version, chunk_manifest_id)`.
3. **Sync Notification Bus (Archetype II + V):** Appends namespace revision cursors (`namespace_id, rev_seq`) to a durable change log; connected clients receive lightweight invalidation pings over long-poll/WebSockets and pull missed revisions from their last committed cursor.

### Step 7 — Capacity Sizing & Technology Selection
- **Metadata Footprint:** $10^9$ nodes $\times 500\text{ B} \approx 500\text{ GB}$ active metadata (fits comfortably across a modest sharded PostgreSQL/Spanner cluster keyed by `namespace_id`).
- **Block Store:** Petabyte-scale immutable CAS blocks stored in erasure-coded object storage (S3/GCS or Magic Pocket) with regional CDN edge caches for shared downloads.

### Step 8 — Reverse Failure & Operational Analysis
- **Offline Concurrent Edit Conflict:** Device A and Device B both edit `budget.xlsx` at `rev = 12` offline and sync later. *Mitigation:* Commit checks `expected_parent_rev == 12`; Device A succeeds (`rev = 13`), Device B receives HTTP `409 Conflict` and creates a deterministic conflict copy (`budget (Device B's conflicted copy).xlsx`) rather than losing bytes.
- **Cross-Move Cycle Anomaly:** Prevented by partitioning each shared workspace onto one metadata shard and acquiring `SELECT ... FOR UPDATE` locks in ascending `node_id` order along both source and destination ancestor chains.
- **CAS Deduplication Security Leak (Side-Channel Attack):** If deduplication checks are global across tenants, an attacker can probe whether another company owns a specific sensitive file hash. *Mitigation:* Scope deduplication keys by `HMAC(tenant_salt, sha256(chunk))` or verify proof-of-ownership before skipping chunk upload.

### Step 9 — Staff-Level Architectural Judgment
- **Start Simply:** Upload whole files to managed S3 via presigned URLs with a single PostgreSQL adjacency table before implementing client-side Rabin chunking and custom sync cursors.
- **Economic Trade-Off:** Content-defined chunking and deduplication dramatically reduce WAN egress and storage bills for large mutable binaries, at the cost of complex client sync engines and reference-counted chunk garbage collection.
