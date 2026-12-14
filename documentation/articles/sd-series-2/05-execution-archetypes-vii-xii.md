# Chapter 10. Execution & Resource Management Archetypes

**Status:** Established Archetypes (VII, XII) + Candidate Extensions Boundary Analysis  
**Root Domain:** Domain IV — Execution & Resource Management

Domain IV governs how work executes over time across unreliable infrastructure. **Archetype VII** preserves logical progress across multi-step business or infrastructure workflows spanning minutes to months; **Archetype XII** packs heterogeneous computational tasks onto finite physical machines while enforcing hard placement and fairness constraints.

---

## Archetype VII: Durable Workflow & Asynchronous Orchestration

**Status:** Established

### 1. Recurring Problem & Signature
Coordinating multi-step operations spanning heterogeneous external services, long waits (seconds to weeks), human approvals, and failure-prone RPCs where a single ACID database transaction cannot span the participating systems.

- **Recognition Triggers:** Order fulfillment, payment settlement and refunds, media transcoding pipelines, cloud infrastructure provisioning, loan underwriting, multi-service Sagas.

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** Moderate-to-high concurrency of independent workflow instances ($10^3\text{--}10^7$ active workflows simultaneously); long wall-clock lifetimes with sparse state transitions interleaved with sleep timers and external callbacks.
- **Physical Constraints:** Workers crash mid-step, networks duplicate or drop RPC responses (ambiguous failure outcomes), and external APIs do not participate in distributed two-phase commit (XA/2PC).

### 3. Correctness Invariants & Guarantees
1. **Valid State Machine Transitions:** A workflow instance only transitions along legal edges defined by its state graph; no step executes twice with conflicting side effects.
2. **Crash-Recoverable Progress (Forward Recovery or Compensation):** Every initiated workflow reaches either a committed terminal state or a deterministically compensated rollback state—never an orphaned half-finished limbo.
3. **Dual-Write Elimination:** Persisting local state changes and enqueueing the next outbound command occur atomically so crashes cannot drop or orphan downstream tasks.

### 4. Foundational Principles
- **Externalized Execution State:** Progress resides in a durable append-only history log or relational state table, not in volatile process memory or thread call stacks.
- **Idempotency at Every Side-Effect Boundary:** Because at-least-once task dispatch is unavoidable under network uncertainty, every activity must accept a deterministic idempotency key (`workflow_id + step_id + attempt_epoch`).

### 5. Architectural Structure & Responsibility Boundaries
- **Workflow State / History Store:** Durable datastore (**Archetype VI**) persisting workflow execution events, active timers, and state transitions.
- **Orchestrator / Timer Service:** Advances state machines upon step completion or timer expiry, enqueueing ready tasks to durable task queues.
- **Stateless Activity Workers:** Execute external RPCs/side effects, renew heartbeats for long-running tasks, and report idempotent completion tokens back to the orchestrator.
- **Transactional Outbox / Relay:** Atomically commits local state transitions alongside outbound command records in the same database transaction before relaying to **Archetype II**.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Saga Pattern (Orchestration vs. Choreography):** Decomposes a distributed transaction into local ACID steps $T_1, T_2, \dots, T_n$ paired with semantic compensating actions $C_{n-1}, \dots, C_1$. A designated *pivot transaction* separates the compensable prefix from the retriable suffix (which must retry until success).
- **Event-Sourced Deterministic Replay (Temporal / Cadence model):** Persists every activity result and timer fire as an immutable history event; after a worker crash, a replacement worker replays the workflow code deterministically against recorded history to reconstruct exact local variables without re-executing completed side effects.
- **Transactional Outbox + Idempotent Receiver:** Eliminates the classic dual-write failure (`DB commit` followed by crash before `queue publish`). Consumers record processed `message_id`s inside the target state transaction to discard redeliveries.
- **Exponential Backoff with Full Jitter & Dead-Letter Quarantine:** Prevents retry storms against degraded downstream APIs while isolating permanently non-retriable failures for operator intervention.

