# Benchmark Exercise Inventory, Three-Tier Execution Track & Staff Scoring Rubric

**Status:** Established Practice & Assessment Specification (Version 1.0)  
**Scope:** 28 representative system design exercises (14 single-archetype drills + 14 multi-archetype industrial compositions), the Tier A / B / C practice track, and the quantitative Staff-level architectural rubric.

---

## 1. Three-Tier Exercise Execution Track

Practice without structured progression devolves into passive reading or unstructured whiteboarding. Every exercise in the benchmark catalog executes across three progressive tiers:

| Tier | Mode | Time Box | Core Objective | Required Artifacts |
| :--- | :--- | :--- | :--- | :--- |
| **Tier A — Guided Worked Solutions** | Open-book study & active reconstruction | 60–90 min | Internalize the 9-step reasoning sequence, seam invariants, and capacity math using worked references (Part IV Chapters 16–19). | Annotated 9-step derivation diagram + explicit invariant-to-mechanism map. |
| **Tier B — Independent Timed Attempts** | Closed-book under interview constraints | 45 min (single-archetype) or 60 min (multi-archetype) | Synthesize a defensible design under deliberate prompt ambiguity without referencing notes. | Complete written 9-step artifact: APIs, data model, sizing envelope, seam diagram, and failure probes. |
| **Tier C — Post-Exercise Architectural Review** | Adversarial audit & rubric scoring | 30 min | Falsify the Tier B design using reverse failure injection, score objectively on the 5-dimension rubric, and isolate specific gaps. | Completed rubric scorecard + targeted remediation drill on the lowest-scoring dimension. |

---

## 2. The 28-Exercise Benchmark Inventory

### Part A — Single-Archetype Core Drills (Exercises E01–E14)
Each drill isolates one established archetype from Series II, forcing deep mastery of its governing invariant, Start-Simply gate, and primary failure counterexample.

| ID | Exercise Prompt | Target Archetype | Primary Domain | Deliberate Ambiguity to Clarify | Key Disqualifying Assumption |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **E01** | Resumable Multi-GB Artifact & Media Upload Service | **I** (Large Object Storage) | Domain I | Deduplication scope (single vs. cross-tenant); retention & CDN cache invalidation | Streaming multi-GB payloads through stateless app server RAM |
| **E02** | High-Throughput Clickstream & Telemetry Collector | **II** (High-Write Ingestion) | Domain II | Ordering scope (global vs. per-session); acceptable crash-loss window | Writing raw events synchronously into random-I/O relational rows |
| **E03** | Real-Time Sliding-Window Ad Click & Billing Meter | **III** (Aggregation & Views) | Domain II | Late-arriving mobile events horizon; exact billing vs. approximate display | Grouping strictly by wall-clock processing time without watermarks or deduplication |
| **E04** | Flash-Sale Seat / SKU Reservation Gate | **IV** (Contended Allocation) | Domain III | Hold TTL duration; multi-seat atomicity; acceptable queue wait | Check-then-act `SELECT` followed by separate `UPDATE` without CAS/fencing |
| **E05** | Multi-Tier Webhook & Follower Broadcast Engine | **V** (Fan-Out) | Domain II | Maximum subscriber degree skew; slow/failing webhook retry policy | Synchronous fan-out blocking the publisher HTTP request |
| **E06** | Globally Replicated Key-Value Configuration Store | **VI** (Partitioned & Replicated State) | Domain III | Read consistency (linearizable vs. bounded stale); cross-region failover RPO | Assuming $R + W > N$ holds under sloppy quorums or unchecked wall-clock read leases |
| **E07** | Multi-Step Order Fulfillment & Refund Orchestrator | **VII** (Durable Workflow) | Domain IV | External payment/shipping idempotency contracts; manual escalation window | Dual-writing DB state and queue message without Transactional Outbox |
| **E08** | Offline-Capable Collaborative Checklist / Canvas | **VIII** (Real-Time Sync) | Domain V | Max concurrent editors per room; offline conflict resolution semantics | Locking document globally or relying on naive Last-Write-Wins for concurrent text edits |
| **E09** | Nearby Moving Courier Discovery & ETA Estimator | **IX** (Geospatial & Routing) | Domain VI | Ping frequency; straight-line vs. road-network ETA accuracy requirement | Querying a single cell without boundary covering or ignoring stale offline TTLs |
| **E10** | Multi-Tenant Full-Text & Semantic Document Search | **X** (Search & Retrieval) | Domain VI | Indexing visibility SLA; ACL filtering scope; deep pagination rules | Treating the search cluster as the authoritative system of record |
| **E11** | Transitive Group-Based Authorization Service (Zanzibar) | **XI** (Graph Traversal) | Domain VI | Max group nesting depth; ACL revocation freshness ("New Enemy" tolerance) | Unbounded recursive traversal without cycle detection or causal freshness tokens |
| **E12** | Multi-Tenant GPU Training Job Cluster Scheduler | **XII** (Scheduling & Placement) | Domain IV | Gang-scheduling requirements; preemption policy; multi-tenant fairness quotas | Scheduling partial GPU subsets without atomic gang reservation (deadlock) |
| **E13** | Petabyte-Scale Daily Click-Attribution Join Pipeline | **XIII** (Distributed Compute) | Domain VII | Key skew distribution (bot/null traffic); idempotent re-run visibility | Writing directly to live output directories without atomic staging commits |
| **E14** | Multi-Tenant Hierarchical Folder & ACL Metadata Engine | **XIV** (Hierarchical Namespace) | Domain I | Concurrent folder move frequency; subtree depth bounds | Checking ancestry under Snapshot Isolation without ancestor locking (cross-move cycle) |

