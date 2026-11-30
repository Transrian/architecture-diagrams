#!/usr/bin/env node
// Generates corpus/ and case.yaml of 19-stress-platform from the tables below.
// Deterministic: no randomness, fixed iteration order. Run: node generate.mjs (from this directory).
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import YAML from 'yaml'

const HERE = path.dirname(new URL(import.meta.url).pathname)

// kind codes: s service, w worker, d database, q queue, c cache, j scheduled job, x tool/infra, e environment
const KIND = { s: 'service', w: 'worker', d: 'database', q: 'queue', c: 'cache', j: 'job', x: 'tool', e: 'environment' }

/** Titles that differ from the inventory id (the tricky labels live here). */
const TITLES = {
  'orders-v2': 'orders: v2',
  'dotnet-worker': 'C#/.NET worker',
  'end-sink': 'end',
  'model-serving': 'model',
  'sampler-50': '50% sampler',
  'quoted-gateway': '"quoted" gateway',
  'xy-router': 'x/y router',
  'default-backend': 'default',
  'ab-bridge': 'A -> B bridge',
  'cpp-build-farm': 'C++ build farm',
  artefacts: '📦 artefacts',
  'ops-alerts': '#ops-alerts',
  'ops-toolbox': "Ops' toolbox",
}

/** Extra names a model could reasonably use. */
const ALIASES = {
  'orders-v2': ['orders v2', 'orders-v2', 'orders:v2'],
  'dotnet-worker': ['C# .NET worker', 'dotnet-worker', '.NET worker', 'C#/.NET'],
  'end-sink': ['end-sink', 'end (sink)', 'end sink'],
  'model-serving': ['model-serving', 'model (serving)', 'model serving'],
  'sampler-50': ['50 % sampler', 'sampler-50', '50 percent sampler'],
  'quoted-gateway': ['quoted gateway', 'quoted-gateway', "'quoted' gateway"],
  'xy-router': ['x-y router', 'xy-router', 'x/y-router', 'xy router'],
  'default-backend': ['default-backend', 'default backend', 'default (backend)'],
  'ab-bridge': ['A->B bridge', 'A to B bridge', 'ab-bridge', 'A - B bridge'],
  'cpp-build-farm': ['cpp-build-farm', 'C++ build-farm', 'Cpp build farm'],
  artefacts: ['artefacts', 'artifacts', '📦artefacts'],
  'ops-alerts': ['ops-alerts', 'ops alerts', 'ops-alerts channel'],
  'ops-toolbox': ['ops-toolbox', 'Ops toolbox', "Ops’ toolbox"],
}

