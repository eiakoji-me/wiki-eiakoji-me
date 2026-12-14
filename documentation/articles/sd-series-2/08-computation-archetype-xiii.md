# Chapter 13. Computation & Optimization Archetypes

**Status:** Established Archetype (XIII) + Candidate Extensions Boundary Analysis  
**Root Domain:** Domain VII — Computation & Optimization

Domain VII governs large-scale algorithmic transformations whose memory, CPU, or dataset footprints exceed single-machine limits by orders of magnitude. **Archetype XIII** structures data-parallel computation around deterministic lineage, explicit network shuffle boundaries, and idempotent sink commits.

---

## Archetype XIII: Distributed Computation & Analytics

**Status:** Established

### 1. Recurring Problem & Signature
Executing batch or micro-batch analytical transformations, relational joins, feature engineering, index builds, or iterative graph/ML computations over terabytes to petabytes of data across hundreds to thousands of commodity workers.

- **Recognition Triggers:** Dataset exceeds single-server RAM/disk ($>1\text{ TB}$), all-to-all aggregations/joins (`GROUP BY`, `JOIN`, `SORT`), tolerance for seconds-to-hours latency in exchange for massive aggregate throughput.

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** High-throughput sequential columnar scans followed by heavy cross-node network data exchanges (**shuffles**) and bulk immutable output writes.
- **Physical Constraints:** At 1,000+ workers, individual machine failure and network stragglers during a multi-hour job are normal events, not rare exceptions; cross-rack bisection bandwidth is the primary bottleneck during all-to-all shuffles.

### 3. Correctness Invariants & Guarantees
1. **Deterministic Lineage Reproducibility:** Re-executing any failed partition task from its immutable upstream inputs produces bit-equivalent logical output without requiring full cluster rollback.
2. **Output Idempotency & Atomic Sink Visibility:** Retried tasks or speculative duplicate attempts must never corrupt downstream tables with partial files or duplicate rows.
3. **Bounded Memory Under Spill:** Operators exceeding allocated executor RAM must spill sorted partitions gracefully to local SSD rather than crashing the job with OOM kills.

### 4. Foundational Principles
- **Move Computation to Data (or Disaggregated High-Bandwidth Scans):** Minimize network traffic by pushing predicate filters (`WHERE`), column projections (`SELECT col_a`), and partial pre-aggregations (*combiners*) as close to storage as possible before shuffling.
- **Shuffle Boundaries Define Stage Cuts:** Pipelined narrow transformations (`map`, `filter`, `project`) fuse into a single CPU pass without disk/network I/O; wide transformations (`groupByKey`, `join`, `repartition`) force materialization and all-to-all network exchange.
- **Lineage Recovery Over State Replication:** Rather than paying $3\times$ memory replication for intermediate working sets, recording the Directed Acyclic Graph (DAG) of deterministic transformations allows targeted recomputation of only lost partitions.

### 5. Architectural Structure & Responsibility Boundaries
- **Driver / Query Optimizer:** Parses logical plans, applies rule- and cost-based optimizations (predicate pushdown, join reordering, broadcast selection), splits execution into DAG stages at shuffle boundaries, and schedules tasks via **Archetype XII**.
- **Stateless Worker Executors:** Scan columnar storage splits (**Archetype I**), run vectorized operators in memory, write shuffle partition files to local SSD / disaggregated shuffle services, and stage output files.
- **Immutable Data Lake / Table Format (Iceberg, Delta Lake, Hudi):** Provides atomic snapshot metadata commits so downstream readers never observe half-written job outputs.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **DAG Stage Fusion & Vectorized Execution:** Compiles consecutive narrow operators into whole-stage codegen loops operating over columnar batches (Apache Arrow / Velox) to maximize CPU L1/L2 cache hit rates and SIMD utilization.
- **Distributed Join Strategies:**
  - *Broadcast Hash Join:* When one side fits in executor RAM (e.g., $<100\text{ MB}$), broadcast the small table to every worker and stream the petabyte table locally—zero shuffle on the large table.
  - *Shuffle Hash / Sort-Merge Join:* Hash-partition both tables by join key across $P$ reducers; Sort-Merge spills gracefully to disk when partition memory overflows.
- **Key Salting for Skew Mitigation:** When one hot join/group key holds 40% of rows, append a random salt `[0..S-1]` to the skewed key (and replicate matching small-table rows $S$ times) to split the straggler partition across $S$ workers, followed by a second-stage partial merge.
- **Speculative Execution:** Launches a duplicate backup copy of a straggler task running $>1.5\times$ slower than stage median; whichever finishes first wins via atomic staging commit.
- **Two-Phase Atomic Sink Commit (Iceberg/Delta Manifest Swap):** Workers write Parquet files into isolated staging paths; only when 100% of tasks succeed does the driver atomically commit a new table metadata snapshot pointing to the completed files.