### 7. Scaling Behavior & Capacity Limits
- **History Size Growth:** Long-running cyclic workflows accumulate unbounded event histories, slowing deterministic replay. *Mitigation:* Periodic checkpointing / `Continue-As-New` rolling state snapshots into a fresh execution ID.
- **Timer Storm Hotspots:** Scheduling $10^6$ billing workflows to fire at `00:00:00 UTC` saturates timer polling shards. *Mitigation:* Time-bucketed hierarchical timer wheels with deterministic jitter.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Ambiguous RPC Timeout (Did the Payment Charge Succeed?):** A worker calls `Stripe.charge()` and the TCP connection resets before the response arrives. Naive retry double-charges the customer. *Mitigation:* Pass a workflow-scoped `idempotency_key` to the external API; on retry, the provider returns the original outcome rather than charging twice.
- **Non-Deterministic Replay Drift:** Deploying updated workflow code that inserts a new activity step before an old one causes replaying in-flight executions to mismatch recorded history. *Mitigation:* Explicit workflow versioning gates (`GetVersion`) or side-by-side worker task queues per workflow version.
- **Stalled Activity Worker Without Heartbeat:** A worker hangs silently while processing a 30-minute video transcode. *Mitigation:* Separate `schedule-to-start`, `start-to-close`, and `heartbeat` timeouts so dead workers are detected in seconds without prematurely killing healthy long jobs.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** A relational `jobs` / `workflows` table with an explicit `status` enum, `next_run_at` timestamp, `version` column, and a `SELECT ... FOR UPDATE SKIP LOCKED` poller before adopting a dedicated workflow cluster (Temporal/Step Functions).
- **Orchestration vs. Choreography:** Central orchestration makes state transitions, timeouts, and compensations observable in one place; event choreography reduces central coupling at the cost of hidden cyclic dependencies and painful failure debugging.

### 10. Composition with Other Archetypes
- Consumes confirmed reservation holds from **Archetype IV (Contended Resource Allocation)** (e.g., Ticketmaster checkout and Uber trip lifecycle).
- Triggers batch jobs in **Archetype XIII** and transcodes bulk objects stored in **Archetype I (Large Object Storage)**.
- Persists execution history atop **Archetype VI (Partitioned & Replicated State)**.

### 11. Real-World Applications & Reference Systems
- Temporal / Cadence, AWS Step Functions, Apache Airflow (DAG orchestration), Stripe Payment Intents / Order Sagas, Uber trip execution engine.

---

## Archetype XII: Scheduling & Resource Placement

**Status:** Established

### 1. Recurring Problem & Signature
Assigning heterogeneous computational workloads (containers, VMs, batch tasks, ML training jobs) onto finite pools of multi-dimensional physical resources (CPU, RAM, GPU, disk, network bandwidth) while honoring hard placement constraints, priorities, and multi-tenant fairness.

- **Recognition Triggers:** Cluster bin-packing, multi-tenant quota fairness, gang scheduling (all-or-nothing GPU pods), anti-affinity across failure domains, preemption under priority tiers.

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** Mixed workloads—long-running latency-sensitive services (high priority, strict anti-affinity) co-located with short, bursty batch jobs (high churn rate: thousands of placements/sec).
- **Constraints:** Multi-dimensional vector bin-packing is NP-hard; cluster state changes continuously while scheduling decisions are computed.

### 3. Correctness Invariants & Guarantees
1. **Hard Placement & Capacity Integrity:** No committed placement may violate hard constraints (overcommitting guaranteed memory, placing replicas in the same fault zone under strict anti-affinity, or mismatching GPU hardware).
2. **Authoritative Commit Validation (No Stale Double-Placement):** Concurrent schedulers operating on stale cluster snapshots must never both commit allocations that overbook the same node.
3. **Starvation Freedom & Priority Monotonicity:** High-priority workloads preempt lower-priority work cleanly, while eligible lower-priority queues are protected from indefinite starvation via aging or fair-share floors.

### 4. Foundational Principles
- **Feasibility Filtering vs. Scoring Separation:** Splitting scheduling into deterministic hard-constraint filtering (*predicates*) followed by heuristic optimization (*scoring/priorities*) prevents soft preferences from violating safety invariants.
- **Optimistic Concurrency vs. Pessimistic Locking:** Serializing all cluster placements through a single global lock bounds throughput; optimistic shared-state schedulers trade occasional commit conflicts for orders-of-magnitude higher placement parallelism.

### 5. Architectural Structure & Responsibility Boundaries
- **Cluster State Store:** Strongly consistent store (**Archetype VI**) holding node capacities, active allocations, resource versions, and pod/task specs.
- **Scheduler Control Plane:** Maintains in-memory cluster cache, ready/priority queues, filtering/scoring pipeline, and preemption evaluator.
- **Node Agent (Kubelet / Borglet):** Enforces cgroup/OS isolation locally, reports node health via heartbeats, and executes container lifecycle transitions.
- **Boundary Distinction:** **Archetype XII** decides *where and when* compute executes; **Archetype VII** tracks *multi-step business workflow semantics*; **Archetype IV** owns fine-grained *user-facing resource inventory*.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Scheduler Topologies:**
  - *Monolithic (Kubernetes kube-scheduler, Borg):* Single serialized decision loop with sub-cluster sampling (`percentageOfNodesToScore`) to bound per-pod latency.
  - *Two-Level (Apache Mesos):* Central resource manager makes pessimistic resource offers to independent framework schedulers; struggles with gang scheduling and global optimization.
  - *Shared-State Optimistic (Google Omega, Nomad):* Multiple concurrent schedulers compute placements against local state snapshots and commit atomically via CAS/version checks against the central state cell.