### Part B — Multi-Archetype Industrial Composition Benchmarks (Exercises E15–E28)
Each benchmark composes 3 to 5 archetypes across domain seams and tests Staff-level trade-off and failure reasoning.

| ID | Industrial Benchmark Problem | Dominant Archetype(s) | Secondary Composed Archetypes | Critical Seam Under Audit | Tier A Worked Reference |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **E15** | Multi-Tenant Distributed Logging & Alerting Platform | **II** + **I** | **III**, **X** | Noisy-tenant ingress isolation $\rightarrow$ immutable chunk flush | [Chapter 16.1](../manuscript/part-04-composition/chapter-16-data-intensive-systems.md) |
| **E16** | Global Cloud File Storage & Sync (Google Drive) | **I** + **XIV** | **VI**, **V**, **X** | CAS delta chunks $\rightarrow$ cycle-safe atomic namespace moves | [Chapter 16.2](../manuscript/part-04-composition/chapter-16-data-intensive-systems.md) |
| **E17** | Flash-Sale Ticket Reservation System (Ticketmaster) | **IV** | **VII**, **V**, Edge Waiting Room | Short-lived seat CAS hold $\rightarrow$ async payment & refund Saga | [Chapter 17.1](../manuscript/part-04-composition/chapter-17-transactional-and-coordinated-systems.md) |
| **E18** | Idempotent Multi-Currency Payment Ledger (Stripe-class) | **VI** + **VII** | **IV**, **III**, **XIII** | Idempotency gate + double-entry ledger $\rightarrow$ async PSP capture | [Chapter 17.2](../manuscript/part-04-composition/chapter-17-transactional-and-coordinated-systems.md) |
| **E19** | Real-Time Collaborative Document Workspace (Google Docs) | **VIII** | **VI**, **XIV**, **V**, **I** | Fenced room coordinator $\rightarrow$ durable op-log & viewer fan-out | [Chapter 18.1](../manuscript/part-04-composition/chapter-18-messaging-and-interactive-systems.md) |
| **E20** | Power-Law Social Feed & Timeline (X / LinkedIn) | **V** + **XI** | **II**, **III**, **X**, **I** | Hybrid push/pull celebrity boundary + read-time block filtering | [Chapter 18.2](../manuscript/part-04-composition/chapter-18-messaging-and-interactive-systems.md) |
| **E21** | Global Ride-Hailing Dispatch & ETA Platform (Uber) | **IX** + **IV** | **II**, **VI**, **VII**, **XIII** | Stale H3 discovery $\rightarrow$ linearizable fenced driver claim | [Chapter 19.1](../manuscript/part-04-composition/chapter-19-computation-search-platform-systems.md) |
| **E22** | Multi-Tenant Cluster Orchestrator (Kubernetes / Borg) | **XII** | **VI**, **VII**, **IV** | Optimistic CAS placement $\rightarrow$ sink-fenced worker execution | [Chapter 19.2](../manuscript/part-04-composition/chapter-19-computation-search-platform-systems.md) |
| **E23** | Global Video Publishing & Adaptive Streaming (YouTube) | **I** | **VII**, **III**, **X**, **II** | Multipart upload completion $\rightarrow$ transcoding DAG & CDN manifest | [Chapter 20.1](../manuscript/part-04-composition/chapter-20-multi-archetype-reference-architectures.md) |
| **E24** | Distributed Rate Limiter & Adaptive Load-Shedding Gateway | **IV** / Candidate XV | **VI**, **III**, **V** | Local low-latency quota approximation vs. global over-admission error | Tier B Timed Benchmark |
| **E25** | Global End-to-End Encrypted Chat & Presence Platform | **VIII** + **II** | **VI**, **I**, **V** | Per-conversation ordering + offline device fan-out + media blob separation | Tier B Timed Benchmark |
| **E26** | Multi-Region E-Commerce Inventory, Cart & Checkout | **IV** + **VII** | **X**, **VI**, **III** | Stale catalog search availability $\rightarrow$ strict checkout inventory claim | Tier B Timed Benchmark |
| **E27** | Distributed Web Crawler & Freshness-Aware Search Index | **X** + **XII** | **II**, **I**, **VI** | Politeness-bounded frontier scheduling $\rightarrow$ versioned index ingestion | Tier B Timed Benchmark |
| **E28** | Real-Time Fraud Detection & Feature-Scoring Pipeline | **II** + **III** | **XI**, **XIII**, **VI** | Sub-50 ms sliding-window velocity features $\rightarrow$ graph ring lookup | Tier B Timed Benchmark |

