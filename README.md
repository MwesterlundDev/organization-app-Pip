# Pip

A gentle, local-first task organizer with a small companion called Pip. It takes a task, breaks it down to a tiny first step, and shows you one thing at a time instead of the whole pile.

It runs on an iPhone (capture and organize) and a MacBook (do the work), and the two stay in sync without needing to be online at the same time.

> **Status: work in progress.** The core logic and sync backend are built, and the phone app captures and syncs. Pip's brain and the Mac app come later. See [Roadmap](#roadmap).

## How it works

Pip is built on **event sourcing** and **eventual consistency**. Nothing edits a task in place. Every action ("captured", "snoozed", "done") is written as an immutable event on the device first, then synced later. A task's current state is always derived by replaying its events.

That one decision does a lot of work:

- **Offline by default.** Every device writes locally and syncs when it can.
- **Safe retries.** Each event has a unique ID, so sending one twice does nothing.
- **Convergence.** Two devices that saw the same events end up with the same tasks, whatever order those events arrived in. That claim is covered by property-based tests, not just examples.

### Two clocks, two jobs

| Clock                            | Set by                          | Decides                            |
| -------------------------------- | ------------------------------- | ---------------------------------- |
| `hlc`, a hybrid logical clock    | The device that wrote the event | **Who wins a conflict**            |
| `ingestId`, server arrival order | The server                      | **What a device has already seen** |

Pulling by `hlc` would miss events: a phone that was offline for an hour could upload events stamped _before_ the Mac's last cursor, and the Mac would never fetch them. Arrival order can't go backwards, so nothing is missed.

### Conflict rules

- Each field is **last-writer-wins**, ordered by `(hlc, eventId)`. An exact tie falls back to the event ID, so the result is deterministic.
- **Done beats Dropped**, and a closed task stays closed. Later edits to other fields still apply.
- A snooze and a move to another day compete for the same slot. The later one wins.
- Attachments are a set, so adding in any order gives the same result.
- Events that arrive before their task's capture are kept but hidden until it shows up.

### Planned architecture

```mermaid
flowchart LR
  Phone["iPhone (Expo)<br/>SQLite"] <--> API
  Mac["MacBook (Electron)<br/>SQLite"] <--> API
  API["Sync API<br/>API Gateway + Lambda"] --> Log[("Event log<br/>DynamoDB")]
  Log -- streams --> Brain["Pip's brain<br/>Lambda + Bedrock"]
  Log -- streams --> Nudges["Nudges<br/>EventBridge Scheduler"]
  Brain -- writes events --> Log
```

## Tech stack

| Area           | Choice                                                          |
| -------------- | --------------------------------------------------------------- |
| Language       | TypeScript throughout                                           |
| Monorepo       | pnpm workspaces                                                 |
| Phone app      | React Native with Expo                                          |
| Desktop app    | Electron (menu bar app)                                         |
| Local storage  | SQLite with Drizzle ORM, on both devices                        |
| Validation     | Zod                                                             |
| Backend        | AWS: API Gateway, Lambda, DynamoDB                              |
| Auth           | Google sign-in (OIDC), checked by an API Gateway JWT authorizer |
| AI             | Amazon Bedrock                                                  |
| Infrastructure | AWS CDK                                                         |
| Tests          | Vitest and fast-check                                           |

## Repository layout

```
apps/
  mobile/      Expo app for iPhone: offline capture, voice, Google sign-in, sync (running on a device)
  desktop/     Electron app for Mac (not started)
  backend/     Sync API: event log store, push and pull handlers, Google auth (built)
packages/
  core/        Events, clock, reducer and SQLite schema (built)
  sync/        The sync engine: local store, outbox, sync loop (built)
infra/         AWS CDK app: event table, HTTP API, Lambdas (deployed)
```

### `packages/sync`

The engine that both apps share: a device's local copy of its events and tasks, the outbox, and the loop that pushes and pulls. It's written against Drizzle's synchronous SQLite type and tested on real SQLite in Node, so it needs no phone to test.

