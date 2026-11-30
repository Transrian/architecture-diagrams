# Format: indented list (diagram v2 draft)

Write plain text. Answer with one fenced block: ```text … ```.

## Elements and groups
- First line: `// diagram v2`.
- One element per line. Indent a child by two spaces under its group. A line with nothing under it is a single box; a line with indented lines under it is a group.
- After the title, optionally: `[type]` or `[type, technology]`, tags such as `#planned`, and a description in double quotes.
  `orders-api [service, FastAPI] #planned "creates orders"`
- Types are free words (service, person, factor, institution…). Tags are free words after `#`.
- Details go on indented lines under the element, as `key: value` with a lowercase key: `why: …`, `source: …`, any other key.
- An element that belongs to several groups: write it under one of them and add `also: Other group` under it.
- If a title contains ` -> `, `: ` or ` #`, put the whole title in double quotes.

## Links
- One link per line, anywhere after the elements: `Source -> Target : label`.
- Refer to elements by their title. If two elements share a title, write the path: `Backend/config.ts`.
- Arrows: `->` directed, `<->` both ways, `--` no direction. `<-` points to the left.
- Polarity: start the label with `+` (increases, supports) or `-` (decreases, opposes): `Stress -> Sleep : - disturbs`.
- Optional type and tags before the colon: `A -> B [async] #done : publishes`.
- Details under the link, indented: `source: interview 2`, `when: 1914`, `weight: 3`.
- A link can point at another link written in parentheses: `Objection -> (Premise -> Thesis) : - attacks`.

## Flows
A numbered sequence of steps goes in a block at the end:
```
flow: Title of the flow
  1. A -> B : first step
  2. B -> C : second step
```

## Example
```text
{{EXAMPLE}}```
