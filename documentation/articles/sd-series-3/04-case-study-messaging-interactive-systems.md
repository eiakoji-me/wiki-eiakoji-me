# Chapter 18. Worked Case Studies: Messaging & Interactive Systems

**Status:** Established Worked Solutions (Tier A)  
**Primary Domains:** Domain V (Communication), Domain II (Movement), Domain VI (Graph/Retrieval)

This chapter works through two latency-sensitive interactive systems: a real-time collaborative document workspace and a power-law hybrid fan-out social feed.

---

## 18.1. Case Study E: Real-Time Collaborative Document Workspace (Google Docs / Figma)

### Step 1 — Problem Interpretation
- **Actors:** Up to 100 simultaneous editors and up to 10,000 read-only viewers collaborating on a shared rich-text document with live cursors, offline editing support, and version history.
- **Core Paths:** (1) Local keystroke echo & remote delta sync, (2) reconnect catch-up after offline edits, (3) durable snapshot persistence and folder organization.

### Step 2 — Requirements & Constraints
- **Latency:** Local edit echo $< 16\text{ ms}$ (1 frame); remote edit propagation p99 $< 150\text{ ms}$ intra-region.
- **Correctness:** Strong eventual convergence across all online and reconnecting offline clients; zero lost acknowledged edits; strict separation between ephemeral cursor presence and durable revision history.

### Step 3 & Step 4 — Domain Classification & Archetype Nomination
- **Dominant Domain:** Domain V (Communication & Interaction).
- **Composed Archetypes:** **Archetype VIII** (Real-Time Synchronization & Collaboration — dominant) + **Archetype VI** (Durable Revision Log Store) + **Archetype XIV** (Hierarchical Folder & ACL Namespace) + **Archetype V** (Edge Fan-Out for read-only viewer crowds).

### Step 5 — First-Principles Derivation & Start-Simply Gate
- *Why database row locking fails:* Locking a document or paragraph across a 100 ms WAN link destroys typing fluidity and completely breaks offline mobile edits.
- *OT vs. CRDT Derivation:* If offline-first editing and multi-region merging are required (as specified), choose a **sequence CRDT** (Yjs / RGA with compact Lamport `(clock, client_id)` run-length encoding) over centralized OT; retain a **fenced room coordinator** per active document to order checkpoints, validate permissions, and fan out deltas efficiently.

### Step 6 — Architectural Composition & Seam Boundaries
1. **Sticky WebSocket Edge Gateway:** Authenticates session JWTs, enforces per-connection message quotas, and routes all sockets for `doc_id` to the assigned Room Coordinator via consistent hashing with health-aware directory lookup.
2. **Fenced Room Coordinator (Archetype VIII):**
   - Acquires a short-lived lease + monotonic `fencing_epoch` on `doc_id` from **Archetype IV/VI**.
   - Loads the latest compacted CRDT snapshot + trailing operation log into memory.
   - Validates incoming client updates (schema, document ACL, byte bounds), appends to the durable operation log carrying `fencing_epoch`, and broadcasts deltas to connected editors.
   - Isolates ephemeral presence packets (cursor positions, selections) onto an unpersisted, rate-limited volatile broadcast lane.
3. **Read-Only Viewer Fan-Out Tier (Archetype V):** When viewer count exceeds a threshold (e.g., 200 viewers on a company-wide all-hands doc), the Room Coordinator publishes read-only delta frames to a pub/sub edge tier so 10,000 viewers never exhaust coordinator NIC/CPU.
4. **Compaction & History Worker:** Periodically compacts CRDT operation logs and strips safe tombstones once all active replicas advance past a stability frontier, writing immutable snapshots to **Archetype I (Object Storage)**.

### Step 7 — Capacity Sizing & Technology Selection
- **Active Memory:** $10^6$ concurrent active documents $\times 200\text{ KB}$ average in-memory CRDT state $\approx 200\text{ GB}$ aggregate cluster RAM ($\approx 16$ coordinator nodes with 32 GB RAM at $<50\%$ utilization).
- **Connection Tier:** $10^7$ concurrent WebSockets $\div 50{,}000$ sockets/gateway $\approx 200$ lightweight edge gateway instances (Go/Rust/Elixir epoll/kqueue loop).

### Step 8 — Reverse Failure & Operational Analysis
- **Split-Brain Room Coordinator:** A network partition isolates Coordinator A while Coordinator B acquires ownership of `doc_42`. *Mitigation:* The durable op-log store rejects any append from Coordinator A whose `fencing_epoch < current_epoch`; Coordinator A detects the rejection, drops its local room state, and closes client sockets so clients reconnect to Coordinator B and delta-sync via state vectors.
- **Gateway Deploy / Crash Reconnect Storm:** Dropping 50,000 sockets triggers an instant auth storm. *Mitigation:* Staggered drain notifications (`GOAWAY` frames) 30 seconds before shutdown + client-side full-jitter exponential backoff + stateless short-lived session resumption tokens.
- **Malicious / Corrupted CRDT Update:** A modified client sends a giant malformed binary delta or writes after permission revocation. *Mitigation:* Every coordinator validates ACL revocation epochs and structural byte limits before appending or broadcasting.

