# 04. Worked Multi-Path Execution Trace & EIP Integration Seams

A workload-agnostic reference template proves its worth only when multiple concurrent execution paths traverse it simultaneously without colliding on shared state, saturating each other's concurrency pools, or corrupting domain invariants. This chapter traces a single industrial platform—a **Multi-Tenant Logistics & Fulfillment Control Platform**—operating under three concurrent initiation paths:

1. **Path A (External M2M Ingestion):** External parcel carriers push shipment tracking webhooks and asynchronous EDI/event status updates.
2. **Path B (Interactive HMI / Edge Clients):** Operations dispatchers and customers query live shipment state and trigger exception reroutes through Web, Mobile, and CLI clients.
3. **Path C (Scheduled Internal Workflows & Control Updates):** Internal SLA-breach sweepers and nightly carrier settlement reconcilers execute on schedules while operators tune carrier routing policies through the Control Plane.

---

## 1. End-to-End Trace Across the Three Concurrent Paths

### Path A: External M2M Partner Webhook & Event Ingestion
1. **Initiator (External Systems):** An external carrier emits an asynchronous webhook (`POST /m2m/v1/carriers/{carrier_id}/events`) signaling that a shipment encountered a customs hold.
2. **Edge Layer:** Anycast DNS routes to the nearest regional L7 Load Balancer; WAF validates framing and payload size; the M2M API Gateway validates mutual TLS or partner HMAC signature and applies a **per-partner rate limit** isolated from HMI user quotas.
3. **System-to-System Interface (M2M):**
   - A carrier-specific **Channel Adapter** ([EIP Part V](/articles/eip-part-5-message-transformation/)) accepts the vendor wire format and verifies replay timestamps.
   - A **Message Translator** functioning as an Anti-Corruption Layer maps carrier-proprietary status codes into the platform's **Canonical Data Model** (`ShipmentStatusObserved`) ([EIP Part V](/articles/eip-part-5-message-transformation/)).
   - Rather than synchronously executing domain mutations on the webhook thread, the adapter appends the canonical event onto a durable **Point-to-Point** ingestion channel with **Guaranteed Delivery** ([EIP Part II](/articles/eip-part-2-messaging-channels/)) and immediately returns `202 Accepted`. Unparseable or schema-violating payloads route to an **Invalid Message / Dead Letter Channel** ([EIP Part II](/articles/eip-part-2-messaging-channels/)).
4. **Execution & Coordination → Functional Core (Data Plane):**
   - **Competing Consumers** ([EIP Part VI](/articles/eip-part-6-messaging-endpoints/)) pull from partitioned queues keyed by `shipment_id` to preserve per-shipment ordering.
   - An **Idempotent Receiver** ([EIP Part VI](/articles/eip-part-6-messaging-endpoints/)) checks a deduplication key `(carrier_id, external_event_id)` inside the same ACID transaction as the Functional Core state update, neutralizing duplicate partner retries cleanly.
   - The `Shipment` Domain Subsystem validates transition monotonicity (ignoring stale out-of-order carrier events older than the latest committed state), updates the authoritative **Transactional Database**, and writes a `ShipmentHoldDetected` event into a **Transactional Outbox** table ([EIP Part VI](/articles/eip-part-6-messaging-endpoints/)).
5. **Downstream Propagation & Out-of-Band Telemetry:**
   - A CDC/Outbox relay publishes `ShipmentHoldDetected` to a **Publish-Subscribe Channel** ([EIP Part II](/articles/eip-part-2-messaging-channels/)).
   - Projection workers update derived **Caches** and search **Indexes** for HMI reads.
   - A **Wire Tap** ([EIP Part VII](/articles/eip-part-7-integration-operations/)) asynchronously mirrors event metadata to **Observability & Operations** (traces/metrics) and streams canonical events to **Analytics & Insights** without touching the OLTP database.

---

### Path B: Interactive HMI / Edge Read & Exception Reroute
1. **Initiator (Human Actors):** A dispatcher views a shipment dashboard and submits an exception reroute command (`POST /api/v1/shipments/{id}/reroute`) with an explicit client `Idempotency-Key` and `If-Match` version header.
2. **Edge Layer:** DNS and CDN serve static frontend bundles; WAF filters L7 traffic; L7 Load Balancer terminates TLS/HTTP/3; API Gateway validates OIDC/JWT identity and enforces per-tenant interactive rate limits.
3. **Human-Facing Interface (HMI):**
   - *Read Path:* The BFF reads live shipment views from the **Cache** or derived search **Index** (bounded staleness explicitly surfaced via a `last_updated_at` timestamp), never issuing cross-domain joins against primary transactional tables.
   - *Mutation Path:* The BFF enforces RBAC (`shipment:reroute`) and forwards a typed **Command Message** ([EIP Part III](/articles/eip-part-3-message-construction/)) carrying a `Correlation Identifier` to the Functional Core.
4. **Functional Core + Control Plane Policy Check:**
   - The `Shipment` Business Service checks tenant reroute eligibility and carrier preference rules against a **locally cached Control Plane policy snapshot**—zero synchronous RPCs to the Control Plane database.
   - The Business Service executes a conditional ACID update (`WHERE shipment_id = ? AND version = ?`) in the **Transactional Database**, rejecting concurrent races with `409 Conflict`, and writes a `RerouteRequested` **Transactional Outbox** record.
