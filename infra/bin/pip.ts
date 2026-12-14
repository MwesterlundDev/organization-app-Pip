import { App } from 'aws-cdk-lib';
import { PipStack } from '../lib/pip-stack.js';

const app = new App();

new PipStack(app, 'PipStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
});