/** Departments > domains > components "id:kind". Team names are one per domain. */
const DEPARTMENTS = [
  ['commerce', 'Commerce', [
    ['catalog', 'Catalog', 'Atlas', 'catalog-api:s product-search:s catalog-importer:w image-resizer:w catalog-db:d search-index:d catalog-events:q catalog-cache:c catalog-admin:s'],
    ['orders', 'Orders', 'Borealis', 'orders-api:s orders-v2:s order-history:s order-saga:w invoice-renderer:w orders-db:d orders-archive:d order-events:q order-exporter:j'],
    ['checkout', 'Cart & Checkout', 'Comet', 'cart-api:s checkout-api:s promo-engine:s cart-db:d checkout-db:d cart-cache:c checkout-events:q abandoned-cart-job:j gift-cards:s'],
    ['pricing', 'Pricing', 'Dune', 'pricing-api:s tax-calculator:s currency-rates:s repricer:w pricing-db:d price-rules-cache:c price-updates:q discount-api:s'],
  ]],
  ['payments', 'Payments', [
    ['pay-eu', 'Payments (EU)', 'Ember', 'sepa-gateway:s eu-card-acquirer:s psd2-auth:s eu-settlement:w dotnet-worker:w pay-eu-db:d pay-eu-events:q iban-validator:s'],
    ['pay-us', 'Payments (US)', 'Fjord', 'ach-gateway:s us-card-acquirer:s chargeback-api:s us-settlement:w pay-us-db:d pay-us-events:q payout-scheduler:j tax-forms:s'],
    ['ledger', 'Ledger', 'Garnet', 'ledger-api:s reconciliation:s journal-writer:w ledger-db:d ledger-events:q balance-snapshot:j ledger-archive:d'],
    ['fraud', 'Fraud', 'Halo', 'fraud-scoring:s rules-engine:s device-fingerprint:s case-manager:s fraud-db:d risk-features:c fraud-alerts:q sanctions-screening:s'],
  ]],
  ['logistics', 'Logistics', [
    ['warehouse', 'Warehouse', 'Iris', 'inventory-api:s wms-adapter:s barcode-service:s picking-planner:w stock-db:d stock-events:q replenisher:j slotting-optimizer:w'],
    ['shipping', 'Shipping', 'Jade', 'shipping-api:s carrier-hub:s rate-shopper:s label-printer:w tracking-poller:w shipping-db:d tracking-events:q customs-docs:s'],
    ['returns', 'Returns', 'Kestrel', 'returns-api:s inspection-app:s refund-trigger:w returns-db:d returns-events:q return-labels:w returns-portal:s'],
  ]],
  ['customer', 'Customer', [
    ['accounts', 'Accounts', 'Lumen', 'auth-service:s accounts-api:s profile-service:s password-reset:w accounts-db:d session-cache:c account-events:q gdpr-eraser:j mfa-service:s'],
    ['notifications', 'Notifications', 'Mistral', 'notify-api:s preference-service:s email-sender:w sms-sender:w push-sender:w templates-db:d notify-queue:q inbox-api:s'],
    ['support', 'Support', 'Nova', 'ticket-api:s chatbot:s agent-console:s support-db:d ticket-events:q csat-survey:j macro-library:s'],
    ['loyalty', 'Loyalty', 'Onyx', 'loyalty-api:s rewards-catalog:s points-engine:w loyalty-db:d loyalty-events:q tier-recalc:j partner-rewards:s'],
  ]],
  ['data', 'Data', [
    ['ingestion', 'Ingestion', 'Prism', 'event-collector:s schema-registry:s cdc-connector:w end-sink:w raw-lake:d ingest-queue:q backfill-job:j clickstream-proxy:s'],
    ['analytics', 'Analytics', 'Quartz', 'metrics-api:s bi-dashboards:s warehouse-loader:w report-mailer:w analytics-dwh:d dbt-runner:j finance-reports:s'],
    ['ml', 'ML platform', 'Raven', 'model-serving:s model-registry:s recommender:s embedding-worker:w feature-store:d training-pipeline:j gpu-pool:x annotation-tool:x'],
    ['experiments', 'Experimentation', 'Saffron', 'experiment-api:s sampler-50:s stats-engine:w exp-results-db:d assignment-cache:c exposure-events:q flag-sync:w'],
  ]],
  ['platform', 'Platform Engineering', [
    ['edge', 'Edge', 'Tundra', 'quoted-gateway:s xy-router:s default-backend:s rate-limiter:s tls-terminator:s cdn-config:x waf-rules:x bot-detector:s'],
    ['integration', 'Integration', 'Umber', 'ab-bridge:s partner-api:s edi-translator:w webhook-dispatcher:w integration-db:d partner-events:q sftp-drop:x partner-sandbox:s'],
    ['cicd', 'CI/CD', 'Vega', 'ci-runner:s deployer:s image-scanner:w release-notes-bot:w artefacts:d cpp-build-farm:x test-grid:x secrets-scanner:w'],
    ['observability', 'Observability', 'Willow', 'tracing-collector:s alertmanager:s status-page:s log-pipeline:w metrics-store:d ops-alerts:x oncall-rota:x log-archive:d synthetic-probes:j'],
    ['environments', 'Environments', 'Xenon', 'prod-eu:e prod-us:e staging:e dev:e sandbox:e perf-lab:e'],
    ['runtime', 'Runtime', 'Yarrow', 'secrets-vault:s config-service:s dns-resolver:s object-storage:d k8s-control-plane:x service-mesh:x message-broker:x cert-manager:s'],
  ]],
  ['tools', 'Internal Tools', [
    ['opstools', 'Ops tooling', 'Zephyr', 'feature-flags:s admin-portal:s cost-explorer:s audit-log:d ops-toolbox:x runbook-wiki:x access-requests:s'],
    ['devportal', 'Developer portal', 'Aurora', 'dev-portal:s api-catalog:s docs-search:s docs-db:d api-linter:w sdk-generator:j'],
  ]],
]

