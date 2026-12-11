---
name: architecture-diagrams
description: Draw or update an interactive architecture diagram — nested groups the user zooms into, with work-state tags (planned, doing, done…) — as a short indented text file, rendered to a self-contained HTML page. Use when the user asks for a diagram, schema or map of a system (software, infrastructure, or any set of linked things: an organization, a theory, a history), or when a plan spans several components and the links between them.
---
# Architecture diagram

An interactive architecture diagram shows how a system is built, as nested groups the user zooms into one level at a time. State tags show which parts your work changes. The same diagram is rendered to a self-contained HTML page with semantic zoom, details and version history, without network access.

When to draw:
- The user asks for a diagram, schema or map: draw it.
- Your plan or analysis spans several components and the links between them, or so many changes that text alone makes them hard to picture: draw it before changing anything, then keep the states current while you work.
- Anything simpler (a question, a one-file fix, a small change): do not draw. Do not draw either when the user says they do not want one.
Once a subject has a diagram, keep it current when your work changes what it shows.
The diagram is not a log: no task boxes, no proof boxes, no history. Progress shows only as states on architecture elements; detail goes in `key: value` lines.

## Command
The command is `scripts/diagram.mjs` in this skill's directory (the directory holding this file). Run it with Node and its absolute path, from the workspace:
- `node <this skill's directory>/scripts/diagram.mjs render <file>` validates the diagram and writes its HTML page.
- `node <this skill's directory>/scripts/diagram.mjs check <file>` validates only, writing nothing.
- `node <this skill's directory>/scripts/diagram.mjs serve <file>` follows the file live on a localhost page.

## Files
- One diagram per subject: `.diagram/<short-kebab-topic>.txt` at the workspace root. Before creating one, list `.diagram/*.txt` and `.diagram/*.c4` and continue an existing diagram on the same subject. Older `.c4` diagrams (first line `// diagram v1`, LikeC4) still work: edit them in their own format, never convert one unless the user asks.
- `.diagram/` ignores itself in git (the command writes its `.gitignore`). Accepted versions are kept beside the file, in `<file without extension>/`.

## Workflow
1. Write or edit the file with your normal file tools.
2. After every save, run `render` on it. It prints a `[diagram]` verdict. On "does not parse" or "refused", fix the file and run it again: no HTML is written until the diagram is valid. "Advice" and "Notes" lines do not block; check the notes (names the command had to guess).
3. When valid, it writes `<file without extension>.html` and prints its path. Give the user that path as a `file://` link. It is a snapshot: re-run `render` after each change. When your answer is about one element or one view, add `--focus "<element name or view title>"`: the printed link opens the page on it.
4. For live viewing while you work, the user can run `serve` on the file and keep the page open (it follows the file; verdicts print in that terminal).
Do not spend time opening the HTML yourself; the verdict is the check.

## Format
Shape: a hierarchy, never a flat list.
- Each top-level group is a schema: one button at the top of the page. Unrelated subjects are separate schemas.
- Aim for at most 7 children per group and 6 levels (schema > up to 4 nested groups > leaf). When a group would get more, add an intermediate group by function (entry, apps, inference, storage, monitoring…), not only by host. These sizes are targets: when the user asks for a deeper or denser schema, exceed them; the verdict lists them as advice and still accepts the diagram.
- Only `[person]` and `[external]` elements may stay at the root, outside a schema. Docs and data go inside the schema they belong to.
- The viewer makes one view per group: the schema view (its button) and a drill-down view per nested group (the user unfolds a group in place with a click, or zooms into it). Do not describe those views; only numbered flows and question views (below).
- Short labels with real names (files, services, hosts): title ≤ 32 chars, description ≤ 80, technology ≤ 40, relation label ≤ 30. Why, numbers, commits and test results go in `key: value` lines, shown when the user clicks.
- Draw links between the most precise elements; the viewer merges them at higher levels ("3 links").
- No limit on the total: a whole platform can hold hundreds of elements, since the user sees one level at a time. Remove what the subject no longer needs.

