# Golden baseline fixtures

Reference dumps of the **current** engine's behaviour, captured before the size-reduction
work changes anything. A later version of the engine must produce the same semantic views
(same fields, same values) and stay within the same layout-quality envelope as recorded here.

Captured with `node test/tools/golden.mjs` (engine, this directory) and
`node test/tools/golden.mjs screens` (screenshots + icon sheet + manifest into
`../../.local/golden-check/`, which is git-ignored). The tool loads the built
`skills/architecture-diagrams/assets/engine.mjs` exactly like the CLI does, so run
`npm run build` first in the worktree.

## Layout

| File | Contents |
|---|---|
| `<name>/<TB\|LR\|BT\|RL>.json` | semantic view dumps, no geometry |
| `<name>/metrics-<TB\|LR\|BT\|RL>.json` | layout quality metrics per view |
| `reference.geometry.json` | full raw geometry (nodes + edge points) for `reference.c4`, `TopBottom`, expansion `none` and `all` |

`<name>` ∈ `reference` (examples/reference.c4), `web-shop` (examples/web-shop.c4),
`web-shop-v2` (examples/web-shop-v2.txt).

## Dimensions

- **directions** — the engine accepts `TopBottom`, `LeftRight`, `BottomTop` and `RightLeft`
  (see `orient` in src/engine/vocabulary.mjs). The viewer UI only offers the first two, so all
  four are captured; a later engine must accept all four without errors.
- **expansion sets** — `none` (nothing unfolded), `single:<top-level group id>` (each top-level
  group unfolded one by one), `all` (every group unfolded). The viewer passes exactly this kind
  of `expand` set to `compute` (src/viewer/data.js); the CLI exposes no expand flag.
- **flowDirection** — always `null` in the fixtures: dynamic (flow) views then follow the
  schema direction, which is the viewer's default before the user picks a flow direction.

## Semantic dump schema (`<dir>.json`)

```
{
  source, direction, flowDirection: null,
  expansions: {
    "<set>": [ view, ... ]          // views sorted by id
  },
  rawIds: {
    relations: { "<canonical>": "<LikeC4 raw id>" },   // model level
    edges:     { "<canonical>": "<LikeC4 raw id>" }    // view level, flat across views
  }
}
```

Per view: `id`, `title`, `viewOf`, `_type`, `generated`, `focus` (null unless a question view),
`nodes[]`, `edges[]`.

Per node: `id`, `parent`, `children` (ids), `level`, `title`, `description`, `shape`, `kind`,
`tags`, `inEdges`/`outEdges` (canonical edge ids), plus the decorations added by
`decorate`/`groupSummary` in src/engine/views.mjs: `state`, `marks`, `metadataPlain`, `type`,
`freeTags`, `also`, `icon`, `iconHow`, `drill`, `unfold`, `expanded`, `hidden`, `assumedCount`,
`rollup`, `internalLinks`, `externalLinks` (the group fields are null when the node is not a
collapsed group).

Per edge: `id` (canonical), `source`, `target`, `label`, `relations` (canonical relation ids),
`count`, `state`, `mixed`, `marks`, `assumedCount`, `kind`, and the full `relationList`
(`id`, `sourceId`, `targetId`, `title`, `kind`, `state`, `marks`, `metadata`, `type`,
`freeTags`, `direction`, `polarity`, `weight`, `refs`).

**Excluded on purpose:** `x`/`y`/`width`/`height`, `bounds`, `points`, `labelBBox`, `color`,
`style`, `modelRef` — anything geometric or presentational.

### Canonical id normalizer

LikeC4's internal edge/relation ids are cache-order dependent and would change between
engines. Every dumped `id` for an edge or relation is instead:

```
id = fnv1a32-hex of:  source + "\u0000" + target + "\u0000" + ordinal
```

FNV-1a 32-bit, 8 hex chars (see `fnv1a`/`canonId` in test/tools/golden.mjs). Deterministic per
view and stable across engines.

- **Relations** (model level): `ordinal` = index of the relation within its `(source, target)`
  pair, relations in the pair sorted by LikeC4 raw id.
