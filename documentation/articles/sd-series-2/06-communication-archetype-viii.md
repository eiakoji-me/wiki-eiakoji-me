# Chapter 11. Communication & Interaction Archetypes

**Status:** Established Archetype (VIII) + Candidate Extensions Boundary Analysis  
**Root Domain:** Domain V — Communication & Interaction

Domain V governs network transport, session lifecycles, and bidirectional interaction under real-time latency constraints. **Archetype VIII** solves the hardest interactive problem in this domain: maintaining shared mutable state across multiple concurrently editing clients over lossy, variable-latency connections without locking the user interface.

---

## Archetype VIII: Real-Time Synchronization & Collaboration

**Status:** Established

### 1. Recurring Problem & Signature
Allowing multiple distributed users or clients to observe and concurrently mutate a shared state object (collaborative text document, vector design canvas, shared whiteboard, multiplayer session state) with local sub-50 ms responsiveness while guaranteeing eventual convergence across all participants.

- **Recognition Triggers:** Concurrent multi-user editing, optimistic local UI updates, offline editing with automatic merge upon reconnect, live cursor presence, bidirectional push streams.

### 2. Workload Characteristics & Constraints
- **Traffic Profile:** High-frequency small mutation frames ($50\text{ B}\text{--}2\text{ KB}$ per keystroke or drag delta), persistent stateful client connections, strict interactive latency budgets ($<50\text{ ms}$ local echo; $<150\text{ ms}$ remote propagation).
- **Physical Constraints:** Clients edit concurrently while previous edits are still in flight across WAN links ($50\text{--}300\text{ ms}$ RTT); mobile clients drop connectivity arbitrarily and reconnect minutes later with diverging local histories.

### 3. Correctness Invariants & Guarantees
1. **Strong Eventual Consistency (Convergence):** Any two replicas that have received the same set of operations—regardless of arrival order—must arrive at the exact same deterministic document state.
2. **Causal Preservation:** If operation $B$ was authored after observing operation $A$ ($A \rightarrow B$), no replica may apply $B$ before $A$.
3. **Intention Preservation:** Merging concurrent edits must preserve user semantic intent (e.g., inserting text at index 5 while another user inserts at index 0 must not corrupt character offsets or silently overwrite unrelated edits).

### 4. Foundational Principles
- **Optimistic Local Execution:** Waiting for a remote server round-trip before echoing a keystroke destroys interactive usability; clients apply mutations locally immediately and reconcile asynchronously.
- **State vs. Operation Commutativity:** Convergence without global locking requires either a central authority that transforms concurrent operations into a canonical total order (**Operational Transformation**) or mathematical data structures whose merge operations form a join-semilattice (**CRDTs**: associative, commutative, idempotent).

### 5. Architectural Structure & Responsibility Boundaries
- **Stateful Session / Connection Gateway:** Terminates persistent WebSocket/WebTransport connections, manages authentication, heartbeat keepalives, and presence fan-out.
- **Document / Room Session Coordinator:** Owns the active in-memory working state for a specific document ID (sticky routing via consistent hashing or session directory), sequences operations, and broadcasts deltas.
- **Durable Revision Log & Snapshot Store:** Persists append-only operation logs and periodic compacted snapshots into **Archetype VI / I** so active rooms survive coordinator restarts.
- **Boundary Separation:** Ephemeral presence telemetry (cursors, typing indicators) travels on a lossy best-effort channel decoupled from the durable operation log.

### 6. Algorithms, Mechanisms & Implementation Patterns
- **Operational Transformation (OT — Google Docs / Jupiter model):**
  - Clients maintain at most one unacknowledged mutation batch in flight; the server assigns a monotonic revision number to each accepted operation and transforms concurrent incoming operations against intervening server revisions ($T(op_{\text{client}}, op_{\text{server}})$).
  - *Strength:* Compact linear text representation; minimal per-character metadata overhead.
  - *Constraint:* Requires a central authoritative sequencer per document; peer-to-peer OT without a server is notoriously error-prone (TP2 puzzle).
- **Conflict-Free Replicated Data Types (CRDTs — Yjs, Automerge, RGA, LSEQ, Fractional Indexing):**
  - *Operation-based (CmRDT)* or *State-based (CvRDT)* structures assign globally unique, totally ordered IDs (Lamport clock + replica ID) to every element/character.
  - *Strength:* Native offline-first and decentralized peer-to-peer convergence without a central transformation server.
  - *Constraint:* Tombstones for deleted elements and causal metadata (state vectors) grow memory footprint unless periodically compacted via safe garbage collection.
