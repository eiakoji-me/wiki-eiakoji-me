# Demystifying System Design Archetypes — A Case Study on the Architecture of Editing Engines

*Exploring how data structures, algorithms, and state mutations form the foundations of complex interactive applications.*

*(Back-ported from Medium draft `828f8a0c014f` to `wiki.eiakoji.me` at `/articles/case-study-architecture-of-editing-engines/`.)*

---

## From Data Structures to System Design Archetypes

Algorithmic patterns for solving computational problems using specific data structures have been extensively studied and classified. Trees, graphs, hash tables, and other structures provide well-understood mechanisms for organizing data, while algorithms define the operations and transformations performed upon them.

At the level of systems architecture, similar recurring patterns emerge. Distributed caching, partitioned state, event-driven workflows, and real-time synchronization are recognizable architectural archetypes, each addressing a particular family of constraints.

The relationship between these levels of abstraction is worth examining.

A distributed system does not exist independently of the state it manages. Before deciding how data should be partitioned, replicated, synchronized, or persisted, one must establish how that data is represented and modified.

Consider Google Docs, Figma, Lucidchart, and modern code editors such as VS Code and IntelliJ IDEA. Though their product capabilities differ substantially, they share a foundational problem: **representing complex, mutable application state and supporting efficient, well-defined transformations against it.**

Their architectures can be understood through a progression:

**Data Structures → Algorithms → State Mutations → Architectural Mechanisms → System Design Archetypes**

This progression is not strictly linear. Architectural requirements influence data structure selection, while computational constraints shape higher-level design decisions. Nevertheless, it provides a useful method for deriving architectures from first principles rather than assembling familiar infrastructure components.

![Figure F01 — From Data Structures to System Architecture](../../diagrams/editing-engines-case-study/F01-data-structures-to-architecture.png)
*Figure F01 — From Data Structures to System Architecture: The relationship between state representation, algorithms, mutation semantics, and architectural mechanisms.*

The editing engine provides a useful case study for examining this relationship.

---

## The Editing Engine: Representing Structured State

A naive implementation of a text editor might represent an entire document as one contiguous string.

For small documents, this model is straightforward. However, as documents grow and acquire formatting, tables, images, and nested structures, its limitations become increasingly apparent.

Consider a document containing a heading, a paragraph with bold text, and a table. A flat sequence of characters does not independently represent the semantic relationships between these elements.

A more useful abstraction is the **structured document model**.

Modern rich-text editors commonly represent their contents using hierarchical nodes, conceptually similar to an Abstract Syntax Tree (AST) in compiler design.

A simplified document might be represented as:

```text
Document (doc_99)
├── Heading (h1)
│   └── Text: "Architecture Spec"
├── Paragraph (p1)
│   ├── Text: "Distributed "
│   └── Bold Text: "Systems"
└── Table (t1)
    ├── Row (r1)
    │   ├── Cell (c1)
    │   └── Cell (c2)
    └── Row (r2)
```

The document is now an N-ary tree: each node may contain multiple children, and parent-child relationships express structural containment.

Node attributes and inline formatting marks provide additional semantics. A heading has a level; a paragraph may have an alignment; a text run may carry bold, italic, or hyperlink annotations.

This model resembles the structure of Microsoft Word's Office Open XML representation, where paragraphs, text runs, and formatting properties are explicitly represented. The persisted XML format is not necessarily identical to the editor's in-memory model, but the structural principle is similar.

The tree also makes document correctness more explicit. A schema can constrain which node types may contain others. For example, a table row may require table cells, while a paragraph may permit only inline content.

These constraints establish the conditions under which a document remains structurally valid.

![Figure F02 — Rendered Document vs. Structured Object Model](../../diagrams/editing-engines-case-study/F02-rendered-vs-structured-model.png)
*Figure F02 — Rendered Document vs. Structured Object Model: A visual document mapped to its underlying hierarchy of nodes, attributes, and text runs.*

### Representation is not rendering

An important distinction is that the document model and its visual representation are separate concerns.

The model describes *what the document contains*. The renderer determines *how that content appears*.

For a browser-based editor, rendering may involve DOM elements, Canvas, or other rendering techniques. The editing engine maintains its own logical state and translates that state into visual output.