- **Edges** (view level): `ordinal` = index of the edge within its `(source, target)` pair,
  edges in the pair sorted by LikeC4 raw id.
- `inEdges`/`outEdges`/`relations`/`relationList[].id` all carry canonical ids.

LikeC4's raw ids are recorded **separately** in the sidecar field `rawIds`, for reference only
— do not use them for comparisons across engines.

## Metrics schema (`metrics-<dir>.json`)

`expansions[<set>][]` — one entry per view (sorted by id):

| Field | Definition |
|---|---|
| `bounds`, `width`, `height`, `area` | the engine-reported view bounds and their area |
| `contentWidth/Height/Area` | min/max over node boxes (the actually drawn content) |
| `nodes`, `edges` | counts |
| `overlappingSiblingPairs` | pairs of nodes sharing a `parent` whose boxes intersect with positive area (expected **0**; `overlappingSiblings` lists up to 10 pairs) |
| `edgeCrossings` | straight-line proxy: proper crossings of center-to-center segments between node centers, shared endpoints excluded |
| `labelBoxOverlapEdges/Pairs` | edges whose `labelBBox` overlaps ≥ 1 node box, and the total (edge, node) overlap count; `labelBoxOverlapDetail` lists up to 20 cases |
| `borderTouch` | edge endpoints within 2 px of their node's border (strict) |
| `borderTouchArrow` | start within 2 px, end within 14 px — LikeC4 stops the line short of the target border by the arrowhead length (6–14 px observed); a future layout is expected to keep this property |

### Current quality bar (baseline)

- `overlappingSiblingPairs` is **0** in every view of every file.
- `reference` edge crossings (sum over all views and expansion sets): `TopBottom` 113,
  `LeftRight` 95, `BottomTop` 110, `RightLeft` 95 — a replacement layout may not be much worse:
  keep crossings ≤ 1.25× and `area` ≤ 1.5× per view.
- Edge labels already overlap node boxes in a fair number of views today (hundreds of
  (view, edge) instances); the future layout's target is "labels clear of nodes", measured the
  same way.
- `borderTouchArrow.ratio` is 1.0 for nearly all views; the exceptions (dynamic flow views, see
  `registerDelivery` step-10) are recorded in the fixtures.

## Geometry (`reference.geometry.json`)

`{ source, direction: "TopBottom", flowDirection: null, expansions: { none: [...], all: [...] } }`
— per view: `view`, `bounds`, `nodes` (id, x, y, width, height, level) and `edges` (canonical
id, `rawId`, source, target, `points`). This is the pixel-level reference for comparing a
future custom layout against the Graphviz one on the identical views.

## Regenerating

```sh
npm run build                                  # in the worktree (build/node_modules is a symlink)
node test/tools/golden.mjs                     # rewrite all JSON fixtures in test/fixtures/golden/
node test/tools/golden.mjs check               # recompute + diff, exit 1 on drift
ARCHD_CHROMIUM=~/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome \
  node test/tools/golden.mjs screens           # screenshots + icon sheet + manifest in .local/golden-check/
```

`check` is the CI-style gate for the size work: after changing the engine, run it and the
fixtures must match (or the diff is a feature change and needs review).

## Known baseline quirks (recorded, do not "fix" silently)

- `web-shop.c4` (v1) and `web-shop-v2.txt` (v2) are *not* byte-equivalent diagrams: v2 adds a
  question view (`Who handles a wallet payment`) and v2's slugs differ from v1's identifiers
  (`web_shop` vs `shop`, `backend` vs `back`, …). Compare each file against its own fixtures.
- Dynamic view `registerDelivery` (reference.c4): the `step-10` edge (worker → deliveries) has
  both endpoints 100+ px from their node boxes in `TopBottom` — visible in the baseline; a
  future layout must not make this worse.
- The `index` overview of `reference.c4` is user-declared with its own `autoLayout`, so its
  bounds are identical for all four directions (an explicit `autoLayout` rule always wins).
