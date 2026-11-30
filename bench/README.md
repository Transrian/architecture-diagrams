# Diagram format benchmark

Which source format lets language models, **including small ones**, write complex diagrams
reliably? The benchmark gives the same material to models in five formats and measures validity,
repairs, fidelity, readability, stability and cost. It decides the shape of a possible
`diagram v2` format for the skill.

Nothing here is needed by the skill itself: `bench/` has its own dependencies and is not part of
the build or of `npm test` at the repository root.

## Setup

```sh
cd build && npm ci --legacy-peer-deps && node build.mjs && cd ..   # the LikeC4 engine (format likec4)
cd bench && npm install                                            # yaml, mermaid, jsdom
npm test                                                           # unit tests + every case round-trips
node run.mjs validate                                              # case checks, per-format expressiveness
```

## What is compared

| Format | File | Validated by |
|---|---|---|
| `likec4` | current `// diagram v1` dialect | the skill's own engine (same errors as `diagram.mjs check`) |
| `mermaid` | `flowchart` | the real Mermaid parser (in a worker thread with jsdom) |
| `yaml` | nested `elements` + `links` | `yaml` + name resolution |
| `json` | same shape as YAML; JSON Schema available for constrained decoding | `JSON.parse` + name resolution |
| `outline` | draft v2: indented list + one line per link | [`lib/formats/outline.mjs`](lib/formats/outline.mjs), deliberately tolerant |

Fairness: every system prompt is the same preamble ([`lib/prompts.mjs`](lib/prompts.mjs)) plus one
guide per format ([`formats/*.md`](formats)) of comparable length and structure. Every guide shows
**the same example** ([`formats/example.yaml`](formats/example.yaml)), serialized automatically by
that format's serializer: no format gets a better example. `node run.mjs guide outline` prints a
system prompt. Each format documents its own conventions for what its syntax lacks (Mermaid has no
link on a link; LikeC4 refuses free tags, so they go in metadata), and the scorer reads those
conventions back, so a format is not penalized for using its documented workaround.

## Cases

20 cases in [`cases/`](cases): material + reference graph + questions + update requests. The
authoring rules and the scoring of each structure are in [`cases/SCHEMA.md`](cases/SCHEMA.md).

| # | Domain | Subject | Main structures |
|---|---|---|---|
| 01 | infra | Terraform AWS repository, web exposure | groups, exposure, async, flow |
| 02 | dev | small web application's code | modules vs runtime, request flow |
| 03 | dev | event-driven microservices (compose, k8s, topics) | async, ingress exposure, OIDC flow |
| 04 | dev | refactoring impact of a legacy monolith | work states (planned, doing, blocked…) |
| 05 | psychology | cognitive model from a clinical vignette | polarity, vicious circles |
| 06 | psychology | genogram over 3 generations | unions (n-ary), notation |
| 07 | sociology | actor network from interviews | multi-membership, undirected, weights |
| 08 | politics | legislative procedure | flow, navette loop, conditions |
| 09 | politics | local conflict over a dam | attribution, uncertainty, neutrality |
| 10 | history | causes of an event per historians | time, disputed links (link on link) |
| 11 | law | eligibility conditions of a grant | AND/OR, exceptions |
| 12 | biology | insulin signalling pathway | activation/inhibition, compartments |
| 13 | ecology | lake food web | weights, cycles, stocks |
| 14 | economics | housing market dynamics | reinforcing/balancing loops, delays |
| 15 | argumentation | debate map | attacks on inferences |
| 16 | organisation | matrix organisation | double reporting |
| 17 | investigation | shell companies | amounts, dates, sources, confidence |
| 18 | literature | characters of *Les Misérables* | asymmetric relations over time |
| 19 | stress | ~300-element platform, tricky labels | scale, parser robustness |
| 20 | scope | influence/interest matrix, timeline | out of scope: graceful degradation |

Everything is invented except public knowledge (procedure, textbook pathway, public-domain novel).

## Tasks

- **create**: material → diagram (the core task); scored against the reference.
- **update**: the reference written in the format + one change request → full updated file;
  scored as *changes applied × everything else preserved*.
