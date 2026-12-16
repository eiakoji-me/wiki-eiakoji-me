# System Design Series IV: Workload-Agnostic Reference Template & Execution Paths

This reading suite forms Series IV of the System Design Learning Series on `wiki.eiakoji.me`. Building on [Series I: Classification of Computational Problems](../sd-series-1/README.md), [Series II: Architectural Archetypes Catalog & Derivation](../sd-series-2/README.md), and [Series III: Applied System Design Playbook & Exercises](../sd-series-3/README.md), it dissects a workload-agnostic system design reference template that makes every initiation plane, perimeter edge gate, machine-to-machine integration seam, Control-vs.-Data Plane boundary, and recursive subsystem composition explicit.

## Reading Sequence

1. [01. Design Drivers & Initiation Planes](01-design-drivers-and-initiation-planes.md)
   - Constructive motivation for workload-agnostic templates in multi-ingress systems.
   - How Design Drivers constrain structure before component selection.
   - Orthogonal initiation planes: Human Actors & Clients, External Systems (M2M), and Internal Triggers.
2. [02. The Edge Layer & Boundary Interfaces](02-edge-layer-and-boundary-interfaces.md)
   - Edge perimeter mechanics: DNS, CDN, WAF, L4/L7 Load Balancers, API Gateways, Identity & Access, and Rate Limiting / Admission Control.
   - Why public external paths traverse the Edge Layer while Internal Triggers enter Execution & Coordination directly.
   - Boundary surfaces inside the System Boundary: Human-Facing Interface (HMI), Execution & Coordination, and System-to-System Interface (M2M).
3. [03. Control Plane vs. Functional Core, State & Operational Planes](03-control-plane-vs-data-plane-and-foundation.md)
   - Decoupling Control Plane (Configure & Manage) from Functional Core / Data Plane (Process & Execute) for static stability.
   - Data & State Management: separating authoritative stores from rebuildable caches and indexes.
   - Infrastructure Foundation, Observability & Operations, Analytics & Insights, and Cross-Cutting Concerns.
4. [04. Worked Multi-Path Execution Trace & EIP Integration Seams](04-worked-multi-path-execution-trace.md)
   - End-to-end trace across a multi-tenant logistics and fulfillment control platform handling concurrent external M2M webhooks, interactive HMI/Edge requests, and scheduled internal workflows.
   - Explicit mapping to Enterprise Integration Patterns Parts I–VIII (`/articles/eip-part-1-foundations-of-enterprise-integration/` through `/articles/eip-part-8-composing-enterprise-integration-patterns/`).
   - Adversarial reverse failure audit across concurrent paths.
5. [05. Fractal Subsystem Composition & Archetype I–XIV Placement](05-fractal-subsystem-composition-and-archetypes.md)
   - Scale-invariant recursion: zooming into any Domain Subsystem inside the Functional Core reproduces the full template anatomy.
   - Plugging Archetypes I–XIV into specific layers strictly by invariant and Start-Simply baseline.
   - Peer subsystem composition rules across explicit M2M contracts without shared databases.
6. [06. Reverse Failure Audit & Reference Template Review Checklist](06-reverse-failure-audit-and-operational-checklist.md)
   - Layer-by-layer falsification probes and structural anti-patterns exposed by the reference template.

## Visual Schematics

- [Figure 1: Workload-Agnostic System Design Reference Template](../../diagrams/sd-series-4/sd-series-4-hero.png)
- [Figure 2: Multi-Path Execution Trace & EIP Integration Seams](../../diagrams/sd-series-4/sd-series-4-multipath-trace.png)
- [Figure 3: Fractal Subsystem Composition & Archetype I–XIV Placement Map](../../diagrams/sd-series-4/sd-series-4-fractal-composition.png)

## Series Navigation

- **Series I:** [Classification of Computational Problems](../sd-series-1/README.md) (`/articles/system-design-series-1-classification/`)
- **Series II:** [Architectural Archetypes Catalog & Derivation](../sd-series-2/README.md) (`/articles/system-design-series-2-archetypes/`)
- **Series III:** [Applied System Design Playbook & Exercises](../sd-series-3/README.md) (`/articles/system-design-series-3-playbook/`)
- **Current (Series IV):** Workload-Agnostic Reference Template & Execution Paths (`/articles/system-design-series-4-reference-template/`)