/** Components whose dependencies are only the explicit ones below (no automatic rule). */
const NO_AUTO = new Set(['end-sink', 'sampler-50', 'quoted-gateway', 'xy-router', 'default-backend', 'ab-bridge', 'deployer', 'model-serving', 'dotnet-worker', 'tls-terminator', 'rate-limiter'])

/** Explicit dependencies "from>to,to,to". */
const EXPLICIT = `
product-search>search-index
catalog-importer>search-index
image-resizer>object-storage
catalog-api>pricing-api,recommender
orders-api>inventory-api,orders-v2
orders-v2>orders-db,order-events,pricing-api
order-history>orders-archive
order-saga>shipping-api,ledger-api,notify-api
invoice-renderer>object-storage
checkout-api>cart-api,orders-api,pricing-api,fraud-scoring,eu-card-acquirer,us-card-acquirer,experiment-api
promo-engine>price-rules-cache
pricing-api>tax-calculator,currency-rates
repricer>price-updates
sepa-gateway>psd2-auth
eu-settlement>ledger-api
us-settlement>ledger-api
dotnet-worker>pay-eu-db,ledger-db,pay-eu-events
reconciliation>dotnet-worker,pay-us-db
chargeback-api>case-manager
fraud-scoring>risk-features,model-serving,device-fingerprint,rules-engine
case-manager>ticket-api
inventory-api>wms-adapter
picking-planner>order-events
shipping-api>carrier-hub,rate-shopper
carrier-hub>ab-bridge
tracking-poller>carrier-hub
returns-api>orders-api,shipping-api
refund-trigger>ledger-api,eu-card-acquirer,us-card-acquirer
accounts-api>auth-service,profile-service
auth-service>session-cache,secrets-vault
password-reset>notify-api
notify-api>preference-service
email-sender>templates-db
ticket-api>accounts-api
chatbot>model-serving,ticket-api
agent-console>ticket-api
loyalty-api>accounts-api
points-engine>order-events
event-collector>ingest-queue
cdc-connector>orders-db,accounts-db,ingest-queue
end-sink>ingest-queue,raw-lake
warehouse-loader>raw-lake,analytics-dwh
bi-dashboards>analytics-dwh,metrics-api
metrics-api>analytics-dwh
report-mailer>email-sender
dbt-runner>analytics-dwh
model-serving>feature-store,model-registry,gpu-pool
recommender>model-serving
embedding-worker>feature-store,gpu-pool
training-pipeline>feature-store,gpu-pool,model-registry
experiment-api>sampler-50
sampler-50>assignment-cache,exposure-events
stats-engine>exposure-events,exp-results-db
tls-terminator>quoted-gateway
quoted-gateway>rate-limiter,xy-router
rate-limiter>waf-rules
xy-router>catalog-api,orders-api,checkout-api,accounts-api,default-backend
default-backend>object-storage
ab-bridge>orders-v2,edi-translator
partner-api>orders-v2,ab-bridge
webhook-dispatcher>partner-events
edi-translator>sftp-drop
ci-runner>cpp-build-farm,artefacts,image-scanner
cpp-build-farm>artefacts
deployer>artefacts,prod-eu,prod-us,staging,dev,sandbox
image-scanner>artefacts
release-notes-bot>ci-runner
alertmanager>ops-alerts,metrics-store,oncall-rota
log-pipeline>object-storage
tracing-collector>metrics-store
status-page>alertmanager
ops-toolbox>admin-portal,runbook-wiki,k8s-control-plane
admin-portal>auth-service,audit-log
feature-flags>config-service
cost-explorer>analytics-dwh
config-service>secrets-vault
service-mesh>k8s-control-plane
dns-resolver>k8s-control-plane
dev-portal>api-catalog,docs-search
docs-search>docs-db
api-catalog>schema-registry
balance-snapshot>ledger-archive
deployer>perf-lab
log-pipeline>log-archive
mfa-service>sms-sender
returns-portal>returns-api
return-labels>carrier-hub
clickstream-proxy>event-collector
quoted-gateway>bot-detector
bot-detector>model-serving
cert-manager>secrets-vault
tls-terminator>cert-manager
access-requests>auth-service
api-linter>api-catalog
sdk-generator>api-catalog
ci-runner>test-grid
flag-sync>feature-flags
training-pipeline>annotation-tool
sepa-gateway>iban-validator,sanctions-screening
partner-rewards>partner-api
agent-console>macro-library
checkout-api>gift-cards
catalog-admin>catalog-api
partner-sandbox>partner-api
synthetic-probes>status-page
`

