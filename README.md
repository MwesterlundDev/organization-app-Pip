# Pip

An ADHD-friendly task organizer.

## Setup

Requires Node 24 (`nvm use`) and pnpm 12.

```sh
pnpm install
pnpm lint
pnpm build
pnpm test
pnpm cdk synth   # CDK stack, no AWS calls
```

Deploying (needs AWS credentials): `pnpm cdk bootstrap` once, then `pnpm cdk deploy`.
