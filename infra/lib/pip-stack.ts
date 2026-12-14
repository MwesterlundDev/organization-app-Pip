import { Stack, type StackProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';

export class PipStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);
    // Empty for phase 0. The DynamoDB event log arrives in phase 2.
  }
}