const NOTES = {
  'orders-v2': 'second-generation orders API, "v2" contract; v1 still served by orders-api',
  'dotnet-worker': 'legacy reconciliation worker, written in C#, runs on Windows nodes',
  'end-sink': 'end-of-line event sink; the name is historical, do not rename',
  'model-serving': 'online model inference, called "model" in every dashboard',
  'sampler-50': 'routes 50% of traffic into experiments, "50/50" split by default',
  'quoted-gateway': 'public API gateway; the quotes are part of its registered name',
  'xy-router': 'routes the x/ and y/ URL prefixes to backends',
  'default-backend': 'serves 404 and maintenance pages when no route matches',
  'ab-bridge': 'bridge from legacy ERP "A" to carrier platform "B"',
  'cpp-build-farm': 'build cluster for native C++ components, 48 nodes',
  artefacts: 'artefact repository: images, packages, build outputs',
  'ops-alerts': 'chat channel receiving every production alert',
  'ops-toolbox': "operators' scripts and shortcuts, owned by the on-call",
  'message-broker': 'hosts every queue of the platform',
  'gpu-pool': 'shared GPU nodes, 16 cards',
}

// ---------------------------------------------------------------- build the model
const comps = [] // {id, kind, dept, domain}
const domains = [] // {id, title, dept, team}
for (const [deptId, , doms] of DEPARTMENTS) {
  for (const [domId, domTitle, team, list] of doms) {
    domains.push({ id: domId, title: domTitle, dept: deptId, team: `Team ${team}` })
    for (const token of list.trim().split(/\s+/)) {
      const [id, k] = token.split(':')
      comps.push({ id, kind: KIND[k], code: k, dept: deptId, domain: domId })
    }
  }
}
const compById = new Map(comps.map((c) => [c.id, c]))
const titleOf = (id) => TITLES[id] ?? id

const edges = []
const seen = new Set()
const LABEL = { database: 'reads/writes', cache: 'caches in', environment: 'deploys to', queue: null }
function addEdge(from, to) {
  if (!compById.has(from) || !compById.has(to)) throw new Error(`unknown component in ${from} > ${to}`)
  const key = `${from}>${to}`
  if (seen.has(key) || from === to) return
  seen.add(key)
  const t = compById.get(to)
  const f = compById.get(from)
  let label = LABEL[t.kind] ?? 'calls'
  if (t.kind === 'queue') label = f.kind === 'worker' || f.kind === 'job' ? 'consumes' : 'publishes to'
  if (t.id === 'message-broker') label = 'hosted on'
  edges.push({ from, to, label })
}
// automatic rules inside each domain
for (const d of domains) {
  const of = (code) => comps.filter((c) => c.domain === d.id && c.code === code).map((c) => c.id)
  const [S, W, D, Q, C, J] = ['s', 'w', 'd', 'q', 'c', 'j'].map(of)
  S.filter((s) => !NO_AUTO.has(s)).forEach((s, i) => {
    if (D[0]) addEdge(s, D[0])
    if (i === 0 && C[0]) addEdge(s, C[0])
    if (i === 0 && Q[0]) addEdge(s, Q[0])
  })
  for (const w of W.filter((x) => !NO_AUTO.has(x))) {
    if (Q[0]) addEdge(w, Q[0])
    if (D[0]) addEdge(w, D[0])
  }
  for (const j of J) if (D[0]) addEdge(j, D[0])
  for (const q of Q) addEdge(q, 'message-broker')
}
for (const line of EXPLICIT.trim().split('\n')) {
  const [from, tos] = line.split('>')
  for (const to of tos.split(',')) addEdge(from.trim(), to.trim())
}