- **State Vectors & Delta Sync:** Replicas exchange compact logical version maps `{replica_id -> max_seq}` upon reconnection to transmit only missing operations rather than full documents.
- **Sticky Room Routing & Graceful Handoff:** Load balancers route all WebSockets for `doc_42` to the coordinator owning `doc_42`; on node drain, the coordinator checkpoints state and triggers staggered client reconnects.

### 7. Scaling Behavior & Capacity Limits
- **Hot Room Bottleneck:** A single document with 10,000 concurrent viewers/editors overwhelms one coordinator's broadcast fan-out bandwidth. *Mitigation:* Split *active editors* (routed to the coordinator) from *read-only viewers* (served via edge fan-out multiplexers from **Archetype V**).
- **Tombstone Bloat in Long-Lived CRDTs:** Documents edited heavily over years accumulate millions of deleted-character tombstones, bloating load times and RAM. *Mitigation:* Epoch-based snapshot compaction once all active replicas acknowledge a causal stability frontier.

### 8. Failure Scenarios, Recovery & Operational Considerations
- **Split-Brain Room Ownership:** During a coordinator network partition, two nodes simultaneously claim ownership of `doc_42` and issue conflicting OT revision numbers (`rev 105` diverges into two incompatible histories). *Mitigation:* Coordinator acquires a fenced lease (**Archetype IV**) per active document; the revision log rejects appends carrying an obsolete fencing epoch.
- **Thundering Reconnect Storm:** A gateway tier restart drops 500,000 WebSockets simultaneously; immediate reconnects overwhelm auth and session directories. *Mitigation:* Client-side exponential backoff with full jitter plus stateless JWT session resumption tokens.
- **Malformed / Malicious Client Operation:** A buggy client emits out-of-bounds indices or corrupt causal clocks that crash peer clients. *Mitigation:* Server-side schema, bounds, and permission validation before appending to the revision log or broadcasting.

### 9. Alternatives & Architectural Trade-Offs
- **Start Simply:** Optimistic concurrency (`ETag` / `version` column with Last-Write-Wins or manual merge prompt on HTTP 409) for low-contention documents before building persistent WebSocket gateways and OT/CRDT engines.
- **OT vs. CRDTs:** Choose centralized OT when an always-online server coordinator is acceptable and memory efficiency on huge text documents dominates; choose CRDTs when offline editing, local-first persistence, or multi-region active-active sync is a hard requirement.

### 10. Composition with Other Archetypes
- Pairs with **Archetype XIV (Hierarchical Namespace)** for organizing collaborative documents into folders with shared permissions (Google Drive, Figma Teams).
- Persists operation logs and checkpoints in **Archetype VI (Partitioned State)** and bulk embedded assets in **Archetype I (Object Storage)**.
- Delegates large read-only audience broadcasts to **Archetype V (Fan-Out)**.

### 11. Real-World Applications & Reference Systems
- Google Docs (Jupiter OT), Figma (multiplayer CRDT-inspired fractional indexing + centralized room authority), Notion, Linear (local-first sync engine), Yjs / Automerge.

---

## Candidate Extensions Boundary Analysis (Domain V)

### Candidate 10: Request Routing & Traffic Distribution
- **Proposed Scope:** L4/L7 load balancers, anycast BGP, global server load balancing (GSLB), consistent-hash proxy routing, circuit breaking.
- **Gate Analysis:** Passes **Gate 3** (EWMA latency routing, P2C — Power of Two Random Choices, Maglev consistent hashing) and **Gate 4** (universal across internet-facing architectures), yet partially overlaps with operational transport infrastructure rather than application state invariants. Warrants formal evaluation under **Gate 1** (bounded tail latency & graceful overload shedding under asymmetric backend degradation) and **Gate 5**.
- **Verdict:** **Candidate for Future Promotion (Infrastructure Edge Archetype candidate).**

### Candidate 11: Service Discovery & Configuration Propagation
- **Proposed Scope:** Service registries (Consul, CoreDNS, Envoy xDS), health checking, dynamic feature-flag / config push planes.
- **Gate Analysis:** Fails **Gate 1 (Distinct Invariant Space)**. Service discovery is an application of **Archetype VI (Partitioned & Replicated State)** (small strongly consistent registry) combined with **Archetype V (Fan-Out)** (config/endpoint watch propagation with bounded staleness).
- **Verdict:** **Retain as Specialization / Sub-Pattern.**

### Candidate 12: Session Management & Connection Routing
- **Proposed Scope:** Stateful TCP/WebSocket gateway fleets, sticky connection mapping, presence registries.
- **Gate Analysis:** Fails **Gate 2 (Non-Reducibility)**. Connection routing and session stickiness are structural sub-layers embedded directly inside **Archetype VIII (Real-Time Synchronization)** and **Archetype V (Edge Multiplexers)**.
- **Verdict:** **Retain as Embedded Mechanism.**