5. **M2M Egress Execution:**
   - The asynchronous relay routes `RerouteRequested` through a **Content-Based Router** ([EIP Part IV](/articles/eip-part-4-message-routing/)) to the target carrier's **M2M Egress Adapter**, which attaches a **Return Address / Correlation Identifier** ([EIP Part III](/articles/eip-part-3-message-construction/)), executes the outbound partner API call behind a bounded timeout and circuit breaker, and reconciles the partner's asynchronous confirmation back through Path A.

---

### Path C: Scheduled Internal Workflows & Control Plane Administration
1. **Initiator (Internal Triggers):** A wall-clock schedule triggers the SLA-breach sweeper every five minutes and the nightly carrier settlement batch at midnight UTC.
2. **Edge Bypass → Execution & Coordination:** Because the trigger originates inside the System Boundary, it enters **Execution & Coordination** directly over private mesh networking—completely bypassing public DNS, CDN, and WAF.
3. **Fenced Orchestration:**
   - The distributed Scheduler acquires a lease carrying a monotonically increasing **fencing epoch** and dispatches a bounded work batch to the **Workflow / Orchestration** engine, which acts as a durable **Process Manager** ([EIP Part IV](/articles/eip-part-4-message-routing/)).
   - For nightly settlement, a **Splitter** partitions carrier manifests into bounded chunks processed by Processing Workers, and an **Aggregator** ([EIP Part IV](/articles/eip-part-4-message-routing/)) assembles reconciled settlement summaries before invoking the M2M Egress Adapter.
4. **Control Plane Live Governance:**
   - When **Observability & Operations** alerts on elevated error rates from Carrier B, an Operator (Human Actor → authenticated Admin HMI → **Control Plane**) pauses automated reroutes to Carrier B and shifts policy weight to Carrier A.
   - The Control Plane persists the new policy version in its **Configuration Store** and broadcasts an invalidation command over the **Control Bus** ([EIP Part VII](/articles/eip-part-7-integration-operations/)). Data Plane nodes and M2M Egress Adapters adopt the new snapshot without restarts, while in-flight transactions complete cleanly under bounded timeouts.

---

## 2. Explicit Mapping to Published EIP Series (Parts I–VIII)

Every M2M and coordination seam in the workload-agnostic reference template corresponds directly to formal Enterprise Integration Patterns documented in the companion EIP series:

| Template Region / Seam | EIP Patterns Applied | Companion Reference |
| :--- | :--- | :--- |
| **System Boundary & Decoupling** | Messaging Integration Style, Asynchronous Loose Coupling | [EIP Part I: Foundations of Enterprise Integration](/articles/eip-part-1-foundations-of-enterprise-integration/) |
| **M2M Ingress & Internal Event Fabric** | Point-to-Point Channel, Publish-Subscribe Channel, Dead Letter Channel, Guaranteed Delivery | [EIP Part II: Messaging Channels and Communication Models](/articles/eip-part-2-messaging-channels/) |
| **HMI Commands & Egress Callbacks** | Command Message, Event Message, Correlation Identifier, Return Address, Message Expiration | [EIP Part III: Message Construction and Exchange Semantics](/articles/eip-part-3-message-construction/) |
| **Execution & Coordination** | Content-Based Router, Splitter, Aggregator, Process Manager (Saga), Resequencer | [EIP Part IV: Message Routing and Process Coordination](/articles/eip-part-4-message-routing/) |
| **M2M Provider Adapters & ACL** | Channel Adapter, Message Translator, Canonical Data Model, Content Enricher | [EIP Part V: Message Transformation and Data Interoperability](/articles/eip-part-5-message-transformation/) |
| **Functional Core Persistence Seam** | Idempotent Receiver, Transactional Client / Outbox, Competing Consumers, Selective Consumer | [EIP Part VI: Messaging Endpoints and Reliable Processing](/articles/eip-part-6-messaging-endpoints/) |
| **Control Plane & Telemetry Seams** | Control Bus, Wire Tap, Message Store, Detour, Smart Proxy | [EIP Part VII: Operations, Observability, and Governance](/articles/eip-part-7-integration-operations/) |
| **Multi-Path End-to-End Composition** | Composing Bounded Contexts, End-to-End Delivery Invariants, Failure Isolation | [EIP Part VIII: Composing Enterprise Integration Patterns](/articles/eip-part-8-composing-enterprise-integration-patterns/) |

---

## 3. Bidirectional Reverse Failure Audit Across Concurrent Paths

| Adversarial Scenario | Path Collision Risk | Structural Defense in the Reference Template |
| :--- | :--- | :--- |
| **Partner Webhook Retry Storm + Out-of-Order Events** | Carrier replays 100k stale webhooks during an interactive HMI reroute | Edge per-partner rate limits isolate HMI pools; M2M fast-acks to durable channel; Idempotent Receiver deduplicates `(carrier_id, external_event_id)`; conditional version check rejects stale transitions |
| **Control Plane Outage During Peak Load** | Control Plane DB fails during active HMI reroutes and M2M ingestion | Data Plane evaluates cached policy snapshots (static stability); Control Plane rejects new admin edits (fail closed) while HMI/M2M traffic continues uninterrupted |
| **Scheduler Split-Brain / GC Pause on Settlement Batch** | Two orchestrator nodes fire the same nightly carrier settlement simultaneously | Monotonic fencing token / deterministic settlement window key enforced at the authoritative ledger sink rejects the stale leader's write |
| **Downstream Carrier Egress Stall** | Carrier API hangs for 30s per request, threatening worker exhaustion | M2M Egress circuit breaker trips on timeout budget; bounded queue shifts work to retry/Dead Letter Channel; operator pauses carrier via Control Bus |
