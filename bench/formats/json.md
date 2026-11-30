# Format: JSON

Write one JSON object. Answer with one fenced block: ```json … ```.

## Elements and groups
- The object has `elements` (an array), `links` (an array) and optionally `flows`.
- Each element has a `name`. A group has `children`, an array of elements. Nest as deep as needed.
- Optional keys: `type` (a free word: service, person, factor, institution…), `tech` (technology), `description`, `tags` (an array of free words such as `planned`), `attrs` (an object of string details: `why`, `source`, any other key).
- An element that belongs to several groups: put it under one of them and list the others in `also`.
- Escape double quotes inside strings (`\"`).

## Links
- Each link has `from` and `to`: the names of two elements. If two elements share a name, write the path: `Backend/config.ts`.
- Optional: `label`, `type` (async, data or a free word), `direction` (`forward` by default, `both`, or `none`), `polarity` (`+` increases or supports, `-` decreases or opposes), `weight` (a number), `tags`, `attrs` (`source`, `when`…).
- A link can point at another link: `"to": "(Premise -> Thesis)"`.

## Flows
`flows` is an array of numbered sequences: each has a `title` and `steps`, an array of `from`, `to`, `label`.

## Example
```json
{{EXAMPLE}}```
