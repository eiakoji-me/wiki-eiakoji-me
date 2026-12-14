# Chapter 12. Information Retrieval & Discovery Archetypes

**Status:** Established Archetypes (IX, X, XI) + Candidate Extensions Boundary Analysis  
**Root Domain:** Domain VI — Information Retrieval & Discovery

Domain VI extracts relevant candidates from high-cardinality multi-dimensional spaces—geographic coordinates (**Archetype IX**), unstructured text and dense embeddings (**Archetype X**), and multi-hop entity relationships (**Archetype XI**)—without linear scans. Across all three archetypes, the same foundational boundary rule applies: **retrieval indexes are derived, rebuildable candidate filters, never the authoritative system of record.**

---

## Archetype IX: Geospatial Indexing & Routing

**Status:** Established

### 1. Recurring Problem & Signature
Discovering nearby moving or stationary entities within a radius or bounding polygon and computing shortest travel-time paths over road networks at interactive latencies.

- **Recognition Triggers:** Proximity search ("drivers within 3 km", "restaurants in map viewport"), geofencing, ETA estimation, turn-by-turn routing over directed weighted road graphs.

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** Two distinct regimes—(a) **Static POIs** (write-rare, read-heavy; quadtrees/R-trees work well) and (b) **Moving Entities** (high-frequency position telemetry updates every 3–5 seconds per driver/courier paired with radial nearest-$K$ queries).
- **Physical Constraints:** Euclidean/Haversine distance ignores rivers, highways, one-way streets, and live traffic; naive 2D database range queries (`lat BETWEEN ... AND lng BETWEEN ...`) cannot exploit a single B-Tree efficiently because 2D points lack a natural 1D linear order.

### 3. Correctness Invariants & Guarantees
1. **Recall Preservation Under Declared Freshness:** An exact spatial covering must never miss valid candidates inside the search radius (no false negatives from cell boundary truncation), subject to an explicit location freshness SLA (e.g., $\le 10\text{ s}$ telemetry lag).
2. **Separation of Spatial Discovery from Allocation Authority:** The geospatial index yields *candidates*, not committed assignments; stale location reads must never cause double-assignment.
3. **Non-Negative Edge Weight Validity (Routing):** Shortest-path contractions remain valid only under bounded edge-weight updates (real-time traffic adjustments).

### 4. Foundational Principles
- **Dimensionality Reduction via Space-Filling Curves:** Mapping 2D spherical coordinates onto a 1D hierarchical integer cell ID preserves spatial locality so nearby points share common bit prefixes, turning 2D radius queries into bounded 1D prefix/range lookups.
- **Filter-and-Refine Pipeline:** First extract a superset of candidates via coarse cell coverings; then apply exact spherical distance (`Haversine`) and road-network ETA refinement only to the small candidate set.

### 5. Architectural Structure & Responsibility Boundaries
- **Telemetry Ingestion Pipeline:** Absorbs high-rate GPS pings via **Archetype II (High-Write Ingestion)**.
- **In-Memory Spatial Index Fleet:** Sharded by geographic region / coarse cell prefix; maps `cell_id -> Set<entity_id, lat, lng, updated_at>` with TTL eviction for silent devices.
- **Road-Graph Routing Engine:** Preprocessed road topology partitioned into regional graph tiles with live traffic speed overlays for ETA computation.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Discrete Global Grid Systems (DGGS):**
  - *Geohash:* Base-32 Z-order curve; simple prefix matching but suffers from sharp discontinuity jumps across major meridian/equator boundaries (requiring 8-neighbor cell queries).
  - *Google S2 Geometry:* Projects the sphere onto cube faces and indexes via a **Hilbert curve** (superior locality, hierarchical 64-bit cell IDs, native region covering algorithms).
  - *Uber H3:* Hierarchical **hexagonal** grid where all 6 neighbors of any cell are equidistant (eliminates diagonal distance distortion of squares, ideal for surge pricing and $k$-ring radius expansion).
