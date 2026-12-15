import { App } from 'aws-cdk-lib';
import { PipStack } from '../lib/pip-stack.js';

const app = new App();

// Personal settings come from the environment so they are never committed.
// Unset is safe: the API then refuses every request.
const list = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

new PipStack(app, 'PipStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.PIP_AWS_REGION || process.env.CDK_DEFAULT_REGION,
  },
  ownerEmail: process.env.PIP_OWNER_EMAIL?.trim(),
  googleClientIds: list(process.env.PIP_GOOGLE_CLIENT_ID),
  pipModelId: process.env.PIP_MODEL_ID?.trim() || undefined,
});
