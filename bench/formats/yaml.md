# Format: YAML

Write YAML. Answer with one fenced block: ```yaml … ```.

## Elements and groups
- The document has `elements` (a list), `links` (a list) and optionally `flows`.
- Each element has a `name`. A group has `children`, a list of elements. Nest as deep as needed.
- Optional keys: `type` (a free word: service, person, factor, institution…), `tech` (technology), `description`, `tags` (a list of free words such as `planned`), `attrs` (a map of details: `why`, `source`, any other key).
- An element that belongs to several groups: put it under one of them and list the others in `also`.
- Quote a value that contains `: `, `#`, or starts with a special character (`"…"`).

## Links
- Each link has `from` and `to`: the names of two elements. If two elements share a name, write the path: `Backend/config.ts`.
- Optional: `label`, `type` (async, data or a free word), `direction` (`forward` by default, `both`, or `none`), `polarity` (`+` increases or supports, `-` decreases or opposes), `weight` (a number), `tags`, `attrs` (`source`, `when`…).
- A link can point at another link: `to: "(Premise -> Thesis)"`.

## Flows
`flows` is a list of numbered sequences: each has a `title` and `steps`, a list of `from`, `to`, `label`.

## Example
```yaml
{{EXAMPLE}}```