- **Quadtrees & R-Trees:** Dynamic density-adaptive trees well-suited for skewed static POIs (dense downtown Manhattan vs. sparse desert) but expensive under high-frequency moving-object re-indexing.
- **Road Routing Algorithms:**
  - *Contraction Hierarchies (CH):* Offline preprocessing adds shortcut edges across ordered node importance hierarchies, accelerating bidirectional Dijkstra by $1000\times$ (microseconds per route).
  - *Customizable Route Planning (CRP) / Multi-Level Dijkstra (MLD):* Separates topology partitioning from metric customization so live traffic updates integrate in seconds without full CH rebuilds.
  - *RAPTOR:* Round-based routing algorithm designed specifically for schedule-based public transit timetables.

### 7. Scaling Behavior & Capacity Limits
- **Urban Density Skew:** Downtown cores contain $1000\times$ the entity density of rural regions; fixed-level cell sharding causes severe memory/CPU hotspots in metropolitan cells. *Mitigation:* Adaptive multi-resolution cell splitting or regional city-cluster isolation.
- **Update Amplification:** Moving objects crossing cell boundaries require atomic remove-from-old-cell + insert-into-new-cell; naive disk-backed R-trees thrash on write IOPS.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Boundary Truncation (False Negatives):** Querying only the user's single cell misses a driver 50 meters away across a cell edge. *Mitigation:* Always compute a multi-cell covering ($k$-ring in H3 or S2 `RegionCoverer`) guaranteed to enclose the full search disk, then exact-filter candidates.
- **Ghost Drivers After Network Drop:** A driver enters a tunnel and stops sending GPS pings; the index keeps returning them as available candidates. *Mitigation:* Strict heartbeat TTL expiration (e.g., 15–30 seconds) removes stale entries from the spatial candidate pool automatically.
- **Routing ETA vs. Straight-Line Mismatch:** A driver 200 meters across a river requires a 15-minute bridge detour. *Mitigation:* Extract top-$K$ (e.g., $K = 30$) candidates via spatial covering, then rank final top-5 using the road-network routing matrix.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** PostGIS (`GiST` R-tree index) or Redis `GEO` (sorted-set Geohash) handles tens of thousands of entities effortlessly before building custom sharded S2/H3 in-memory fleets.
- **Cell Precision vs. Query Fan-Out:** Finer cells yield tighter candidate sets (less exact filtering) but require querying more cell ranges per covering; coarser cells invert the cost.

### 10. Composition with Other Archetypes
- Consumes GPS streams from **Archetype II (High-Write Ingestion)**.
- Hands filtered spatial candidates to **Archetype IV (Contended Resource Allocation)** for authoritative driver/courier assignment.
- Combines with **Archetype X (Search)** for geo-filtered text discovery ("coffee shops near me").

### 11. Real-World Applications & Reference Systems
- Uber H3 dispatch & ETA engine, Google Maps / S2, Lyft, DoorDash, OSRM / Valhalla routing engines, PostGIS.

---

## Archetype X: Search & Information Retrieval

**Status:** Established

### 1. Recurring Problem & Signature
Locating and ranking top-$K$ relevant documents from corpora of millions to billions of unstructured or semi-structured records using lexical terms, structured filters, and/or semantic vector similarity under sub-second latency budgets.

- **Recognition Triggers:** Full-text keyword search, autocomplete/prefix lookup, faceted filtering, semantic/embedding similarity search (RAG / recommendations), relevance ranking.

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** Read-heavy scatter-gather queries across sharded indexes; asynchronous near-real-time (NRT) document indexing bursts ($1\text{--}10\text{ s}$ visibility lag acceptable).
- **Constraints:** Vocabulary and posting lists can span terabytes; tail latency across $S$ shards is governed by the slowest single shard ($p_{99,\text{cluster}} \approx 1 - (1 - p_{99,\text{shard}})^S$).

### 3. Correctness Invariants & Guarantees
1. **Declared Visibility / Freshness Contract:** Newly committed documents become searchable within a bounded refresh interval (never assuming synchronous read-your-writes unless explicitly forced).
2. **Versioned Update Monotonicity:** Out-of-order async indexing events must never allow an older document revision to overwrite a newer revision in the index.
3. **Non-Authoritative Derivation:** Every index shard can be discarded and rebuilt deterministically from the authoritative Domain I/III source store.