// ---------------------------------------------------------------- gold
const gid = (s) => s.replace(/[^A-Za-z0-9]/g, '_')
const nodes = []
for (const [deptId, deptTitle] of DEPARTMENTS) {
  nodes.push({ id: `dept_${gid(deptId)}`, title: deptTitle, aliases: [`${deptTitle} department`] })
}
for (const d of domains) {
  const alias = [`${d.title} domain`]
  if (d.id === 'pay-eu') alias.push('Payments EU', 'EU payments', 'pay-eu')
  if (d.id === 'pay-us') alias.push('Payments US', 'US payments', 'pay-us')
  const domNode = { id: `dom_${gid(d.id)}`, title: d.title, parent: `dept_${gid(d.dept)}`, aliases: alias }
  if (/[^A-Za-z0-9 ]/.test(d.title)) domNode.features = ['tricky_labels']
  nodes.push(domNode)
  nodes.push({ id: `team_${gid(d.id)}`, title: d.team, parent: `dom_${gid(d.id)}`, type: 'team', aliases: [d.team.replace('Team ', ''), `#team-${d.team.slice(5).toLowerCase()}`] })
  for (const c of comps.filter((x) => x.domain === d.id)) {
    const n = { id: gid(c.id), title: titleOf(c.id), parent: `dom_${gid(d.id)}`, type: c.kind }
    const aliases = ALIASES[c.id] ?? (TITLES[c.id] ? [c.id] : [])
    if (aliases.length) n.aliases = aliases
    if (TITLES[c.id]) n.features = ['tricky_labels']
    nodes.push(n)
  }
}
const goldEdges = edges.map((e) => ({ from: gid(e.from), to: gid(e.to), label: e.label }))

// sanity: unique titles, lengths, group sizes
const titles = new Set()
for (const n of nodes) {
  if (titles.has(n.title)) throw new Error(`duplicate title ${n.title}`)
  titles.add(n.title)
  if ([...n.title].length > 32) throw new Error(`title too long ${n.title}`)
}
const childCount = {}
for (const n of nodes) if (n.parent) childCount[n.parent] = (childCount[n.parent] ?? 0) + 1
const crowded = Object.entries(childCount).filter(([, c]) => c > 12)
if (crowded.length) throw new Error(`crowded groups: ${JSON.stringify(crowded)}`)

// ---------------------------------------------------------------- corpus
const csvField = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))
const csv = (rows) => rows.map((r) => r.map(csvField).join(',')).join('\n') + '\n'
const deptTitle = Object.fromEntries(DEPARTMENTS.map(([id, t]) => [id, t]))
const domTitle = Object.fromEntries(domains.map((d) => [d.id, d.title]))
const domTeam = Object.fromEntries(domains.map((d) => [d.id, d.team]))
const depsOf = (id) => edges.filter((e) => e.from === id).map((e) => e.to)

const inventory = [['id', 'name', 'kind', 'department', 'domain', 'owner_team', 'depends_on', 'notes']]
for (const c of comps) {
  inventory.push([c.id, titleOf(c.id), c.kind, deptTitle[c.dept], domTitle[c.domain], domTeam[c.domain], depsOf(c.id).join(';'), NOTES[c.id] ?? ''])
}
const teamsRows = [['team', 'department', 'domain', 'chat_channel', 'on_call']]
for (const d of domains) {
  teamsRows.push([d.team, deptTitle[d.dept], d.title, `#team-${d.team.slice(5).toLowerCase()}`, ['ci', 'ops'].includes(d.id) ? 'yes' : d.dept === 'platform' || d.dept === 'payments' ? 'yes' : 'no'])
}

