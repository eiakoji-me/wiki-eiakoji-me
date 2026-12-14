# Chapter 15. Methodology for Solving System Design Problems

**Status:** Established Playbook (Version 1.0)  
**Scope:** The Staff-level nine-step architectural reasoning playbook, back-of-the-envelope capacity bounds, and the interleaved practice cadence.

---

## 15.1. Why Ad-Hoc Design Fails Under Time and Production Pressure

Engineers who understand distributed-systems primitives in isolation frequently fail when asked to design a complete system under a 45-minute interview clock or an ambiguous production RFC. The failure rarely stems from missing knowledge of Raft, Kafka, or Redis; it stems from jumping prematurely into component boxes before establishing the workload signature, invariants, and ownership seams.

A defensible design process enforces a deterministic reasoning order—from functional boundaries down to invariants and mechanisms, and backward through failure injection and engineering economics.

---

## 15.2. The Staff-Level Nine-Step Architectural Reasoning Playbook

Every design problem—whether a production architecture review or a Staff-level interview—executes the following nine steps sequentially, with explicit exit gates at each step:

| Step | Phase | Core Questions Answered | Concrete Deliverable / Exit Gate |
| :--- | :--- | :--- | :--- |
| **1. Problem Interpretation** | Framing | Who are the actors? What are the exact functional APIs? What is explicitly out of scope? | Scoped actor list, core use cases, and system trust boundaries. |
| **2. Requirements & Constraints** | Framing | What are the quantitative traffic, latency, durability, consistency, and freshness bounds? | Declared NFR budget (p99 latency, availability, RPO/RTO, consistency model). |
| **3. Problem Classification** | Classification | Which of the 7 Root Domains (Series I) govern the hard constraints? | Dominant domain + secondary domains with explicit seam boundaries. |
| **4. Archetype Recognition** | Nomination | Which of the 14 Archetypes (Series II) match the workload cues? | Nominated primary and secondary candidate archetypes. |
| **5. First-Principles Derivation** | Proof | What must never be violated? Does a simpler Start-Simply baseline suffice? | Formal invariant list + minimal justified mechanisms (rejecting unjustified complexity). |
| **6. Architectural Composition** | Blueprint | Who owns authoritative state vs. derived views? How do components communicate across seams? | Component topology, data models, API contracts, and seam invariants. |
| **7. Capacity & Technology Selection** | Sizing | What are the QPS, memory, disk IOPS, network bandwidth, and shard counts? Which concrete engines match? | Back-of-the-envelope capacity envelope + mechanism-grounded tech justification. |
| **8. Failure & Operational Analysis** | Reverse Audit | What breaks under asymmetric partitions, GC pauses, clock skew, hot keys, and retry storms? | Failure mode matrix, recovery paths, SLIs/SLOs, and security/auth controls. |
| **9. Staff-Level Architectural Judgment** | Synthesis | What alternatives were rejected? How does this evolve from startup to enterprise to NALSD? | Explicit trade-offs, zero-downtime migration path, cost/FinOps drivers, and governance boundaries. |

```mermaid
flowchart LR
    S1["1. Interpret"] --> S2["2. Constraints"]
    S2 --> S3["3. Classify Domains"]
    S3 --> S4["4. Nominate Archetypes"]
    S4 --> S5["5. Derive Invariants"]
    S5 --> S6["6. Compose Seams"]
    S6 --> S7["7. Size Capacity"]
    S7 --> S8["8. Reverse Failure Audit"]
    S8 --> S9["9. Staff Judgment"]
    S8 -.->|"Invariant Violated"| S5
```

---

## 15.3. Executing Each Step With Precision

### Step 1: Problem Interpretation
Strip marketing language and isolate three boundaries:
- **Actors & Clients:** Human interactive clients (mobile/browser over lossy WAN), internal microservices, batch producers, or third-party webhooks.
- **Core Functional Paths:** Limit initial scope to the 2–3 critical read/write paths that drive the hardest architectural tension (e.g., *search availability* and *book seat*, not user profile settings).
- **Explicit Exclusions:** Name what is out of scope (e.g., billing reconciliation UI, tax calculation) so design time concentrates on governing bottlenecks.

### Step 2: Requirements & Constraints
Quantify the workload before drawing any storage box:
- **Throughput & Asymmetry:** Average vs. peak write QPS and read QPS (include burst multipliers: flash sales or push notifications routinely spike $10\times\text{--}100\times$ above average).
- **Latency & Freshness:** Distinguish synchronous interactive p99 targets (e.g., $<100\text{ ms}$) from acceptable asynchronous propagation lag (e.g., search visibility $\le 5\text{ s}$).
- **Correctness Contract:** State where strong linearizability is mandatory (inventory claims, ledgers) vs. where bounded eventual consistency is superior (view counters, feeds).

### Step 3 & Step 4: Classification and Candidate Nomination
Anchor each critical path in its root problem domain from Series I, then nominate candidate archetypes from Series II. Separate the **dominant archetype** (whose failure violates core correctness or economics) from **supporting archetypes**.

### Step 5: First-Principles Derivation & Start-Simply Gate
Before introducing distributed machinery, apply the **Start-Simply Gate**:
1. State the exact invariants that must hold (e.g., *no two bookings claim the same seat*, *committed writes survive single-zone failure*).
2. Test whether a single vertically scaled ACID relational database + managed object storage satisfies the measured capacity envelope.
3. Introduce partitioning, logs, caches, or consensus *only* where a calculated physical bound (IOPS, memory, bandwidth, or fault domain) proves the simpler baseline fails.

