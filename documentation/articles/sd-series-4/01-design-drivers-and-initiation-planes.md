# 01. Design Drivers & Initiation Planes

Industrial software platforms rarely execute through a single interactive browser request/response path. Traditional layered architecture templates offer a practical baseline intuition for separating clients, edge proxies, application compute, storage, and observability. When a platform simultaneously processes partner webhooks, serves interactive human clients, and runs time-triggered internal workflows, however, a general-purpose canvas must make every initiation plane, external integration boundary, and plane separation explicit without baking domain-specific pipelines into the base layout.

Series I established seven root computational problem domains, Series II derived fourteen architectural archetypes from physical constraints and invariants, and Series III formalized a nine-step Staff-level design playbook. Series IV supplies the **spatial reference canvas** on which those archetypes and playbook decisions land: a workload-agnostic reference template whose regions correspond directly to trust boundaries, failure domains, and execution lifecycles.

---

## 1. Design Drivers: The Governing Constraint Envelope

Design Drivers sit outside the runtime system boundary because they are not deployable components; they are the specifications that justify every boundary inside the system. Drawing an API gateway, a message broker, or a multi-region cache before fixing the Design Drivers turns architecture into ungrounded box drawing.

| Driver Dimension | Concrete Inputs | Architectural Consequence |
| :--- | :--- | :--- |
| **Business Goals** | Revenue mechanics, tenant isolation model, partner onboarding speed, regulatory market scope | Dictates blast-radius cells, multi-tenancy boundaries, and whether external integrations require self-service adapters |
| **Functional Requirements** | Core domain workflows, read/write capabilities, batch vs. real-time deliverables, explicit non-goals | Defines the bounded Domain Subsystems inside the Functional Core and the API/event contracts at the perimeter |
| **Constraints** | Data residency, compliance regimes, budget ceilings, legacy protocol mandates, team ownership boundaries | Bounds physical deployment topology (Cloud / On-Prem / Hybrid), encryption key custody, and M2M wire formats |
| **Quality Attributes** | Availability SLOs, p99 latency envelopes, freshness bounds, consistency guarantees, RPO/RTO, security posture | Forces separation between Control Plane and Data Plane, authoritative vs. derived storage, and synchronous vs. asynchronous seams |

A Design Driver is actionable only when expressed as a falsifiable constraint. "High reliability" does not determine whether a system needs synchronous quorum replication or an asynchronous Dead Letter Channel. "Zero lost acknowledged partner events across single-zone failure, with interactive read staleness bounded to seconds" immediately constrains both the M2M ingestion durability barrier and the HMI read-projection pipeline.

---

## 2. Clients & Initiation Planes

Every unit of work inside a system begins at an initiator. Grouping all callers into a single generic "Users / Clients" box obscures the fact that different initiators carry incompatible latency budgets, authentication models, retry behaviors, and network trust assumptions. The workload-agnostic reference template separates initiation into three orthogonal planes:

### 2.1 Human Actors & Interactive Clients
- **Initiators:** End users (Web, Mobile, CLI), internal operators, administrators, and interactive client services acting on a user's behalf.
- **Physical & Operational Signature:** Latency-sensitive synchronous request/response cycles bounded by human perception; high read-to-write asymmetry in most consumer and enterprise workloads; bursty diurnal traffic; session-scoped identity (OAuth/OIDC, JWT, RBAC/ABAC).
- **Primary Routing Target:** Traverses the **Edge Layer** into the **Human-Facing Interface (HMI)** for Data Plane reads and mutations, or into authenticated administrative endpoints targeting the **Control Plane** for Operators and Admins.

### 2.2 External Systems (Machine-to-Machine)
- **Initiators & Peers:** Upstream data sources, downstream data sinks, external event producers and consumers, partner SaaS platforms, and third-party capability providers (payment processors, identity providers, carrier APIs, ERP feeds).
- **Physical & Operational Signature:** Independent deployment schedules, uncontrolled schema evolution, bursty webhook retries under partial failure, mutual authentication (mTLS, HMAC request signing, scoped API keys), and bidirectional traffic (ingress **and** egress).
- **Primary Routing Target:** Traverses the **Edge Layer** (ingress/egress proxies, WAF, mTLS termination, per-partner quotas) into the **System-to-System Interface (M2M)**. Unlike Human Actors, External Systems often deliver batch payloads or out-of-order state notifications whose correctness depends on idempotent ingestion rather than sub-second interactive rendering.

### 2.3 Internal Triggers
- **Initiators:** Wall-clock schedules (cron jobs, recurring sweeps, billing cutoffs), internal domain events, state-change streams (CDC/outbox emissions, TTL/lease expirations), internal service callers, and asynchronous job processors.
- **Physical & Operational Signature:** Originate inside the system's own trust perimeter; driven by time, accumulated state, or upstream internal commits rather than external network requests; often exhibit sharp periodic spikes (top-of-the-hour schedule storms) and require deterministic leader fencing to prevent duplicate execution.
- **Primary Routing Target:** Enters **Execution & Coordination** directly inside the System Boundary—bypassing public DNS, CDN, and WAF layers—while still enforcing internal service identity, concurrency caps, and backpressure.

---

## 3. Bidirectional Reverse Failure Audit: Initiation Isolation

Deriving the three initiation planes forward looks tidy on a diagram; testing them backward against failure modes proves why collapsing them breaks production systems.

1. **Failure Mode — Shared Concurrency Pools Across HMI and M2M:** An external partner experiences a transient timeout and replays tens of thousands of queued webhooks simultaneously. If partner webhooks enter through the same API gateway worker pool and database connection pool as interactive HMI users, retry storms saturate threads and starve interactive traffic.
   - *Structural Mitigation:* Separate ingress routing, rate-limit budgets, and worker pools across HMI and M2M; acknowledge verified webhooks onto a durable ingestion channel before invoking core business logic.
2. **Failure Mode — Internal Triggers Hairpinning Through the Public Edge:** A nightly reconciliation job invokes the platform's public HTTPS endpoint through DNS, CDN, and WAF. A WAF rule update, public TLS misconfiguration, or external DDoS mitigation mode blocks internal maintenance workflows, or edge request-size limits truncate batch payloads.
   - *Structural Mitigation:* Route Internal Triggers directly into internal Execution & Coordination endpoints over private networking with workload identity (such as SPIFFE/mTLS), never through the public edge.
3. **Failure Mode — Unbounded Operator Control Mutations on the Data Plane:** Administrators execute bulk policy reconfigurations or tenant migrations directly against hot Data Plane databases during peak user traffic, causing lock contention and replication lag.
   - *Structural Mitigation:* Route Operator/Admin configuration mutations through the Control Plane, propagating validated snapshots asynchronously to Data Plane nodes.