- **Dominant Resource Fairness (DRF):** Generalizes max-min fairness to multiple resource dimensions (CPU, RAM, GPU) by equalizing each tenant's *dominant share*—the maximum fraction of any single cluster resource that tenant consumes.
- **Gang Scheduling / Coscheduling:** Reserves slots for all $N$ tasks of a distributed ML/MPI job atomically (with reservation timeout) to prevent cluster deadlocks where two half-scheduled jobs wait forever for each other's remaining GPUs.

### 7. Scaling Behavior & Capacity Limits
- **Scoring Latency Explosion:** Evaluating every node in a 50,000-node cluster for every pod causes scheduling throughput to collapse. *Mitigation:* Equivalence classes (cache predicate results for identical pod specs) and bounded random node sampling.
- **Fragmentation & Stranded Resources:** Bin-packing small CPU-heavy jobs alongside RAM-heavy jobs leaves unusable "resource holes" (e.g., idle GPUs on nodes with zero free RAM). *Mitigation:* Packing heuristics (dot-product / MostAllocated for batch, LeastAllocated for spreading services) and descheduling/rebalancing.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Stale Worker Outlives Lease (Split-Brain Execution):** A worker node loses contact with the control plane; the scheduler reschedules its task onto Node B, while the partitioned Node A keeps running the original instance and writing to shared storage. *Mitigation:* Fencing tokens issued per placement epoch validated at every protected storage/network sink.
- **Preemption Cascade (Priority Thrashing):** Evicting a medium-priority job triggers a controller to recreate it elsewhere, causing cascading evictions across an overloaded cluster. *Mitigation:* Pod Disruption Budgets (PDBs), preemption rate limits, and priority-class admission quotas.
- **Gang Scheduling Deadlock:** Two 8-GPU jobs each hold 4 GPUs on an 8-GPU cluster and block indefinitely waiting for the remaining 4. *Mitigation:* Atomic reserve-or-back-off timeouts with priority-ordered queue heads.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** A transactional task table with stateless worker pools pulling via `SKIP LOCKED`, or managed cluster scheduling (Kubernetes / Cloud Run) with default predicates before authoring custom placement engines.
- **Bin-Packing Utilization vs. Fault Spreading:** Tight bin-packing reduces cloud spend by minimizing active nodes, but increases blast radius when a node fails and reduces burst headroom.

### 10. Composition with Other Archetypes
- Persists cluster topology and allocation state in **Archetype VI (Partitioned & Replicated State)**.
- Places compute executors for **Archetype XIII (Distributed Computation)** and activity workers for **Archetype VII (Durable Workflow)**.
- Relies on **Archetype IV (Contended Allocation)** fencing semantics at the state-commit boundary.

### 11. Real-World Applications & Reference Systems
- Google Borg / Omega, Kubernetes `kube-scheduler` + Kueue, HashiCorp Nomad, Apache YARN / Mesos, Slurm HPC scheduler.

---

## Candidate Extensions Boundary Analysis (Domain IV)

### Candidate 8: Distributed Task Execution & Job Queues
- **Proposed Scope:** Background async worker queues (Sidekiq, Celery, Cloud Tasks) handling single-step deferred execution with retries.
- **Gate Analysis:** Fails **Gate 1 (Distinct Invariant Space)**. Single-step job queues are the degenerate one-step base case of **Archetype VII (Durable Workflow)** backed by **Archetype II (Logs/Queues)**.
- **Verdict:** **Retain as Specialization / Sub-Pattern.**

### Candidate 9: Dependency-Aware Execution & DAG Scheduling
- **Proposed Scope:** Static/dynamic task dependency graphs (Airflow, Dagster, Bazel) executing tasks in topological order.
- **Gate Analysis:** Fails **Gate 1 (Distinct Invariant Space)**. Dependency ordering (acyclicity + upstream completion preconditions) is a structural mode of **Archetype VII (Durable Workflow)** for orchestration and **Archetype XIII (Distributed Computation)** for data-parallel execution stages.
- **Verdict:** **Retain as Specialization / Sub-Pattern.**
