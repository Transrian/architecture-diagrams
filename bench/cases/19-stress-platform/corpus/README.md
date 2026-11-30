# Platform inventory export

Export of the internal service catalogue of the fictional company Northwind Parcel Co.
(`catalogue.northwind-parcel.example`), taken for the yearly architecture review.

## Files

- `inventory.csv` — one row per component (210 rows): services, workers, databases,
  queues, caches, scheduled jobs, tools and environments. Columns:
  - `id`: the catalogue identifier (stable, used in `depends_on`);
  - `name`: the display name. **Use the display name**: a few names are historical and
    look odd (`end`, `default`, `model`, `"quoted" gateway` with its double quotes,
    `orders: v2`, `A -> B bridge`, `📦 artefacts`...). They are the official names;
  - `kind`, `department`, `domain`, `owner_team`;
  - `depends_on`: semicolon-separated ids of the components this one calls, reads, writes,
    consumes from, publishes to, or is hosted on;
  - `notes`: free text.
- `teams.csv` — one team per domain, with its chat channel.

## Organisation

The platform is split into 7 departments, each split into domains. Every domain
is owned by exactly one team, and the team belongs to that domain. The Environments domain
(Platform Engineering) lists the deployment targets; the `deployer` deploys to every one of them.
All queues are hosted on the shared `message-broker` (Runtime domain).

## Known gaps

- Third-party SaaS used by some teams is not catalogued.
- Ownership of a few tools is being reviewed; the export reflects the current catalogue.
