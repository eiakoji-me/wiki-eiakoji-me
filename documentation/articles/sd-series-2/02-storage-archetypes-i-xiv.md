# Chapter 7. Data Storage & Organization Archetypes

**Status:** Established Archetypes (I, XIV) + Candidate Extensions Boundary Analysis  
**Root Domain:** Domain I — Data Storage & Organization

Domain I governs the preservation of authoritative bytes and structural metadata across hardware media hierarchies. Two established archetypes occupy opposite ends of the storage spectrum: **Archetype I** decouples immutable bulk payloads from mutable metadata, while **Archetype XIV** preserves structural consistency across deeply nested, concurrently mutated namespace trees.

---

## Archetype I: Large Object Storage & Distribution

**Status:** Established

### 1. Recurring Problem & Signature
Storing, verifying, and distributing immutable binary objects ranging from megabytes to terabytes (media assets, container layers, backups, ML checkpoints) without routing bulk byte streams through application servers or relational databases.

- **Recognition Triggers:** Large binary payloads ($>1\text{ MB}$ to multi-TB), write-once-read-many (WORM) lifecycles, global read distribution, resumable uploads over unreliable networks.

### 2. Workload Characteristics & Constraints
- **Read/Write Profile:** Strongly read-dominated after ingestion; writes are long-lived sequential streams; reads require high sustained egress bandwidth and byte-range random access (e.g., video scrubbing, partial Parquet reads).
- **Physical Constraints:** Application server memory and network interface cards saturate rapidly if acting as byte proxies; transactional database buffer pools suffer catastrophic cache eviction if storing multi-megabyte BLOBs inline.

### 3. Correctness Invariants & Guarantees
1. **Byte-Range Immutability:** Once committed under a version or content digest, an object's byte sequence never mutates in place.
2. **Metadata–Object Consistency:** Published metadata must never reference missing, partially uploaded, or corrupted chunks (no dangling references).
3. **End-to-End Cryptographic Integrity:** Retrieved bytes match the digest recorded at commit time (bit-rot and transit corruption detection).

### 4. Foundational Principles
- **Control Plane / Data Plane Separation:** Metadata operations are small, latency-sensitive, and strongly consistent; payload transfers are large, bandwidth-bound, and embarrassingly parallel.
- **Sequential I/O & Erasure Coding:** Striping immutable chunks across independent fault domains achieves high durability ($11$ nines) at $\approx 1.3\text{--}1.5\times$ storage overhead instead of $3\times$ full replication.

### 5. Architectural Structure & Responsibility Boundaries
- **Metadata / Control Plane:** Owns object keys, access control policies, multipart upload state, chunk manifests, and lifecycle rules.
- **Data Plane (Chunk Storage Nodes):** Stores fixed-size immutable blocks (typically $4\text{--}64\text{ MB}$) addressed by chunk ID or cryptographic hash.
- **Edge Distribution Layer (CDN):** Caches immutable chunks/segments close to readers using aggressive cache-control headers.
- **Direct Client-to-Data-Plane Path:** Clients obtain short-lived presigned URLs or tokens from the control plane and transfer bytes directly to/from storage endpoints.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Content-Addressable Storage (CAS):** $\text{ChunkID} = \text{SHA-256}(\text{Bytes})$ enables deduplication and lock-free idempotent chunk writes.
- **Chunk Manifests & Merkle Trees:** Large files are decomposed into ordered chunk lists; a Merkle root validates chunk integrity incrementally during parallel downloads or delta syncs.
- **Resumable Multipart Upload Protocol:** Three-phase lifecycle (`InitiateUpload` $\rightarrow$ parallel `UploadPart(i)` with ETag verification $\rightarrow$ atomic `CompleteUpload` writing the manifest).
- **Reed-Solomon Erasure Coding:** Encodes $k$ data shards into $k + m$ shards distributed across racks/zones, tolerating up to $m$ simultaneous failures.
- **Byte-Range Requests (`HTTP Range`):** Enables random seeks inside immutable objects without fetching the entire payload.

