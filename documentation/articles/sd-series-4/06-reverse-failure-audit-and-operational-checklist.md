# 06. Reverse Failure Audit & Reference Template Review Checklist

A reference template is useful in design reviews and RFC audits only if it catches omissions before implementation begins. Every region of the workload-agnostic reference template corresponds to a concrete falsification test. Walk through this layer-by-layer checklist during Step 8 (Failure & Operational Audit) of the Series III playbook to expose hidden coupling and single points of failure.

---

## 1. Layer-by-Layer Falsification Checklist

| Template Region | Mandatory Review Question | Disqualifying Failure Signal |
| :--- | :--- | :--- |
| **Design Drivers** | Are availability, latency, freshness, consistency, and tenant-isolation targets stated as falsifiable bounds? | Vague adjectives ("highly scalable", "real-time") with no numeric envelope or explicit non-goals |
| **Initiation Planes** | Are Human Actors, External Systems (M2M), and Internal Triggers separated with independent failure and retry models? | All callers lumped into one generic client tier; internal cron jobs hitting public endpoints |
| **Edge Layer** | Do public HMI and M2M paths enforce independent rate limits, authentication, and admission control before core compute? | Shared rate-limit or thread pools where one noisy partner webhook storm starves interactive users |
| **HMI Boundary** | Does the HMI stay stateless, enforce fine-grained authz, and degrade gracefully when optional read panels fail? | Business invariants enforced only in BFF/UI code, or direct SQL writes bypassing the Functional Core |
| **Execution & Coordination** | Are scheduled jobs, event consumers, and multi-step Sagas protected by monotonic fencing tokens, idempotency keys, and Dead Letter Channels? | Bare TTL leases without sink validation, unbounded retry loops, or in-memory workflow state lost on crash |
| **M2M Interface** | Does every external integration pass through a Channel Adapter + Anti-Corruption Layer on ingress and circuit-broken egress adapters? | External vendor enums/schemas embedded directly inside core domain tables; synchronous external RPCs inside DB transactions |
| **Control vs. Data Plane** | Does the Data Plane maintain static stability on cached, versioned snapshots if the Control Plane is completely unreachable? | Synchronous hot-path RPCs from Data Plane services to Control Plane configuration databases |
| **Data & State Management** | Is authoritative ground truth strictly separated from rebuildable caches, indexes, and analytical stores? | Treating Redis, Elasticsearch, or a geospatial grid as the sole durable record; dual-writes without Outbox/CDC |
| **Observability & Analytics** | Are telemetry emission and BI queries completely decoupled from OLTP request threads and locks? | Blocking synchronous log shipping on request threads; BI dashboards running full scans on primary OLTP nodes |
| **Fractal Composition** | Does every Domain Subsystem own its private data store and communicate with peers strictly over explicit M2M contracts? | Cross-subsystem shared database tables or circular synchronous RPC chains across bounded contexts |

---

## 2. Ten Structural Anti-Patterns Made Visible by the Canvas

1. **Control Plane in the Data Plane Hot Path:** Every interactive request blocks on an administrative policy/config service; a Control Plane deployment bug causes a full customer outage.
2. **Public Edge Hairpinning for Internal Triggers:** Internal scheduled workflows loop out through public DNS, CDN, and WAF, inheriting external availability risks and request-size constraints.
3. **Unbuffered Synchronous Webhook Ingestion:** Partner webhooks hold HTTP connections open across multi-service domain mutations, amplifying latency into partner-driven retry storms.
4. **Missing Anti-Corruption Layer at M2M Boundaries:** Third-party schema drift propagates directly into core business logic and persistence schemas.
5. **Conflated HMI and M2M Concurrency Pools:** Bulk partner event bursts exhaust database connections or gateway workers needed by interactive human operators.
6. **Unfenced Scheduler / Lease Execution:** Periodic jobs rely on wall-clock timers or TTL locks without monotonic epoch checks at the authoritative sink, producing duplicate charges or settlements under GC pauses.
7. **Unprotected Dual-Writes Across State & Event Channels:** Services write to the primary database and publish to a broker in two separate non-atomic calls, causing silent state/event divergence on crash.
8. **Shared Databases Across Domain Subsystems:** Multiple peer subsystems mutate or join each other's tables directly, destroying independent schema evolution and blast-radius isolation.
9. **Observability Backpressure Collapsing Business Traffic:** Telemetry agents block request workers when log/trace collectors experience transient ingestion lag.
10. **OLAP Workloads Contending With OLTP Ground Truth:** Reporting and BI jobs execute directly against authoritative transactional databases instead of consuming decoupled CDC/event streams.

---

## 3. Transferable Architectural Principle

Architectural clarity comes from **explicit boundaries**, not diagram complexity. Whether a system runs as a Start-Simply modular monolith on a single relational database or as a globally cellularized multi-subsystem platform, keeping Design Drivers, Initiation Planes, Edge Admission, HMI/Coordination/M2M Boundaries, Control vs. Data Plane static stability, Authoritative vs. Derived State, and Observability/Analytics separation explicit ensures every execution path can be reasoned about, sized, and falsified from first principles.