### Step 6: Architectural Composition & Seam Ownership
Define every cross-archetype seam explicitly:
- **System of Record:** Exactly one authoritative store owns each entity's ground truth.
- **Derived Projections:** Search indexes, spatial grids, caches, and materialized views are explicitly marked rebuildable and non-authoritative.
- **Boundary Protocols:** Specify atomic outbox/CDC links between authoritative writes and asynchronous consumers, plus monotonic fencing tokens between lease holders and storage sinks.

### Step 7: Back-of-the-Envelope Capacity Sizing
Capacity calculations exist to expose physical bottlenecks—not to produce false multi-decimal precision. Use order-of-magnitude hardware anchors:

| Resource | Order-of-Magnitude Engineering Bound | Calculation Formula |
| :--- | :--- | :--- |
| **Seconds per Day** | $\approx 10^5\text{ s}$ ($86{,}400\text{ s}$) | $\text{Avg QPS} \approx \text{Daily Events} / 10^5$ |
| **Little's Law (Concurrency)** | $L = \lambda \cdot W$ | $\text{In-flight requests} = \text{QPS} \times \text{Latency (s)}$ |
| **Single-Node NVMe / DB** | $\approx 10^4\text{--}5 \times 10^4\text{ random IOPS}$; $1\text{--}10\text{ TB}$ working SSD | $\text{Shards} \ge \max(\text{Peak IOPS}/\text{Node IOPS}, \text{Data}/\text{Node Storage}) \times 2$ (headroom) |
| **Single-Node DRAM Cache** | $64\text{--}256\text{ GB}$ usable per instance; $\approx 10^5\text{ ops/s}$ per core | $\text{Cache Nodes} = \text{Hot Working Set} / \text{Usable RAM}$ |
| **Network Egress** | $10\text{ Gbps} \approx 1.25\text{ GB/s}$ ($\approx 10\text{ Gbps}$ NIC practical ceiling $\approx 1\text{ GB/s}$) | $\text{Bandwidth} = \text{QPS} \times \text{Payload Bytes}$ |
| **Storage Retention** | $\text{Total Bytes} = \text{Write Rate} \times \text{Record Size} \times \text{Retention} \times \text{Replication Factor}$ | Apply erasure coding ($1.4\times$) for immutable blobs, $3\times$ for quorum logs |

### Step 8: Reverse Failure & Operational Analysis
Attack the proposed architecture backward using five mandatory fault probes:
1. **Network Partition & Split-Brain:** What happens if the primary node is isolated from replicas while still reachable by clients?
2. **Process Pause & Stale Lease:** What happens if a worker pauses for 15 seconds during GC after acquiring a lock or lease?
3. **Hot-Key / Partition Skew:** What happens if 30% of traffic targets a single tenant, celebrity, or flash-sale SKU?
4. **Downstream Saturation & Retry Storm:** When a storage tier slows down by $5\times$, do retries multiply load into a collapse, or do bounded queues, timeouts, jittered backoff, and adaptive load shedding isolate the fault?
5. **Observability & Security:** Which exact SLIs (p99 latency, consumer lag, fencing rejections, error budget burn) alert before user impact? Where are authz, encryption, and tenant isolation enforced?

### Step 9: Staff-Level Architectural Judgment
Close with the strategic dimensions distinguishing Senior from Staff+ engineering:
- **Evolutionary Path (Startup $\rightarrow$ Enterprise $\rightarrow$ NALSD):** Show what ships in Month 1 vs. what gets extracted once measured bottlenecks trigger migration (e.g., Strangler Fig, dual-write + CDC backfill, shadow reads).
- **Engineering Economics (TCO / FinOps):** Identify the dominant cost line item (CDN egress, cross-AZ traffic, DRAM footprint, GPU idle time) and the highest-leverage cost control.
- **Organizational & Governance Fit:** Align service boundaries with team ownership (Conway's Law) and state which invariants require automated contract tests or ADRs.

---

## 15.4. Curriculum Interleaving & Study Cadence

Mastering system design requires tight feedback loops between theory and timed synthesis rather than reading passively from cover to cover.

```mermaid
flowchart LR
    A["1. Study Root Domain (Series I)"] --> B["2. Derive Relevant Archetypes (Series II)"]
    B --> C["3. Execute Representative Exercise (Series III)"]
    C --> D["4. Reverse Audit & Rubric Scoring"]
    D -.->|"Isolate Weak Invariant / Seam"| A
```

### Weekly Interleaving Protocol
1. **Domain & Archetype Pairing (2 sessions):** Read one Root Domain (Series I) alongside its anchored Archetypes (Series II), focusing on physical bounds and failure counterexamples.
2. **Applied Exercise Execution (2 sessions):** Run one Tier A guided study or one Tier B timed 45-minute exercise mapped to that domain, writing out all 9 steps explicitly without consulting reference notes during the timer.
3. **Tier C Post-Exercise Audit (1 session):** Score the artifact strictly against the 5-dimension Staff rubric (see [`exercises/exercise-catalog-and-rubric.md`](../../exercises/exercise-catalog-and-rubric.md)), log missed invariants or sizing errors, and re-run only the failed seam.
4. **Independent Complementary Track (DSA):** Maintain data structures and algorithms practice on a separate, decoupled schedule; do not dilute system design architectural reasoning blocks with LeetCode drills or vice versa.