### 4. Foundational Principles
- **Inverted Indexing:** Reverses the `Document -> Terms` relationship into `Term -> Sorted Posting List of DocIDs`, converting $O(N)$ corpus scans into $O(\text{posting intersections})$.
- **Two-Stage Retrieval & Ranking:** Cheap inverted/ANN candidate generation narrows $10^9$ documents to $10^3$ candidates in milliseconds; expensive ML/cross-encoder models re-rank only the top $10^2\text{--}10^3$.

### 5. Architectural Structure & Responsibility Boundaries
- **Ingestion & Indexing Pipeline:** Consumes CDC/document mutations (**Archetype II**), runs tokenization/analysis/embedding inference, and routes by `doc_id` hash to index shards.
- **Document-Partitioned Index Shards:** Each shard holds immutable segmented inverted + columnar (`doc_values`) + vector (HNSW) indexes, merged in the background (Lucene segment model).
- **Coordinator / Scatter-Gather Query Tier:** Fans queries to all (or routed) shards, merges local top-$K$ priority queues (with global IDF statistics if needed), and hydrates final results.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Immutable Segments + LSM-Style Refresh:** Writes buffer in memory and flush periodically (`refresh_interval`) as immutable Lucene segments, enabling lock-free concurrent readers while background merges reclaim deleted-document tombstones.
- **Posting List Compression & Intersection:** Delta-encoded DocIDs, Frame-of-Reference (FOR) bit-packing, **Skip Pointers** (WAND / Block-Max WAND early termination), and **Roaring Bitmaps** for fast structured filter intersections.
- **Finite State Transducers (FSTs):** Compact in-memory prefix tries mapping term dictionaries to disk offsets in posting lists; also powers fuzzy edit-distance (Levenshtein automata) and autocomplete.
- **Lexical Scoring (BM25):** Ranks documents by term frequency saturation, inverse document frequency (rarity), and document length normalization.
- **Approximate Nearest Neighbor (ANN) Vector Search:**
  - *HNSW (Hierarchical Navigable Small World):* Multi-layer proximity graph giving logarithmic query time and high recall ($\ge 95\%$) at high RAM cost.
  - *IVF-PQ (Inverted File + Product Quantization):* Clusters vectors via k-means and compresses sub-vectors for disk/RAM-efficient billion-scale retrieval.
- **Hybrid Retrieval (Reciprocal Rank Fusion — RRF):** Merges lexical BM25 rankings with dense vector ANN rankings without fragile cross-model score calibration.

### 7. Scaling Behavior & Capacity Limits
- **Scatter-Gather Tail Amplification:** As shard count grows beyond dozens, straggler GC pauses or heavy wildcard queries on one shard degrade global p99 latency. *Mitigation:* Adaptive replica selection, hedged requests, and tenant/domain-based shard routing (avoiding scatter to irrelevant shards).
- **Deep Pagination Collapse:** Requesting `offset = 100,000, limit = 10` across 50 shards forces every shard to materialize and sort 100,010 hits ($5 \times 10^6$ records merged). *Mitigation:* Enforce cursor-based `search_after` pagination and cap deep offsets.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Out-of-Order CDC Overwrite:** An update event `v2` indexes before a delayed retry of `v1`, silently reverting the search index to stale text. *Mitigation:* Supply `external_version` monotonically from the authoritative store so index shards reject writes with `incoming_version <= current_version`.
- **Segment Merge I/O Throttling:** Aggressive document updates trigger continuous background segment merges that starve query disk IOPS. *Mitigation:* Throttle merge bandwidth, increase `refresh_interval` during bulk reindexing, and isolate write-heavy bulk backfills into shadow indexes with atomic alias swaps.
- **Stop-Word / Regex / Wildcard DoS:** Leading wildcard queries (`*foo*`) scan the entire FST term dictionary and exhaust coordinator CPU. *Mitigation:* N-gram indexing for substring requirements, strict query timeout budgets, and query-complexity circuit breakers.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** PostgreSQL `tsvector` + GIN indexes (and `pgvector` for moderate embeddings) eliminates dual-store synchronization completely up to millions of documents.
- **Freshness vs. Indexing Cost:** Sub-second refresh intervals create tiny segments that multiply merge CPU and read amplification; relaxing visibility to 5–30 seconds cuts indexing cost drastically.