This separation permits the same underlying document model to support different display environments, serialization formats, and editing interfaces.

---

## Addressability, Indexing, and Efficient Mutation

Representing content as a tree solves the problem of structural organization. It does not, by itself, guarantee efficient access or mutation.

Suppose a document contains 10,000 paragraphs and a user modifies paragraph `p8421`.

A naive tree traversal may require inspecting numerous nodes before locating the target. If nodes have stable identifiers, an auxiliary index can provide direct access.

A simplified Java representation might be:

```java
record DocumentNode(
    String id,
    NodeType type,
    Map<String, Object> attributes,
    List<DocumentNode> children
) {}

Map<String, DocumentNode> nodeIndex = new HashMap<>();
```

The index maps a node identifier to its corresponding object.

```java
DocumentNode node = nodeIndex.get("p8421");
```

Hash-map lookup is expected O(1) under ordinary assumptions, although pathological collisions and implementation details can affect worst-case behavior.

The distinction is important: **constant-time node lookup does not imply constant-time node mutation.**

Changing an attribute on a mutable node may be inexpensive. Inserting a child into an array-backed list may require shifting elements. Moving a subtree can require updating parent references, child order, and auxiliary indexes.

Persistent immutable document models may additionally require rebuilding portions of the tree.

![Figure F03 — The Tree and Node Index](../../diagrams/editing-engines-case-study/F03-tree-and-node-index.png)
*Figure F03 — The Tree and Node Index: A hierarchical document model paired with an auxiliary map for node addressability.*

### 1. Efficient text manipulation

Another problem remains: how should the editor represent the text contained within individual nodes?

A paragraph could hold a contiguous character array. But inserting characters in the middle of a large array may require shifting subsequent elements, producing O(N) work.

Specialized text structures can reduce this cost.

**Ropes** organize text into a tree of smaller strings. Balanced implementations support operations such as insertion, deletion, and splitting without routinely copying the entire text buffer.

**Piece tables** maintain references to segments of an original buffer and an append-only buffer containing inserted text. Editing changes the sequence of pieces rather than repeatedly rewriting the original content.

These mechanisms are especially relevant to code editors, where files may be large and character-level mutations frequent.

Neither structure is universally superior. Ropes introduce balancing and tree-maintenance costs; piece tables require managing potentially fragmented piece sequences and efficient position lookup.

### 2. Choosing structures by operation profile

| Data structure | Algorithms / operations | Application mechanism |
| :--- | :--- | :--- |
| **N-ary Tree** | Traversal, insertion, reparenting, subtree manipulation | Document hierarchy, structured content |
| **Hash Map** | Hash-based lookup, indexing, updates | Direct node addressability by ID |
| **Rope** | Split, concatenate, insert, delete | Efficient editing of large text buffers |
| **Piece Table** | Piece insertion, splitting, range deletion | Incremental text editing without rewriting the original buffer |
| **Graph** | Traversal, dependency analysis, edge updates | Diagram connectivity, object references |
| **Abstract Syntax Tree** | Parsing, tree traversal, structural transformation | Code analysis, refactoring, semantic operations |
| **Ordered Log** | Append, sequential replay, checkpointing | Operation history, state reconstruction, versioning |

*Table T01 — Data Structures and Their Application Responsibilities.*

The appropriate choice depends on the dominant operations. An editor optimized for manipulating large text buffers may require a different internal representation from a diagram editor that primarily moves and connects discrete objects.

---

## Editing as a Sequence of State Transformations

Once the document model has been established, editing becomes a problem of applying valid transformations against structured state.

Consider a user placing the cursor inside a paragraph and pressing Enter.

In a flat text representation, this might appear to be the insertion of a newline character.

In a structured editor, it can produce an entirely different operation: splitting one paragraph node into two.

```text
Before:
Paragraph p1
└── "Distributed |systems"
Operation:
SPLIT_BLOCK(p1, offset=12)
After:
Paragraph p1
└── "Distributed "
Paragraph p2
└── "systems"
```

The editing engine interprets the user command, determines the relevant document context, constructs a mutation, and applies it while preserving the document schema.

The distinction between a user command and its resulting operation is significant.

Clicking a Bold button is a user command. The resulting mutation might be:

