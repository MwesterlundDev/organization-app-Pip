import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { PipStack, type PipStackProps } from './pip-stack.js';

// Skip bundling the Lambda code, which is slow and tested by `cdk synth` in CI.
const build = (props: PipStackProps = {}) => {
  const app = new App({ context: { 'aws:cdk:bundling-stacks': [] } });
  return Template.fromStack(new PipStack(app, 'TestStack', props));
};

const configured = {
  ownerEmail: 'me@example.com',
  googleClientIds: ['abc.apps.googleusercontent.com'],
};

describe('event log table', () => {
  const template = build(configured);

  it('has a pk/sk key and pay-per-request billing', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      BillingMode: 'PAY_PER_REQUEST',
    });
  });

  it('streams new images, for the Pip brain and nudge consumers in later phases', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      StreamSpecification: { StreamViewType: 'NEW_IMAGE' },
    });
  });

  it('has point-in-time recovery on', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
    });
  });

  it('is kept if the stack is destroyed', () => {
    template.hasResource('AWS::DynamoDB::Table', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });
  });
});

describe('API', () => {
  const template = build(configured);

  it('checks tokens against Google for our client', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
      AuthorizerType: 'JWT',
      JwtConfiguration: {
        Issuer: 'https://accounts.google.com',
        Audience: ['abc.apps.googleusercontent.com'],
      },
    });
  });

  it('puts the authorizer on every route', () => {
    const routes = template.findResources('AWS::ApiGatewayV2::Route');
    expect(Object.keys(routes)).toHaveLength(3);
    const keys = Object.values(routes)
      .map((r) => r.Properties.RouteKey)
      .sort();
    expect(keys).toEqual(['GET /events', 'POST /events', 'POST /pip/converse']);
    for (const route of Object.values(routes)) {
      expect(route.Properties.AuthorizationType).toBe('JWT');
    }
  });

  it('is throttled', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      DefaultRouteSettings: { ThrottlingRateLimit: 20, ThrottlingBurstLimit: 40 },
    });
  });
});

describe('Lambdas', () => {
  const template = build(configured);

  it('run on Node 24 with the table name and owner set', () => {
    const functions = Object.values(template.findResources('AWS::Lambda::Function'));
    expect(functions).toHaveLength(4);
    for (const fn of functions) {
      expect(fn.Properties.Runtime).toBe('nodejs24.x');
      expect(fn.Properties.Environment.Variables.OWNER_EMAIL).toBe('me@example.com');
      expect(fn.Properties.Environment.Variables.TABLE_NAME).toBeDefined();
    }
  });

  it('only the push function and Pip\u2019s worker can write to the table', () => {
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    expect((policies.match(/dynamodb:PutItem/g) ?? []).length).toBeGreaterThan(0);
    const statements = Object.values(template.findResources('AWS::IAM::Policy')).map((p) =>
      JSON.stringify(p.Properties.PolicyDocument),
    );
    expect(statements.filter((s) => s.includes('dynamodb:PutItem'))).toHaveLength(2);
  });
});

describe('with a client ID listed twice', () => {
  const template = build({
    ownerEmail: 'me@example.com',
    googleClientIds: [
      'desktop.apps.googleusercontent.com',
      'ios.apps.googleusercontent.com',
      'desktop.apps.googleusercontent.com',
    ],
  });

  it('accepts each client once, so the deploy is not refused', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
      JwtConfiguration: {
        Audience: ['desktop.apps.googleusercontent.com', 'ios.apps.googleusercontent.com'],
      },
    });
  });
});

describe('with no personal settings', () => {
  const template = build();

  it('refuses everyone: no owner, and an audience that no token can match', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: { OWNER_EMAIL: '' } },
    });
    template.hasResourceProperties('AWS::ApiGatewayV2::Authorizer', {
      JwtConfiguration: { Audience: ['unset.invalid'] },
    });
  });

  it('does not put any real address in the template', () => {
    expect(JSON.stringify(template.toJSON())).not.toMatch(/@gmail|googleusercontent/);
  });
});

describe('Pip’s brain', () => {
  const template = build(configured);

  it('reacts only to newly captured tasks, from the stream', () => {
    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      StartingPosition: 'LATEST',
      MaximumRetryAttempts: 3,
      FilterCriteria: {
        Filters: [
          {
            Pattern: JSON.stringify({
              eventName: ['INSERT'],
              dynamodb: {
                NewImage: {
                  recordType: { S: ['log'] },
                  event: { M: { type: { S: ['TaskCaptured'] } } },
                },
              },
            }),
          },
        ],
      },
    });
  });

  it('parks failed records in a dead-letter queue instead of retrying forever', () => {
    const [mapping] = Object.values(template.findResources('AWS::Lambda::EventSourceMapping'));
    const target = mapping!.Properties.DestinationConfig.OnFailure.Destination['Fn::GetAtt'][0];
    expect(template.toJSON().Resources[target].Type).toBe('AWS::SQS::Queue');
  });

  it('can call Haiku models on Bedrock and nothing broader', () => {
    const statements = Object.values(template.findResources('AWS::IAM::Policy'))
      .flatMap((p) => p.Properties.PolicyDocument.Statement)
      .filter((s: { Action: unknown }) => JSON.stringify(s.Action).includes('bedrock'));
    expect(statements.length).toBeGreaterThan(0);
    for (const s of statements) {
      expect(s.Action).toBe('bedrock:InvokeModel');
      expect(JSON.stringify(s.Resource)).not.toContain('"*"');
    }
  });

  it('has a signed-in route for conversations', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'POST /pip/converse',
      AuthorizationType: 'JWT',
    });
  });

  it('passes the chosen model to both functions', () => {
    const withModel = build({ ...configured, pipModelId: 'us.anthropic.claude-haiku-5-5' });
    const functions = Object.values(withModel.findResources('AWS::Lambda::Function'));
    const using = functions.filter(
      (f) => f.Properties.Environment?.Variables?.PIP_MODEL_ID === 'us.anthropic.claude-haiku-5-5',
    );
    expect(using).toHaveLength(2);
  });
});