---

## 3. Tier C Staff-Level Architectural Scoring Rubric

Grade every Tier B timed attempt strictly across five dimensions (1–4 scale; max 20 points). A **Staff-Ready** score requires $\ge 16/20$ with **zero dimensions below 3** and **zero disqualifying anti-patterns**.

| Dimension | 1 — Insufficient | 2 — Mid-Level | 3 — Senior | 4 — Staff+ |
| :--- | :--- | :--- | :--- | :--- |
| **1. Problem Framing & Invariants** | Jumps straight to boxes; omits NFRs and invariants. | Lists generic NFRs ("highly available") without quantifying workload or invariants. | Quantifies QPS/latency/storage and isolates authoritative vs. derived state clearly. | Explicitly states exact safety/liveness invariants, clarifies deliberate ambiguities, and enforces the Start-Simply gate. |
| **2. Mechanism & Archetype Derivation** | Name-drops technologies (Kafka, Redis) without explaining causal mechanics. | Picks plausible archetypes heuristically but over-engineers simple paths. | Derives data structures and protocols causally from physical bounds and workload skew. | Proves why minimal mechanisms preserve invariants, evaluates concrete alternatives, and rejects unnecessary distributed complexity. |
| **3. Cross-Archetype Seam Safety** | Leaves ownership blurred; uses caches/indexes as truth or ignores dual-writes. | Separates services cleanly on happy path but misses cross-service atomicity. | Enforces Transactional Outbox/CDC, explicit consistency contracts, and co-located shard keys. | Closes every seam mathematically: sink-validated fencing tokens, idempotent external RPCs, and explicit freshness/compensation bounds. |
| **4. Reverse Failure & Operational Audit** | No failure analysis beyond "add load balancer and replicas." | Mentions single-node failover and basic retries. | Analyzes partitions, hot keys, backpressure, retry jitter, and core SLIs/SLOs. | Injects adversarial failure counterexamples (GC lease expiry, asymmetric split-brain, skew OOM, late payment) and designs graceful degradation + blast-radius isolation. |
| **5. Engineering Economics & Evolution** | Static hyperscale diagram with zero cost or rollout realism. | Mentions cost or migration briefly when prompted. | Identifies primary cost drivers and describes a clean phased rollout. | Articulates Startup $\rightarrow$ Enterprise $\rightarrow$ NALSD evolution, FinOps levers (egress, RAM, GPU), zero-downtime migration (CDC/shadow reads), and organizational ownership. |

### Automatic Disqualifying Anti-Patterns (Cap Score at $\le 2$ in Affected Dimension)
1. **Unprotected Dual-Write:** Committing to a database and publishing to a queue in two uncoordinated calls without an outbox/CDC recovery path.
2. **Search/Cache as System of Record:** Storing authoritative financial, booking, or ownership state solely in an inverted search index or evictable cache.
3. **Unfenced Leases Under Concurrency:** Claiming a Redis lock or TTL lease prevents double-execution without sink-side monotonic fencing validation.
4. **Holding Database Locks Across External RPCs:** Keeping relational transactions open while calling third-party payment or shipping APIs.
5. **Unbounded Skew Blindness:** Proposing pure fan-out-on-write for celebrities, single-shard locks for global counters, or unsalted joins on skewed keys.