### 7. Scaling Behavior & Capacity Limits
- **Data Plane Scaling:** Scales linearly with storage node count because chunks are immutable and require no cross-chunk coordination.
- **Metadata Scaling:** Keyspace partitioning (prefix sharding or consistent hashing) prevents lexicographical hotspotting (e.g., timestamp-prefixed keys hitting a single metadata partition).

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Orphaned Chunks After Aborted Uploads:** If a client crashes mid-multipart upload, unreferenced chunks consume storage indefinitely. *Mitigation:* Metadata-driven lifecycle expiration sweeps incomplete uploads after a bounded TTL, and reference-counted garbage collection reclaims unreferenced CAS chunks using a mark-and-sweep grace window.
- **Premature GC Race (Split-Brain Reference):** A garbage collector marks a chunk unreferenced moments before a concurrent `CompleteUpload` commits a manifest pointing to it. *Mitigation:* Generation-numbered leases or write-time tombstones requiring GC to ignore chunks younger than the maximum upload TTL.
- **Silent Bit Rot on Cold Disks:** Unread blocks decay silently on magnetic/flash media. *Mitigation:* Continuous background scrubbers recompute chunk checksums and reconstruct degraded shards from erasure-coded peers.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** Store files in a managed object store (S3/GCS) with presigned URLs and a relational metadata table; defer custom chunking and CAS deduplication until payload sizes or delta-sync bandwidth justify manifest complexity.
- **Replication vs. Erasure Coding:** $3\times$ replication gives lower rebuild CPU and lower small-object read latency; erasure coding cuts storage cost by $\approx 50\%$ at the expense of reconstruction network amplification on node failure.

### 10. Composition with Other Archetypes
- Pairs with **Archetype XIV (Hierarchical Namespace)** for cloud file drives (Google Drive, Dropbox) where users organize blobs in mutable folder trees.
- Pairs with **Archetype VII (Durable Workflow)** for asynchronous media transcoding pipelines (YouTube) triggered after `CompleteUpload` commits.
- Pairs with **Archetype XIII (Distributed Computation)** where immutable Parquet/ORC objects serve as analytical data lake inputs and atomic sink outputs.

### 11. Real-World Applications & Reference Systems
- Amazon S3, Google Cloud Storage, Haystack / Tectonic (Meta), Google Colossus, Dropbox Magic Pocket, Docker/OCI Container Registries.

---

## Archetype XIV: Hierarchical Namespace & Metadata

**Status:** Established

### 1. Recurring Problem & Signature
Organizing millions to billions of entities into a nested parent-child tree supporting atomic renames, subtree moves, sibling name uniqueness, and inherited permissions under concurrent modification.

- **Recognition Triggers:** Folder trees, POSIX filesystems, organizational IAM hierarchies, multi-tenant resource trees requiring atomic `move(node, new_parent)`.

### 2. Workload Characteristics & Constraints
- **Read/Write Profile:** Heavy path resolution reads (`/org/team/project/doc`), moderate sibling listings (`ls`), and lower-frequency but strictly serialized structural mutations (`mkdir`, `rename`, `move`).
- **Constraints:** Moving a directory containing $10^6$ descendants must execute in $O(1)$ metadata writes rather than rewriting $10^6$ paths; concurrent moves must never break tree topology.

### 3. Correctness Invariants & Guarantees
1. **Acyclicity (Strict Tree / DAG Integrity):** No node may ever become its own ancestor; no two concurrent moves may jointly form a disconnected cycle (e.g., Transaction A moves `X` under `Y` while Transaction B concurrently moves `Y` under `X`).
2. **Parent Existence & Single Parentage:** Every non-root node references exactly one valid, non-deleted parent node.
3. **Sibling Name Uniqueness:** Within a single parent directory, `(parent_id, name)` is unique under the declared uniqueness policy.

### 4. Foundational Principles
- **Identity vs. Path Separation:** Physical or logical paths are volatile views; stable opaque identifiers (`inode` / `node_id`) anchor references so renames do not invalidate external links or blob pointers.
- **Serialization of Overlapping Ancestor Chains:** Acyclicity is a global structural invariant over a path of arbitrary depth; standard row-level optimistic locking on just the moved node is mathematically insufficient to prevent concurrent cycles.