### 10. Composition with Other Archetypes
- Fed asynchronously via CDC through **Archetype II (High-Write Ingestion)** from authoritative **Archetype VI** or **Archetype XIV** stores.
- Batch-reindexed or embedding-refreshed by **Archetype XIII (Distributed Computation)**.
- Supplies candidate sets for **Archetype IV (Contended Allocation)** (e.g., searching available hotels before booking).

### 11. Real-World Applications & Reference Systems
- Apache Lucene / Elasticsearch / OpenSearch, Vespa, Apache Solr, Google Web Search, LinkedIn Galene, Pinecone / Milvus / Qdrant.

---

## Archetype XI: Graph Relationships & Traversal

**Status:** Established

### 1. Recurring Problem & Signature
Storing and traversing interconnected entity-relationship topologies (social networks, knowledge graphs, fraud rings, dependency graphs, authorization graphs like Zanzibar) across $k \ge 2$ hops where relational `JOIN` fan-out explodes exponentially.

- **Recognition Triggers:** Multi-hop reachability ("2nd/3rd-degree connections", "does user U transitively inherit access to doc D?"), shortest path between entities, neighborhood recommendations, cycle/fraud-ring detection.

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** Random pointer-chasing memory/network access patterns; extreme power-law degree skew (average user has 200 edges; supernodes have $10^7$ edges).
- **Physical Constraints:** Each additional hop multiplies candidate frontier size by average out-degree $d$ ($O(d^k)$); crossing network partitions on every hop turns a 3-hop query into thousands of RPCs.

### 3. Correctness Invariants & Guarantees
1. **Edge Semantics & Symmetry Consistency:** Undirected/bidirectional relationships (`A follows B` / `B followed_by A`) maintain reciprocal consistency under stated eventual or transactional bounds.
2. **Acyclic Termination & Bounded Expansion:** Traversals over cyclic graphs track visited sets and enforce strict hop-depth and frontier-size limits so queries cannot loop infinitely or OOM servers.
3. **Explicit Traversal Completeness:** Declare whether results are exact (e.g., IAM authorization checks) or approximate/sampled (e.g., social "People You May Know").

### 4. Foundational Principles
- **Index-Free Adjacency & Cache Locality:** Storing a node's edge list contiguously in memory eliminates $O(\log N)$ index lookups per hop, allowing millions of edge traversals per second per core.
- **Bidirectional Meet-in-the-Middle Search:** Expanding simultaneously from source $s$ and target $t$ reduces explored frontier volume from $O(d^k)$ to $O(2 \cdot d^{k/2})$—a $1{,}000\times$ reduction for $k=4, d=100$.

### 5. Architectural Structure & Responsibility Boundaries
- **Authoritative Edge & Vertex Store:** Durable partitioned store (**Archetype VI**) persisting `(src_id, edge_type, dst_id, timestamp, attributes)` plus reverse edges.
- **Graph Cache / Traversal Tier (TAO / In-Memory Adjacency Servers):** Caches sorted adjacency lists and executes batched neighbor fetches and bounded multi-hop expansions.
- **Offline Graph Analytics Engine (Boundary with Domain VII):** Full-graph iterative algorithms (PageRank, community detection) belong in **Archetype XIII**, not the online traversal tier.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Compressed Sparse Row (CSR) / Forward-Star Arrays:** Packs all edges into two contiguous flat arrays (`offsets[]`, `neighbors[]`) for minimal pointer overhead and CPU cache-line efficiency.
- **Bidirectional BFS / Bidirectional Dijkstra:** Expands whichever frontier (forward or backward) currently has fewer outgoing edges to avoid exploding through supernodes.
- **Graph Partitioning (Edge-Cut vs. Vertex-Cut):**
  - *Min-Cut Edge Partitioning (METIS):* Places strongly clustered communities on the same shard to minimize cross-shard hops.
  - *Vertex-Cut Partitioning:* Splits high-degree supernodes across multiple shards so one celebrity vertex does not overwhelm a single machine.