- **qa**: the reference written in the format + questions → answers. Measures whether the format
  is **readable** by a model (the other half of the loop).
- **reorganize**: a flat list of elements and links → grouped diagram.
- **memory**: no material (public subjects only); measures inventions.
- After a valid **create**/**memory**, the model also answers the questions from **its own
  diagram** (`own QA`, disable with `followupQA: false`): did the information survive?

Each conversation allows `maxRepairs` repair turns: the validator's messages are sent back, as the
skill does.

## Scores

Per job, in `results/<run>/results.jsonl`; aggregated in `report.md` and `results.csv`.

- **valid 1st / valid / repairs**: parses without repair, after repairs, turns used.
- **nodes / links**: recall of the reference's essential elements and links. Names match ignoring
  case, accents and punctuation, with aliases and typo tolerance; a reversed or group-level link
  gets half credit.
- **groups**: pairwise grouping F1. **precision**: produced elements matching the reference (it is
  not exhaustive: read with care). **forbidden**: plausible inventions drawn.
- **structures**: one score per declared feature (polarity, cycles, multi-membership, link on
  link, attribution…), invalid diagrams counting as 0. This is where formats differ most.
- **readability**: violations of the skill's rules (children per group, depth, label lengths).
- **stability**: overlap of matched elements across repetitions.
- **tokens / latency**: input and output tokens as reported by the API.

## Running

1. Copy [`config.example.json`](config.example.json) and set the endpoint. Any OpenAI-compatible
   chat API works (vLLM, Ollama `/v1`, LM Studio, llama.cpp server, LiteLLM, hosted APIs). The key
   is read from the environment variable named by `apiKeyEnv`, never from the file.
   Options: `temperature`, `maxTokens`, `timeoutMs`, `concurrency`, `jsonSchema` (sends the JSON
   Schema as `response_format` to the `json` format), `extraBody` (merged into the request, e.g.
   to disable a reasoning mode), `headers`, `price` (per million tokens, for the estimate).
2. Check the size: `node run.mjs plan --config my.json`.
3. Pilot first ([`config.pilot.json`](config.pilot.json): 4 cases, create only, 1 repetition),
   read a few raw answers, then run the full matrix:

```sh
export BENCH_API_KEY=…
node run.mjs run --config config.pilot.json --run pilot
node run.mjs run --config my.json --run full-2026-12    # resumable: re-run the same command after an interruption
node run.mjs report full-2026-12                        # rebuild the report
node run.mjs rescore full-2026-12                       # after a scorer fix: recompute scores from the raw answers
node run.mjs explain full-2026-12 <key>                 # found / missed / unmatched elements and links of one result
```

`results/` is git-ignored, and so is `config.local*.json` (for configurations naming private
endpoints). Every conversation is kept in `results/<run>/raw/<key>/` (prompts, answers and the
own-QA reply) to inspect failures; `key` is in `results.jsonl`. `rescore` keeps validity, tokens
and timings, and saves the previous `results.jsonl` as `results.jsonl.bak`.

## Self-test without a model

```sh
npm run selftest     # mock models: "perfect" replays the references, "noisy" drops elements,
                     # renames one and breaks half of the first attempts
```

It exercises the whole pipeline (prompts, repairs, scoring, report) in seconds.

## Other commands

```sh
node run.mjs show 05 outline        # a case's reference in a format (review a case)
node run.mjs prompt 05 yaml update  # exact prompts of a job
node run.mjs validate 05            # one case
```

## Limits to keep in mind

- Fidelity is measured against one reference; a different but sensible grouping loses points on
  `groups` only, and extra correct detail lowers `precision`. Compare formats, not absolute values.
- Small sample per cell: use `reps` ≥ 3 and look at differences larger than the spread.
- Temperature, model versions and the exact prompts are recorded in `results/<run>/config.json`
  and `raw/`; keep them with any conclusion.
- The `outline` parser is a draft written for this benchmark: its error messages and tolerance are
  part of what is tested.