### 5. Architectural Structure & Responsibility Boundaries
- **Namespace Metadata Store:** Authoritative store of `(node_id, parent_id, name, version, metadata)` records.
- **Path Resolution & Permission Cache:** Derived prefix cache mapping paths to `node_id`s, invalidated via version epochs or subtree leases.
- **Separation from Bulk Storage:** Stores only tree structure and pointers to **Archetype I** object manifests—never bulk file bytes.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Adjacency List with Stable Node IDs:** Each node stores `parent_id`; moving a subtree updates one row (`parent_id`), achieving $O(1)$ rename cost.
- **Cycle-Safe Move Protocol:** Walk the ancestor chain from `new_parent` to `root` inside a serializable transaction (or acquire read/intent locks on every ancestor along both source and destination chains in canonical ID order) before updating `parent_id`, ensuring two concurrent moves `X -> Y` and `Y -> X` cannot both commit.
- **Closure Tables / Materialized Paths (Read-Optimized Trade-off):** Precompute ancestor-descendant pairs for $O(1)$ permission inheritance checks at the cost of $O(\text{subtree size})$ writes on directory move.
- **Distributed Metadata Partitioning (Subtree Partitioning vs. Hash Partitioning):** Hash partitioning spreads load evenly but breaks locality for `ls` and ancestor walks; dynamic subtree partitioning (CephFS) preserves locality while migrating hot subtrees across metadata servers.

### 7. Scaling Behavior & Capacity Limits
- **Hot Root & Shared Folder Contention:** Acquiring coarse locks on top-level directories serializes unrelated subtree operations across an entire tenant.
- **Partitioned Namespace Bottleneck:** Once the tree spans multiple database shards, single-shard ACID transactions can no longer enforce cross-shard acyclicity without distributed transactions (2PC/Spanner) or a single-tenant shard affinity rule.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Concurrent Cycle Anomaly (The Cross-Move Bug):** Under Read Committed or Snapshot Isolation (MVCC without predicate/ancestor locking), $T_1$ validates that `Y` is not a descendant of `X` and sets `X.parent = Y`; concurrently $T_2$ validates that `X` is not a descendant of `Y` and sets `Y.parent = X`. Both snapshots were valid at start time, yet the committed state contains a detached cycle `X <-> Y` unreachable from root. *Mitigation:* Serializable isolation (`SERIALIZABLE`), explicit `SELECT ... FOR UPDATE` on ancestor chains in sorted ID order, or a tenant-level move version counter.
- **Stale Path Cache After Rename:** A cached ACL or path mapping grants access to a directory moved out of a public folder. *Mitigation:* Version-stamped directory leases or authorization checks evaluated against `node_id` ACL graphs rather than cached path strings.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** A single-shard transactional relational table `(node_id, parent_id, name)` partitioned by `tenant_id` with a unique constraint on `(parent_id, name)` and ancestor locking on moves.
- **Flat Object Prefixes vs. True Hierarchy:** Systems like S3 simulate folders via `/` delimiters in flat keys, eliminating acyclicity overhead entirely at the cost of making directory renames $O(N)$ copy-and-delete operations.

### 10. Composition with Other Archetypes
- Anchors metadata for **Archetype I (Large Object Storage)** (cloud drives, artifact repositories).
- Relies on **Archetype VI (Partitioned & Replicated State)** when namespace metadata outgrows single-node capacity.
- Feeds structural change events into **Archetype X (Search)** to keep folder-scoped search permissions synchronized.

### 11. Real-World Applications & Reference Systems
- Google Drive / Colossus Namespace, Dropbox Metadata Engine, HDFS NameNode, CephFS MDS, Linux VFS / ext4 / APFS, Google Cloud Resource Manager hierarchy.

---

## Candidate Extensions Boundary Analysis (Domain I)

### Candidate 1: Distributed Caching & Materialized State
- **Proposed Scope:** Low-latency DRAM read tiers (Redis, Memcached) shielding durable storage from hot-key saturation.
- **Gate Analysis:** Fails **Gate 1 (Distinct Invariant Space)** and **Gate 2 (Non-Reducibility)**. A cache holds non-authoritative, evictable state whose freshness/staleness contract is a specialization of derived views (**Archetype III**) and partitioned state (**Archetype VI**). Cache stampede protection (request coalescing, probabilistic early expiration) is an operational mechanism rather than an independent invariant domain.
- **Verdict:** **Retain as Embedded Mechanism / Cross-Cutting Optimization.**

### Candidate 2: Storage Indexing & Query Execution
- **Proposed Scope:** Secondary B+ Trees, covering indexes, LSM compaction policies, and single-engine query planners.
- **Gate Analysis:** Fails **Gate 2 (Non-Reducibility)**. Storage indexing is the internal Tier 4 data-structure layer inside storage engines (**Archetype VI** for transactional state; **Archetype X** for inverted/vector retrieval).
- **Verdict:** **Retain as Embedded Mechanism.**