- **Batched Asynchronous Frontier Expansion:** Groups all frontier vertices at hop $i$ by target shard and issues one batched RPC per shard rather than one RPC per vertex.

### 7. Scaling Behavior & Capacity Limits
- **The Supernode Explosion:** Traversing through a single hub vertex with $5 \times 10^6$ edges (e.g., a celebrity or global public group) blows latency and memory limits instantaneously. *Mitigation:* Degree-aware traversal caps, skipping/deferring supernodes during bidirectional expansion, or precomputing materialized shortcuts (Zanzibar leopard indexes).
- **Partition Rebalancing Instability:** Unlike hash-partitioned KV stores, maintaining min-cut locality under continuous edge additions requires expensive incremental graph repartitioning.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Asymmetric Forward/Reverse Edge Drift:** Writing `A -> B` succeeds on Shard 1, but writing the reciprocal `B <- A` on Shard 2 fails mid-flight, corrupting `mutual friends` and `unfollow` queries. *Mitigation:* Outbox/reconciliation log repairing reciprocal edges asynchronously, or co-locating transactional writes when strict symmetry is required.
- **Unbounded Depth Query OOM:** A cyclic social or IAM group hierarchy (`Group A -> Group B -> Group A`) causes recursive traversal to hang or crash workers. *Mitigation:* Mandatory `visited` bitset/hash-set, strict `max_depth` ceiling, and per-query edge-expansion budget.
- **Authorization Staleness (The "New Enemy" Problem):** A user is removed from a confidential ACL group, but a stale graph cache still returns `ALLOW` for a subsequent document read. *Mitigation:* Causal consistency tokens (Google Zanzibar `Zookie` timestamps) forcing the traversal tier to read at or after the revocation snapshot.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** A relational edge table `(src_id, dst_id, edge_type)` with composite indexes `(src_id, edge_type, dst_id)` and `(dst_id, edge_type, src_id)` handles 1-hop and bounded 2-hop lookups cleanly before introducing specialized graph stores.
- **Online Traversal vs. Precomputed Materialization:** Computing 2nd-degree connections on the fly guarantees freshness but spikes read CPU; precomputing friend-of-friend views (**Archetype III**) speeds reads at massive storage cost.

### 10. Composition with Other Archetypes
- Supplies follower/subscriber lists to **Archetype V (Fan-Out)**.
- Supplies structural relationship signals to **Archetype X (Search)** (e.g., LinkedIn 1st/2nd-degree search filters).
- Delegates global iterative graph analytics (PageRank, Louvain) to **Archetype XIII (Distributed Computation)**.

### 11. Real-World Applications & Reference Systems
- Meta TAO, Google Zanzibar (global authorization graph), LinkedIn Economic Graph (LIquid), Neo4j, Amazon Neptune, TigerGraph.

---

## Candidate Extensions Boundary Analysis (Domain VI)

### Candidate 13: Distributed Query Execution & Federation
- **Proposed Scope:** Federated SQL query engines (Trino/Presto, BigQuery federated queries) joining across heterogeneous storage engines.
- **Gate Analysis:** Fails **Gate 1 (Distinct Invariant Space)**. Distributed query planning, scatter-gather execution, and partitioned joins sit squarely inside **Archetype XIII (Distributed Computation & Analytics)** (interactive/batch OLAP execution).
- **Verdict:** **Retain as Specialization / Sub-Pattern (under Archetype XIII).**

### Candidate 14: Ranking & Retrieval Pipelines
- **Proposed Scope:** Multi-stage ML candidate generation, feature hydration, scoring, and diversity re-ranking (ads, search, recommendations).
- **Gate Analysis:** Fails **Gate 2 (Non-Reducibility)**. Multi-stage ranking is a compositional pipeline combining **Archetype X (Search/ANN Retrieval)**, **Archetype III (Feature Derived Views)**, and **Archetype XIII (Offline Model Training)**.
- **Verdict:** **Retain as Multi-Archetype Composition Pattern.**
