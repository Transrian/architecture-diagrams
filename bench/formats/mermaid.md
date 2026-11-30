# Format: Mermaid flowchart

Write a Mermaid `flowchart`. Answer with one fenced block: ```mermaid … ```.

## Elements and groups
- First line: `flowchart LR`.
- Each element is a node with a short id and a quoted label: `orders["orders-api"]`. Ids use letters, digits and underscores; avoid the words `end`, `graph`, `subgraph`, `style`, `class`.
- A group is a `subgraph id["Title"]` … `end` block; nest subgraphs as deep as needed.
- A description goes after `<br/>` inside the label: `orders["orders-api<br/>creates orders"]`.
- Tags are classes: `orders["orders-api"]:::planned` (one class), plus one line `class orders new` per extra tag; `class groupId planned` for a subgraph.
- Inside labels, write `#quot;` for a double quote.
- An element belongs to one subgraph only. Mermaid has no types and no other details: keep them out.

## Links
- `a --> b` directed, `a <--> b` both ways, `a --- b` no direction.
- `a -.-> b` a message or event (async), `a ==> b` data copied or synced.
- A label goes between pipes: `a -->|"label"| b`.
- Polarity: start the label with `+` (increases, supports) or `-` (decreases, opposes): `stress -->|"- disturbs"| sleep`.
- A link cannot point at another link.

## Flows
Mermaid flowcharts have no numbered flows: leave them out.

## Example
```mermaid
{{EXAMPLE}}```
