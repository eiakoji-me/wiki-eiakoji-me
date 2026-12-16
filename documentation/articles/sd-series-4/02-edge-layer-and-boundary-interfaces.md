# 02. The Edge Layer & Boundary Interfaces

Between untrusted external networks and the core business domain sit two distinct architectural zones: the **Edge Layer**, which terminates external network protocols and enforces perimeter admission, and the **Boundary Interfaces & Coordination** tier inside the System Boundary, which translates validated inputs into domain commands, durable workflows, and canonical events. Treating these two zones as a single "API Layer" hides where protocol termination ends and where domain isolation begins.

---

## 1. The Edge Layer: Perimeter Admission & Protocol Termination

Every request crossing from untrusted networks—whether from Human Actors (Web, Mobile, CLI) or External Systems (partner webhooks, M2M APIs, event feeds)—must pass through the Edge Layer before consuming internal compute or storage capacity.

| Edge Mechanism | Causal Function | Failure Prevented |
| :--- | :--- | :--- |
| **DNS (Anycast / GeoDNS)** | Maps logical service names to healthy regional or cellular ingress points | Regional blackholes and uncontrolled cross-continent latency |
| **CDN & Edge Cache** | Serves static assets and cacheable public/semi-static read projections close to callers with origin shielding | Origin bandwidth saturation during read spikes |
| **WAF (Web Application Firewall)** | Inspects L7 payloads against protocol abuse, injection patterns, and automated scraping | Malformed or abusive payloads reaching application parsers |
| **L4 / L7 Load Balancers** | Terminates TLS/QUIC, distributes connections across healthy targets, drains failing nodes, enforces connection limits | Hot-instance overload and slow-loris socket exhaustion |
| **API Gateway / Reverse Proxy** | Performs path/version routing, protocol translation (REST/gRPC/GraphQL/WebSocket), header sanitization, and response compression | Direct exposure of internal service topology to external callers |
| **Identity & Access (Perimeter)** | Verifies cryptographic credentials (OIDC/JWT for HMI; mTLS, API keys, or webhook HMAC signatures for M2M) | Unauthenticated requests consuming downstream business compute |
| **Rate Limiting & Admission Control** | Enforces per-tenant, per-partner, and global quotas via token/leaky buckets; sheds excess load early with explicit `429`/`503` backpressure | Retry storms and noisy-neighbor tenants collapsing shared Data Plane stores |

**Edge Topology Rule:** Public Human Actors and External Systems traverse the Edge Layer on ingress (and External Systems traverse controlled Egress Proxies on outbound calls). **Internal Triggers**—schedules, internal domain events, and state-change streams—originate inside the System Boundary and enter **Execution & Coordination** directly without hairpinning through public DNS, CDN, or WAF.

---

## 2. Boundary Interfaces & Coordination (Inside the System Boundary)

Once traffic is admitted into the System Boundary—or initiated internally—it enters one of three specialized boundary surfaces. Each surface exists to decouple a distinct caller interaction model from the **Functional Core**.

### 2.1 Human-Facing Interface (HMI)
- **Components:** Web/Mobile/CLI Backends-for-Frontend (BFFs), interactive request/response handlers, session & authorization guards (fine-grained RBAC/ABAC), read-view composition, pagination, and graceful degradation adapters.
- **Architectural Responsibility:** Shapes domain state into latency-bounded, caller-specific views without pushing UI presentation logic into Business Services. Enforces explicit timeouts and partial-failure fallbacks (for example, returning core entity state when a non-critical recommendation panel times out).
- **Strict Boundary Invariant:** The HMI never holds authoritative state of its own and never bypasses Functional Core invariants to mutate underlying databases directly.

### 2.2 Execution & Coordination
- **Components:** Distributed Schedulers (cron/time-wheels), Event Handlers (stream consumer groups and routing dispatchers), Workflow / Orchestration engines (durable state machines and Sagas), and Processing Workers.
- **Architectural Responsibility:** Governs **when** and **how reliably** asynchronous or time-triggered work executes. Absorbs bursts through durable queues/logs, enforces bounded concurrency and backpressure, retries transient faults with jittered exponential backoff, routes poison messages to Dead Letter Channels, and externalizes multi-step workflow state so worker crashes never lose progress.
- **Strict Boundary Invariant:** Every scheduled dispatch or leased worker step must carry a deterministic idempotency key or monotonic fencing token validated by the downstream authoritative store; wall-clock timers and lease TTLs alone do not prevent duplicate execution under GC pauses or network partitions.

### 2.3 System-to-System Interface (M2M)
- **Components:** Ingress and Egress Gateways/Proxies, Provider Adapters (Channel Adapters), Webhook Receivers (fast signature verification + durable enqueue), Event Bridges, and Message Translators / Anti-Corruption Layers (ACL).
- **Architectural Responsibility:** Isolates the internal domain model from external wire protocols, unstable vendor error semantics, and third-party availability failures.
  - **On Ingress:** Verifies partner identity, translates vendor-specific payloads into the system's Canonical Data Model, and enforces idempotent deduplication before handing events to the Functional Core or Execution & Coordination.
  - **On Egress:** Translates internal domain commands into partner protocols, isolates external RPC latency behind explicit timeouts, bulkheads, and circuit breakers, and attaches correlation identifiers so asynchronous callbacks reconcile cleanly with originating workflows.
- **Strict Boundary Invariant:** External vendor schemas must never leak across the M2M boundary into Functional Core domain tables or internal event contracts.

---

## 3. Bidirectional Reverse Failure Audit: Boundary Seams

1. **Failure Mode — Synchronous Webhook Processing Without Durable Buffering:** An M2M webhook receiver parses a partner payload and synchronously invokes three downstream internal services before returning HTTP `200`. A slow internal dependency pushes response latency past the partner's 5-second timeout, triggering automated partner retries that multiply load exponentially.
   - *Structural Mitigation:* Restrict synchronous webhook handling to signature verification, schema sanity check, and durable append to an ingestion channel; return `202 Accepted` immediately and process asynchronously via Competing Consumers and an Idempotent Receiver.
2. **Failure Mode — Scheduler Split-Brain Firing Duplicate Sweeps:** Two scheduler replicas believe they hold leadership across a brief network partition and simultaneously trigger a recurring billing or escalation sweep.
   - *Structural Mitigation:* Pair scheduled triggers with a monotonic epoch/fencing token (or deterministic period key such as `schedule_id + window_start`) checked atomically at the Functional Core sink.
3. **Failure Mode — Provider Schema Drift Corrupting Core Domain Logic:** An upstream external partner adds an undocumented status enum or changes a field format. Without an M2M Anti-Corruption Layer, deserialization failures crash core Business Services or write invalid states into authoritative tables.
   - *Structural Mitigation:* Isolate every external system behind a dedicated Provider Adapter and Message Translator with strict schema validation and a Dead Letter Channel for unparseable payloads, paired with observability alerts on translation errors.