### 7. Scaling Behavior & Capacity Limits
- **All-to-All Shuffle Amplification ($O(M \times R)$):** $M$ mappers shuffling to $R$ reducers generate $M \times R$ small network/disk blocks; without external/disaggregated shuffle consolidation (Celeborn, Magnet), random disk seeks on shuffle reads saturate cluster IOPS.
- **Amdahl's Tail Straggler Law:** If 999 tasks finish in 30 seconds and 1 skewed task takes 45 minutes, cluster utilization drops to $0.1\%$ for 44.5 minutes.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Zombie Speculative Task Overwrite:** Speculative task A stalls, task B finishes and commits, then task A wakes and writes duplicate output files into the target directory. *Mitigation:* Write to task-attempt-unique staging paths and commit exclusively via atomic table-format manifest snapshots (Iceberg/Delta), discarding uncommitted attempts.
- **Data Skew OOM Spiral:** A `NULL` or default sentinel key (`user_id = 0`) hashes 500 GB to a single reducer, exhausting memory and repeatedly failing after max retries. *Mitigation:* Adaptive Query Execution (AQE) runtime skew detection that splits oversized shuffle partitions dynamically, or explicit null-filtering/key salting.
- **Shuffle Disk Loss Cascades:** Losing a worker hosting completed shuffle map outputs forces upstream stage recomputation; under spot-instance preemptions, chained recomputations prevent jobs from ever converging. *Mitigation:* Disaggregated shuffle services or checkpointing long iterative DAG lineages to **Archetype I (Object Storage)**.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** A single modern high-memory server running DuckDB, Polars, or PostgreSQL handles datasets up to hundreds of gigabytes orders of magnitude faster and cheaper than spinning up a distributed Spark cluster (zero serialization/shuffle tax).
- **Batch (Domain VII) vs. Streaming (Domain II):** Batch maximizes compute efficiency, full relational join flexibility, and simple deterministic backfill; streaming minimizes freshness latency ($<1\text{ s}$) at the cost of continuous stateful memory management and watermark complexity.

### 10. Composition with Other Archetypes
- Reads immutable columnar datasets from and commits atomic outputs to **Archetype I (Large Object Storage)**.
- Acquires worker containers/slots from **Archetype XII (Scheduling & Resource Placement)**.
- Reconciles and backfills derived views for **Archetype III (Aggregation)** and builds offline inverted/vector indexes for **Archetype X (Search)**.

### 11. Real-World Applications & Reference Systems
- Apache Spark, Trino / Presto, Google BigQuery / Dremel, Snowflake, ClickHouse, Apache Iceberg / Delta Lake, DuckDB (single-node baseline).

---

## Candidate Extensions Boundary Analysis (Domain VII)

### Candidate 15: Distributed Graph Analytics
- **Proposed Scope:** Vertex-centric bulk synchronous parallel (BSP) engines (Pregel, GraphX) computing PageRank, connected components, and embeddings over massive static graphs.
- **Gate Analysis:** Fails **Gate 1 (Distinct Invariant Space)**. Iterative BSP graph analytics is an execution model of **Archetype XIII (Distributed Computation)** operating over graph-structured data (**Archetype XI**), preserving the exact same lineage, shuffle, and checkpoint invariants.
- **Verdict:** **Retain as Specialization / Sub-Pattern (under Archetype XIII).**

### Candidate 16: Recommendation & Decision Computation
- **Proposed Scope:** Collaborative filtering, two-tower neural retrieval, contextual bandits, feature stores.
- **Gate Analysis:** Fails **Gate 2 (Non-Reducibility)**. Production recommendation engines are Tier 6 composite systems assembling **Archetype XIII** (offline training), **Archetype X** (ANN candidate retrieval), **Archetype III** (online feature views), and **Archetype V** (feed delivery).
- **Verdict:** **Retain as Multi-Archetype Composition Pattern.**

### Candidate 17: Optimization & Constraint-Solving Systems
- **Proposed Scope:** Linear/integer programming solvers (dispatch batching, warehouse routing, ad auction pacing, airline crew scheduling).
- **Gate Analysis:** Fails **Gate 2 (Non-Reducibility)** at the distributed-systems architecture level: constraint solvers are domain-specific mathematical algorithms running inside **Archetype XII (Scheduling/Placement)** or **Archetype XIII (Distributed Computation)** execution boundaries.
- **Verdict:** **Retain as Embedded Algorithm / Domain Specialization.**