| Module           | What it does                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------ |
| `local-store.ts` | One device's events, tasks, outbox, cursor and clock. Every method is a single transaction |
| `sync.ts`        | `syncOnce`: push the outbox in batches, then pull until caught up                          |
| `controller.ts`  | Decides when to sync: debounced, one at a time, backing off on failure                     |
| `db.ts`          | `migrate(db)` for any driver                                                               |

### `packages/core`

Everything the apps and the backend must agree on lives here, so there is one definition of an event and one set of rules for turning events into tasks.

| Module       | What it does                                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------------------------------- |
| `events.ts`  | The event envelope and all event types, validated with Zod                                                            |
| `tasks.ts`   | The task read model                                                                                                   |
| `hlc.ts`     | Hybrid logical clock: create, compare and update on receive, with a guard against a clock far in the future           |
| `ids.ts`     | UUID v7 event IDs, which sort by creation time                                                                        |
| `reducer.ts` | Turns events into a task, and decides whether a new event needs a full rebuild                                        |
| `db/`        | Drizzle SQLite schema, row mappers and embedded migrations. It defines tables only, so each app brings its own driver |

## Getting started

Requires Node 24 (`nvm use` reads `.nvmrc`) and pnpm 12.

```sh
pnpm install
pnpm build        # type-check and build every package
pnpm test         # run all tests
pnpm typecheck    # also type-check the test files
pnpm lint
pnpm format       # or: pnpm format:check
pnpm cdk synth    # generate the CloudFormation template, no AWS calls
```

CI runs lint, format check, build, tests and `cdk synth` on every push.

### Changing the database schema

The SQL migrations are generated from the Drizzle schema:

```sh
pnpm --filter @pip/core db:generate
```

### Deploying the infrastructure

Needs AWS credentials for the account you want to deploy to, and a region set in your environment or AWS profile.

```sh
pnpm cdk bootstrap   # once per account and region
pnpm cdk deploy
```

Personal settings live in an untracked `.env` at the repo root, so nothing about you is committed. Copy `.env.example` to `.env` and fill it in. `cdk` and the scripts below load it, and a variable already set in your shell wins. If the owner or client IDs are unset, the API refuses every request.

| Variable                   | What it is                                                                     |
| -------------------------- | ------------------------------------------------------------------------------ |
| `PIP_OWNER_EMAIL`          | The one Google account allowed to use the API                                  |
| `PIP_GOOGLE_CLIENT_ID`     | OAuth client ID(s) the API accepts tokens for (comma-separated, desktop first) |
| `PIP_GOOGLE_CLIENT_SECRET` | Used only by the local scripts                                                 |
| `PIP_API_URL`              | The `ApiUrl` from the deploy output, used by the scripts                       |
| `PIP_AWS_REGION`           | Region to deploy to. Defaults to your AWS CLI region                           |

At this volume the stack costs well under a dollar a month: DynamoDB is pay-per-request, and the API is throttled.

### Running the phone app

Needs Xcode and an iOS OAuth client. Copy `apps/mobile/.env.example` to `apps/mobile/.env`, fill it in, add the same client ID to `PIP_GOOGLE_CLIENT_ID` and redeploy. Then:

```sh
pnpm --filter @pip/mobile ios --device
```

### Trying the sync API

```sh
pnpm sign-in                     # opens a browser; caches tokens outside the repo
pnpm converge                    # two simulated devices (the real sync engine) with conflicting edits, through the real API
pnpm events                      # what the server holds for you (--log for every event, --all to include test tasks)
```

## Testing

The most important tests are in `packages/core/src/reducer.property.test.ts`. They generate random histories of events and check that the same events always produce the same task, however they are shuffled, duplicated or split between two devices. A separate check applies events one at a time in a random order with no sorting, which is what proves the reducer's rules don't depend on arrival order.

The database tests run the generated migration on an in-memory SQLite database and round-trip events and tasks through it.

## Roadmap

- [x] Foundations: monorepo, CI, empty CDK stack deployed
- [x] Core package: events, clock, reducer, SQLite schema, property tests
- [x] Sync backend: DynamoDB event log, push and pull API, Google sign-in
- [ ] Phone app, local-first: capture and sync (working on a device, final checks left)
- [ ] Pip's brain: first steps and "not now" conversations via Bedrock
- [ ] The face and week list: the first usable version
- [ ] Nudges and push notifications
- [ ] Mac app