const readme = `# Platform inventory export

Export of the internal service catalogue of the fictional company Northwind Parcel Co.
(\`catalogue.northwind-parcel.example\`), taken for the yearly architecture review.

## Files

- \`inventory.csv\` — one row per component (${comps.length} rows): services, workers, databases,
  queues, caches, scheduled jobs, tools and environments. Columns:
  - \`id\`: the catalogue identifier (stable, used in \`depends_on\`);
  - \`name\`: the display name. **Use the display name**: a few names are historical and
    look odd (\`end\`, \`default\`, \`model\`, \`"quoted" gateway\` with its double quotes,
    \`orders: v2\`, \`A -> B bridge\`, \`📦 artefacts\`...). They are the official names;
  - \`kind\`, \`department\`, \`domain\`, \`owner_team\`;
  - \`depends_on\`: semicolon-separated ids of the components this one calls, reads, writes,
    consumes from, publishes to, or is hosted on;
  - \`notes\`: free text.
- \`teams.csv\` — one team per domain, with its chat channel.

## Organisation

The platform is split into ${DEPARTMENTS.length} departments, each split into domains. Every domain
is owned by exactly one team, and the team belongs to that domain. The Environments domain
(Platform Engineering) lists the deployment targets; the \`deployer\` deploys to every one of them.
All queues are hosted on the shared \`message-broker\` (Runtime domain).

## Known gaps

- Third-party SaaS used by some teams is not catalogued.
- Ownership of a few tools is being reviewed; the export reflects the current catalogue.
`

const corpus = path.join(HERE, 'corpus')
mkdirSync(corpus, { recursive: true })
writeFileSync(path.join(corpus, 'inventory.csv'), csv(inventory))
writeFileSync(path.join(corpus, 'teams.csv'), csv(teamsRows))
writeFileSync(path.join(corpus, 'README.md'), readme)

// ---------------------------------------------------------------- questions and updates
const dependents = (to) => edges.filter((e) => e.to === to).map((e) => gid(e.from))
const spec = {
  id: '19-stress-platform',
  title: 'Large internal platform inventory',
  domain: 'stress',
  language: 'en',
  features: ['hierarchy', 'scale', 'tricky_labels'],
  tasks: ['create', 'update', 'qa'],
  brief: [
    'Here is the export of our platform catalogue (inventory, teams, README). Draw the whole platform',
    'as one diagram: departments, domains, every component, team and environment, and all the',
    'dependencies between components. Keep the display names exactly as they are in the catalogue.',
    '',
  ].join('\n'),
  gold: {
    nodes,
    edges: goldEdges,
    forbidden: ['Kafka', 'Redis', 'Elasticsearch', 'PostgreSQL', 'Jenkins', 'Terraform', 'Datadog', 'Salesforce'],
  },
  questions: [
    { id: 'q1', type: 'list', question: 'Which components depend directly on "orders: v2"?', answer: dependents('orders-v2') },
    { id: 'q2', type: 'list', question: 'Which components does the "x/y router" route to (its direct dependencies)?', answer: depsOf('xy-router').map(gid) },
    { id: 'q3', type: 'text', question: 'Which team owns the C++ build farm?', keywords: ['Vega'] },
    { id: 'q4', type: 'list', question: 'Which components (not the team) belong to the Payments (EU) domain?', answer: comps.filter((c) => c.domain === 'pay-eu').map((c) => gid(c.id)) },
    { id: 'q5', type: 'list', question: 'Which environments does the deployer deploy to?', answer: depsOf('deployer').filter((id) => compById.get(id).kind === 'environment').map(gid) },
  ],
  updates: [
    {
      id: 'u1',
      instruction: 'The 50% sampler is decommissioned: remove it. The experiment-api now talks to nothing in its place.',
      remove_nodes: ['sampler_50'],
    },
    {
      id: 'u2',
      instruction: 'Team Ember adds a new service "refund-api" to the Payments (EU) domain; it reads and writes the ledger-db and publishes to pay-eu-events.',
      add_nodes: [{ id: 'refund_api', title: 'refund-api', parent: 'dom_pay_eu', type: 'service' }],
      add_edges: [
        { from: 'refund_api', to: 'ledger_db', label: 'reads/writes' },
        { from: 'refund_api', to: 'pay_eu_events', label: 'publishes to' },
      ],
    },
    {
      id: 'u3',
      instruction: 'The "x/y router" moves from the Edge domain to the Integration domain.',
      move: [{ id: 'xy_router', parent: 'dom_integration' }],
    },
  ],
}
const header = '# GENERATED by generate.mjs — edit the generator, not this file.\n'
writeFileSync(path.join(HERE, 'case.yaml'), header + YAML.stringify(spec, { lineWidth: 0 }))
console.log(`${nodes.length} nodes (${comps.length} components, ${domains.length} domains), ${goldEdges.length} edges`)