```json
{
  "type": "ADD_MARK",
  "nodeId": "p1",
  "start": 12,
  "end": 19,
  "mark": "bold"
}
```

Similarly, inserting text, removing content, moving a paragraph, or resizing a canvas object can be expressed through structured operations.

![Figure F04 — Editing as a Tree Transformation](../../diagrams/editing-engines-case-study/F04-editing-tree-transformation.png)
*Figure F04 — Editing as a Tree Transformation: A user interaction converted into a structural mutation, showing the before-and-after document models.*

### Editing transactions

Some user actions require multiple low-level mutations.

Pasting a formatted paragraph, for example, may involve creating nodes, inserting text, applying formatting marks, and updating the selection.

The editing engine can group these changes into a logical transaction. The transaction may then be validated against schema rules, applied to the document model, and recorded for undo/redo.

This local transaction is distinct from an ACID database transaction. Its atomicity and visibility guarantees depend on the editor's implementation.

The central principle remains:

**An editing operation is a well-defined transformation of structured application state.**

This is a more useful abstraction than attempting to discover every change by comparing complete document snapshots.

---

## Generalizing the Model Across Applications

The same foundational ideas appear in multiple application families, although the structures and operations differ.

### 1. Rich-text editors: document trees

Google Docs-style applications primarily manipulate ordered document content: paragraphs, headings, tables, text runs, and formatting attributes.

The tree represents logical containment and document order. Editing operations modify text, structure, or formatting.

### 2. Visual design tools: scene graphs and object hierarchies

A Figma-style canvas operates on frames, groups, layers, text elements, and geometric objects.

Its logical model can be illustrated as:

```text
Canvas
├── Frame A
│   ├── Rectangle r1
│   ├── Text t1
│   └── Component Instance c1
└── Frame B
    └── Rectangle r2
```

Each object may have properties describing position, dimensions, rotation, opacity, and appearance.

Moving a rectangle changes geometric attributes. Grouping objects changes hierarchical relationships. Component instances may introduce references to shared definitions.

The application therefore combines a scene hierarchy with additional relationships that can be modeled as graph-like references.

Figma has publicly described a tree of document objects and an addressable object-property representation. The example here illustrates those concepts rather than reproducing its proprietary implementation.

### 3. Diagramming tools: graphs and connectivity

A Lucidchart-style application introduces another important relationship: explicit connections between objects.

A workflow diagram may contain nodes representing activities and directed edges representing transitions.

The data model must preserve both object properties and graph relationships.

Deleting a node may require updating incident edges. Moving a shape can require recomputing connector geometry. Changing a connection may alter the semantics of the diagram itself.

A tree alone is insufficient to express all these relationships naturally.

### 4. Code editors: text models and syntax trees

VS Code and IntelliJ IDEA provide another instructive contrast.

A source-code editor must efficiently manipulate text while also understanding programming-language structure.

These responsibilities may involve distinct internal representations:

**Text buffer → Parser → Syntax tree → Symbol index → Semantic analysis**

The text buffer supports character-level editing. A syntax tree represents classes, methods, expressions, and declarations. Symbol indexes support reference resolution and navigation.

Autocomplete provides a practical illustration: the editor identifies the cursor context, while language analysis determines which methods, variables, or symbols are valid candidates.

This additional intelligence is made possible by combining data structures and incremental algorithms; it is not simply a property of the text buffer.

![Figure F05 — Editing Models Across Applications](../../diagrams/editing-engines-case-study/F05-editing-models-across-applications.png)
*Figure F05 — Editing Models Across Applications: Document trees, scene hierarchies, relationship graphs, and code-editor representations.*

| Application family | Dominant state representation | Typical mutation |
| :--- | :--- | :--- |
| **Rich-text editors** | Ordered document tree | Split paragraph, format range |
| **Design canvases** | Scene hierarchy and object references | Move, resize, transform |
| **Diagram editors** | Objects and connectivity graph | Add edge, reconnect node |
| **Code editors** | Text buffer and parsed syntax structures | Insert text, refactor symbol |

*Table T02 — Application Families and Their Editing Models.*

The commonality is not identical implementation. It is the separation of state representation from operations against that state.

---

## When Local State Becomes Shared and Durable

The preceding mechanisms explain how a single editing engine can represent and manipulate content.