### Step 9 — Staff-Level Architectural Judgment
- **Start Simply:** Optimistic concurrency (`ETag` version check on HTTP save) for low-frequency wiki editing; introduce persistent WebSockets and CRDTs only when simultaneous character-level collaboration is a core product requirement.
- **Operational Complexity:** Stateful sticky coordinators complicate autoscaling and rolling deploys—drain protocols and fast cold-load from snapshots (<200 ms) are mandatory operational primitives.

---

## 18.2. Case Study F: Power-Law Social Feed & Timeline (X / LinkedIn)

### Step 1 — Problem Interpretation
- **Actors:** Authors publishing posts (text + media pointers); followers loading ranked or reverse-chronological home timelines; high-profile accounts with tens of millions of followers.
- **Core Paths:** (1) Publish post (`POST /v1/posts`), (2) fetch home feed (`GET /v1/feed?cursor=...`).

### Step 2 — Requirements & Constraints
- **Traffic Asymmetry:** $100:1$ read-to-write ratio ($5 \times 10^5$ feed reads/sec; $5{,}000$ posts/sec); $3 \times 10^8$ DAU.
- **Degree Skew:** Median user follows 200 accounts and has 150 followers; top $0.01\%$ celebrity accounts have $10^7\text{--}10^8$ followers.
- **Latency:** Feed read p99 $< 150\text{ ms}$; new posts visible to followers within $\le 5\text{ s}$.

### Step 3 & Step 4 — Domain Classification & Archetype Nomination
- **Dominant Domains:** Domain II (Fan-Out Movement) + Domain VI (Graph & Retrieval).
- **Composed Archetypes:** **Archetype V** (Fan-Out & Information Distribution — dominant) + **Archetype II** (High-Write Publish Log) + **Archetype XI** (Follower Graph) + **Archetype III** (Engagement Counter Views) + **Archetype I** (Media Blobs).

### Step 5 — First-Principles Derivation & Start-Simply Gate
- *Why pure fan-out-on-write fails:* One celebrity with $5 \times 10^7$ followers posting once generates $5 \times 10^7$ Redis `ZADD` writes, stalling fan-out queues for minutes.
- *Why pure fan-out-on-read fails:* A user following $3{,}000$ accounts triggers $3{,}000$ scatter-gather reads per page load, blowing the 150 ms p99 budget.
- *Derived Mechanism:* **Hybrid Fan-Out** partitioned at threshold $K^* = 50{,}000$ followers—push compact `(post_id, author_id, timestamp)` pointers into active follower inboxes for authors $< K^*$; skip push for celebrities $\ge K^*$ and merge their recent post lists at read time.

### Step 6 — Architectural Composition & Seam Boundaries
1. **Authoritative Post & Graph Stores (Archetypes VI & XI):** Commit the post record atomically with a Transactional Outbox event to **Archetype II (Publish Log)**.
2. **Asynchronous Fan-Out Workers (Archetype V):** Check `follower_count(author_id) < K*`. If below threshold, page through *active* followers (logged in within last 14 days) from **Archetype XI** and push 24-byte pointers into each follower's bounded inbox cache (capped at 800 items).
3. **Feed Assembly & Hydration Service:** Fetches the user's precomputed inbox pointers (1 Redis read) in parallel with recent post pointers from the handful of celebrities that user follows (cached hot lists), executes $k$-way merge/ranking, applies **read-time mute/block/visibility filters**, and batch-hydrates full post objects + **Archetype III** like/reply counters.

### Step 7 — Capacity Sizing & Technology Selection
- **Inbox Cache Footprint:** $3 \times 10^8\text{ active users} \times 800\text{ pointers} \times 24\text{ B} \approx 5.76\text{ TB}$ RAM ($\approx 60\text{--}80$ sharded Redis/Valkey nodes with 128 GB RAM + replication).
- **Fan-Out Write Load:** $5{,}000\text{ posts/s} \times 150\text{ avg active followers (excluding celebrities)} \approx 7.5 \times 10^5\text{ pointer writes/s}$—easily sustained across 60–80 cache shards ($\approx 10^4\text{ writes/s/shard}$).

### Step 8 — Reverse Failure & Operational Analysis
- **Celebrity Post Hydration Stampede:** Millions of users refresh simultaneously after a breaking celebrity post, hammering the single post hydration key. *Mitigation:* Multi-tier read-through caching with local in-process L1 LRU (5-second TTL) + singleflight request coalescing per hydration node.
- **Unfollow / Block Leak:** User A blocks User B, but User B's historical pointers remain in User A's inbox cache. *Mitigation:* Never trust write-time inbox cleanup for security/privacy—always intersect hydrated candidates against User A's authoritative block/mute set during read assembly.
- **Cold-Start Inactive User Return:** A user returns after 60 days and has an evicted empty inbox. *Mitigation:* Detect cache miss and run a synchronous fallback pull-merge over their top followed accounts while asynchronously warming their inbox.

### Step 9 — Staff-Level Architectural Judgment
- **Pointer-Only Inboxes:** Storing only IDs (never denormalized post text or counter snapshots) eliminates $O(\text{followers})$ fan-out storms whenever an author edits or deletes a post.
- **Economic Trade-Off:** Capping precomputed inboxes strictly to active users (e.g., 14-day active window) and bounded depth (800 items) cuts DRAM spend by $>70\%$ with negligible p99 regression for returning inactive users.