Syntax: the first line is `// diagram v2`, then an indented list. Lines starting with `//` are comments.
- One element per line: `Title [type, technology] #tags "description"`; all but the title is optional. Indent a child two spaces under its group: a line with lines indented under it is a group.
- types: system (a schema or a group; the default for a group), machine (host, VM, cluster), service (process, container, API), component (module, file, pipeline stage; the default for a box), data (database, index, topic, bucket, dataset), doc, person, external, hardware (GPU, disk). Outside software, any other word works (`[factor]`, `[law]`, `[team]`): it is shown as written.
- Icons are automatic: from the technology (write the product's usual name: `[data, PostgreSQL]`, `[service, Apache Kafka]`), else the title; cloud services (`Lambda`, `Functions`) resolve inside a group named after the vendor (AWS, Azure, GCP). `icon: none` under an element removes its icon; `icon: aws:lambda` (sets aws, azure, gcp, tech, bootstrap) forces one. Never spend time looking for an icon.
- state tags, on elements and links: #planned (will change) #doing #done #impacted (not changed, but affected) #deviation (differs from the plan) #blocked #waiting (needs the user) #frozen — one state per element; marks #new #removed #assumed combine with a state (e.g. #done #new). #assumed means you inferred it, did not see it in code, config or output. An element changed before and planned again takes its next state; history goes in a `key: value` line. Other `#words` are free labels.
- details: indented `key: value` lines under an element or a link. `why`, `decided` (agent or user), `proof` (commit, command, test), optional `source` (file, command or doc provenance) have a meaning; any other key (lot, count…) is shown as is. A #deviation needs `why` and `decided`.
- An element in several groups: write it under one and add `also: Other group` under it.
- If a title contains ` -> `, `: ` or ` #`, write it in double quotes.
- Links, one per line after the elements: `Source -> Target : label`. Write names as in the file; when two elements share a title, write a path: `Backend/config.ts`. Never link a group to its own content.
- Arrows: `->` directed, `<->` both ways, `--` no direction. A label starting with `+` or `-` is a polarity (`Stress -> Sleep : - disturbs`). Details go under the link, indented (`source:`, `weight: 3`).
- link types (optional, before the colon): `A -> B [async]` message or event (producer → queue → consumer), `A -> B [data]` data copied or synced (source → destination); plain `A -> B` is a call or use (caller → callee). Tags also go before the colon: `A -> B [async] #done : publishes`.
- Beyond boxes and arrows: an AND / OR condition is its own element typed `[AND]` / `[OR]`, linked from its inputs; a relation between more than two things is its own element linked to each; a link about another link names it in parentheses: `Objection -> (Premise -> Thesis) : - attacks` (listed in that link's details, not drawn).
- Flows: a numbered sequence goes in a block at the end, `flow: Title` at the left margin, then indented steps `1. A -> B : label`; steps with the same number happen at the same time.
- Views: to answer a question about a few elements spread across the diagram, add a block at the end, `view: Title "the question"` at the left margin, then one name per line, indented (names as in links). It shows only those elements, inside their groups, with the links between them; a listed group is one box the user can unfold. If the answer is one element, do not add a view: give a link that opens on it (Workflow, step 3). Delete a view once its question is settled (target: at most 7); when you rename or remove an element, update the views that name it.
- Titles in the user's language.

Example:
```
// diagram v2
Customer [person]
Web shop
  Frontend
    Cart.tsx [component] #planned
    Checkout
      PaymentForm.tsx [component] "card fields, 3-D Secure"
      payments.ts [component] #doing
        proof: vitest 44/44
  Backend
    orders-api [service, FastAPI]
    Order events [data, Apache Kafka]
    mailer [service] #assumed

Customer -> PaymentForm.tsx : pays
PaymentForm.tsx -> payments.ts : card token
payments.ts -> orders-api : POST /orders
payments.ts -> Cart.tsx : order paid
orders-api -> Order events [async] : order created
Order events -> mailer [async] : send receipt

flow: Pay an order
  1. Customer -> PaymentForm.tsx : pays
  2. PaymentForm.tsx -> payments.ts : card token
  3. payments.ts -> orders-api : POST /orders
  3. payments.ts -> Cart.tsx : order paid
```