Additional constraints emerge when multiple users or autonomous agents modify the same state, or when the application must preserve and recover historical versions.

The underlying mutation model becomes the foundation for these higher-level architectural mechanisms.

### 1. Concurrent operations and causality

Suppose Alice and Bob independently modify the same paragraph.

Alice inserts text while Bob deletes an overlapping range. Both operations originate from an earlier document state.

Stable node identifiers can help determine which object is being modified, but they do not independently resolve conflicting changes within that object.

The system must establish how concurrent operations are reconciled.

**Operational Transformation (OT)** transforms operations relative to other concurrent modifications, commonly using an authoritative operation history or coordination protocol.

**Conflict-Free Replicated Data Types (CRDTs)** define mergeable data structures and operations designed to converge under their specified consistency and delivery assumptions.

**Vector clocks** address a related question: whether events are causally ordered or concurrent. They do not independently determine how conflicting modifications should be merged.

These mechanisms therefore solve distinct problems. OT and CRDTs concern concurrent state modification; vector clocks provide causal information that may inform distributed coordination.

### 2. Persistence through operation logs

Structured mutations can also support document versioning.

Rather than storing a complete copy after every small edit, an application can persist committed operations as immutable delta records.

```json
{
  "documentId": "doc_99",
  "revision": 104,
  "operationId": "op_8421",
  "operation": {
    "type": "INSERT_TEXT",
    "nodeId": "p1",
    "offset": 12,
    "text": "distributed "
  }
}
```

Reconstructing a document then becomes a matter of loading an appropriate snapshot and replaying the subsequent committed operations in order.

$$D_n = \operatorname{Apply}(S_k, \Delta_{k+1}, \dots, \Delta_n)$$

Where:
- `D_n` — the reconstructed document state at revision `n`.
- `S_k` — the snapshot at revision `k`.
- `Δ_{k+1}, ..., Δ_n` — the ordered, committed mutations applied after that snapshot.

Periodic snapshots bound reconstruction costs. The operation log preserves the history needed for replay, recovery, and historical version access according to the application's retention policy.

### 3. The architectural progression

The local editing engine now connects naturally to broader systems design archetypes.

![Figure F06 — From Local Mutation to Distributed State](../../diagrams/editing-engines-case-study/F06-local-mutation-to-distributed-state.png)
*Figure F06 — From Local Mutation to Distributed State: Editing operations, concurrent reconciliation, durable operation logs, and snapshots.*

| Constraint introduced | Architectural mechanism | Broader archetype |
| :--- | :--- | :--- |
| **Multiple concurrent actors** | OT/CRDT, coordination | Real-Time Shared State |
| **Durable historical revisions** | Delta logs, snapshots | Partitioned & Replicated State |
| **Frequent access to shared state** | Caching and materialization | Distributed Cache |
| **Distribution across servers** | Sharding, replication, ownership | Partitioned & Replicated State |

*Table T03 — From Application Constraints to Architectural Mechanisms.*

These are not automatic implementation requirements. A single-user desktop editor may need none of the distributed coordination mechanisms. A collaborative application must select mechanisms based on its concurrency, latency, consistency, durability, and scale requirements.

The data model does not uniquely determine the system architecture. It establishes the foundation on which architectural decisions are made.

---

## From First Principles to Architectural Design

The progression from data structures and algorithms to system design archetypes is not merely a change in scale. It is a progression from representing and transforming state to coordinating, persisting, and distributing those transformations under increasingly demanding constraints.

An editing engine demonstrates this relationship particularly well.

A hierarchical object model establishes structure. Indexes provide addressability. Specialized buffers improve mutation performance. Transactions preserve local consistency. Concurrency-control mechanisms reconcile independent changes. Operation logs and snapshots make committed state recoverable.

Each mechanism addresses a specific computational or operational problem.

The same reasoning can be applied to other system families. A reservation platform must model inventory and exclusive ownership. A workflow engine must represent states, transitions, and recovery actions. A distributed cache must represent keys, ownership, eviction, and freshness.

The architectural questions differ, but the method remains consistent:

**Establish the state model, define the permitted transformations, identify the correctness properties, and derive the mechanisms required by the workload constraints.**

System design archetypes are most useful when understood through these underlying computational relationships—not merely as reusable diagrams assembled from familiar technologies.
