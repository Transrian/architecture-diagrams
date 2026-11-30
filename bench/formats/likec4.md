# Format: LikeC4 (diagram v1, the current format)

Write the LikeC4 dialect below. Answer with one fenced block: ```likec4 … ```.

## Elements and groups
- First line: `// diagram v1`. Then a `model { }` block (plus `views { }` for flows only). Never write a `specification` block.
- An element: `id = kind 'Title'`, optionally followed by `{ … }` holding its children and details. Nesting makes groups.
- Kinds (fixed list): system (a group), machine, service, component, data, doc, person, external, hardware. Pick the closest one.
- Ids: letters, digits and underscores; not a keyword (model, views, view, include, style, element…). Refer to nested elements as `parent.child`.
- Inside the braces, one statement per line, tags FIRST, then `description '…'`, `technology '…'`, `metadata { key 'value' }`.
- Tags (fixed list, one state per element): #planned #doing #done #impacted #deviation #blocked #waiting #frozen; marks #new #removed #assumed combine with a state. Any other tag is refused: put other labels in metadata, `tags 'public, pii'`.
- An element that belongs to several groups: put it under one of them and add metadata `also 'Other group'`.
- Only person and external may stay at the root, outside a group.

## Links
- `a.b -> c.d 'label'`, never between an element and its own parent or child. With details: `a -> b 'label' {` newline `#done` newline `metadata { source 'interview 2' }` newline `}`.
- Relation kinds: `a -[async]-> b` message or event, `a -[data]-> b` data copied or synced; plain `->` a call or use.
- Polarity: start the label with `+` (increases, supports) or `-` (decreases, opposes): `stress -> sleep '- disturbs'`.
- No direction: add metadata `direction 'none'`. Both ways: write two links.
- A link cannot point at another link.

## Flows
```
views {
  dynamic view flow1 {
    title 'Title of the flow'
    a -> b 'first step'
  }
}
```

## Example
```likec4
{{EXAMPLE}}```
