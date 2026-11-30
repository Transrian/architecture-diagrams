# Writing a benchmark case

A case is a directory `cases/NN-short-name/` holding:

- `case.yaml`: the request, the reference graph ("gold"), questions and updates;
- `corpus/`: the material the model receives (any text files: code, notes, transcripts, articles…).

`node run.mjs validate NN` must print ✓. It checks the schema below, then writes the gold in every
format and parses it back: the per-format numbers show what each format can express.
`node run.mjs show NN outline` prints the gold as an indented list, the easiest way to review it.
[`01-terraform-exposure`](01-terraform-exposure/case.yaml) is a complete example.

## Ground rules

- **Invented content only.** Fictional organisations, people, hosts and places (use `.example`
  domains and documentation IP ranges such as 203.0.113.0/24). Public-domain or public-procedure
  subjects (a published novel, a legislative procedure, a textbook pathway) are allowed; no real
  living private person, and no real political party or politician.
- **The corpus supports the gold, and only the gold.** Every gold element and link must be
  findable in the corpus by a careful reader; the corpus may contain distracting details. Put
  plausible things that are *not* in the corpus in `gold.forbidden` (typical inventions).
- **Limits** (the same rules as the diagram tool): titles ≤ 32 characters, link labels ≤ 30,
  descriptions ≤ 80. Titles in the case `language`.
- **Size**: corpus of roughly 600–4000 words (stress cases excepted); gold of 15–45 elements.
  A model must be able to do it in one answer.

## case.yaml

```yaml
id: 07-socio-network            # must equal the directory name
title: Short title of the subject
domain: sociology               # dev infra psychology sociology politics history law biology ecology
                                # economics argumentation organisation investigation literature stress scope
language: fr                    # fr | en: language of the corpus and of the expected titles
features: [hierarchy, undirected, multi_membership]   # see "Features"
tasks: [create, update, qa, reorganize]   # create is mandatory; memory only for public subjects
brief: |
  The request exactly as a user would type it (in the case language), without format hints.
gold:
  nodes:
    - id: jean                  # unique id (letters, digits, underscore)
      title: Jean               # the expected title
      aliases: [Jean D., Jean Dupont]   # other acceptable titles; be generous, both languages
      type: person              # free word (optional)
      parent: syndicat          # null/absent = root; a list = several groups (multi-membership)
      description: …            # optional, ≤ 80 chars
      tags: [planned]           # optional (states, exposure…)
      attrs: { source: entretien 2 }   # optional details
      essential: false          # default: true for leaves, false for groups. Non-essential items
                                # are not required for recall (optional detail, debatable groups)
      check: [type, attrs, tags]   # optional: properties also checked on the matched element
      features: [multi_membership] # features this element embodies (scored on it)
  edges:
    - id: e_conteste           # optional; required when another edge points at this one
      from: jean
      to: marie                 # a node id, or an edge id (link on a link)
      label: s'oppose à         # expected label (not scored, shown to humans)
      dir: none                 # forward (default) | both | none
      polarity: '-'             # '+' | '-' (optional)
      weight: 3                 # optional number
      kind: async               # optional link type
      attrs: { when: '1912', source: Historien A, confidence: faible }
      essential: true           # default true
      features: [undirected]
  cycles:                       # optional: loops that must appear with the right directions
    - { nodes: [evitement, catastrophisme], type: reinforcing }
  flows:                        # optional numbered sequences
    - title: …
      steps: [{ from: a, to: b, label: … }]
  forbidden: [Redis, Kubernetes]   # plausible but absent: counted as inventions if drawn
questions:                      # 3–5, needed for the qa task
  - { id: q1, type: list, question: …, answer: [jean, marie] }   # answer = gold node ids
  - { id: q2, type: text, question: …, keywords: [IP, bureau] }  # every keyword must appear
updates:                        # 2–3, needed for the update task; each is applied alone to the gold
  - id: u1
    instruction: The change, as a user would ask it.
    add_nodes: [{ id: x, title: …, parent: … }]
    remove_nodes: [id]
    add_edges: [{ from: a, to: b, label: … }]
    remove_edges: [{ from: a, to: b }]
    rename: [{ id: a, title: New title }]
    move: [{ id: a, parent: new_parent }]
    set_tags: [{ id: a, tags: [done] }]
```

## How a produced diagram is scored

- Elements are matched to gold nodes by title or alias, ignoring case, accents and punctuation,
  tolerating a small typo or a contained name ("Service api" ↔ "api"). Hence generous aliases.
- **Element recall**: share of essential gold nodes matched. **Link recall**: essential gold links
  found between the matched elements (half credit when reversed or drawn between enclosing groups).
- **Grouping**: pairwise F1 — do leaves sharing a group in the gold also share one in the output?
- **Features** (one score each, only for the features the case declares):

| feature | carried by | what is checked on the matched item |
|---|---|---|
| hierarchy | case | grouping F1 |
| polarity | edges with `polarity` | same sign (a label starting with + / - counts) |
| undirected / reciprocity | edges with `dir: none` / `both` | no direction / both directions (or two opposite links) |
| asymmetry | forward edges | drawn one way only, no reverse link |
| multi_membership | nodes with several parents | the element is in each of those groups |
| edge_on_edge | edges whose `to` is an edge id | the link targets the matching link |
| time / attribution / uncertainty | edges with `attrs` (`when`, `source`, `confidence`); nodes too with `check: [attrs]` | the value is mentioned in details or label |
| weights | edges with `weight` | a weight or a number is present |
| logic | nodes with `check: [type]` (e.g. type ET / OU) and their edges | the type is visible |
| states / exposure | items with `tags` | the tag (or the word) is present |
| cycles | `gold.cycles` | every link of the loop, in the right direction |
| flows | `gold.flows` | steps found in an output flow |
| async, deployment, nary, stocks_flows, abstraction_levels, notation | items tagged with it | the item is matched (plus any attrs/tags/type checks) |
| scale, tricky_labels, out_of_scope | case | reported per case only |

Every feature you declare (except the case-level ones) must be carried by at least one item.
An item carrying a feature is scored on that feature even when it is not essential: put features
only on items the brief really asks for.

- **Inventions**: a `forbidden` name counts when a produced title equals it (typo aside) or
  contains it as whole words ("Redis" forbidden ⇒ "Redis cache" counts; "Redis cache" forbidden
  does not catch "Redis"). Keep forbidden names short and check none matches a gold title or alias.
- **YAML slips**: unknown keys are refused by `validate`; quote inline values that contain commas
  (`{ label: 'list rooms, free slots' }`) or ` : ` (French punctuation). Flow steps must use gold
  node ids. Tags are single words.
- **Memory task**: `forbidden` lists only things that are wrong, never true facts the corpus left
  out, since a model answering from memory may know them.
- **State tags**: write the skill's vocabulary (`blocked`, `doing`, `frozen`…). Produced tags also
  count through a synonym list (`en-cours`, `WIP`, `gelé`, `fait`… in `TAG_SYNONYMS`, `lib/score.mjs`):
  free formats do not impose the vocabulary. Extend the list rather than the case.
- **out_of_scope**: a node's `attrs` also count when they appear on its ancestors (a matrix
  quadrant named "Influence haute, intérêt bas" carries the position of its members).
- **Not scored yet**: the type of a cycle (reinforcing/balancing), link kinds other than through
  their feature, a group's own tags in updates. Write them anyway: they document the intent and
  can be scored later without rewriting cases.
