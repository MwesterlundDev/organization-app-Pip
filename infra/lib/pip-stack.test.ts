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

  it('puts the authorizer on both routes', () => {
    const routes = template.findResources('AWS::ApiGatewayV2::Route');
    expect(Object.keys(routes)).toHaveLength(2);
    const keys = Object.values(routes)
      .map((r) => r.Properties.RouteKey)
      .sort();
    expect(keys).toEqual(['GET /events', 'POST /events']);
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
    expect(functions).toHaveLength(2);
    for (const fn of functions) {
      expect(fn.Properties.Runtime).toBe('nodejs24.x');
      expect(fn.Properties.Environment.Variables.OWNER_EMAIL).toBe('me@example.com');
      expect(fn.Properties.Environment.Variables.TABLE_NAME).toBeDefined();
    }
  });

  it('only the push function can write to the table', () => {
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    expect((policies.match(/dynamodb:PutItem/g) ?? []).length).toBeGreaterThan(0);
    const statements = Object.values(template.findResources('AWS::IAM::Policy')).map((p) =>
      JSON.stringify(p.Properties.PolicyDocument),
    );
    expect(statements.filter((s) => s.includes('dynamodb:PutItem'))).toHaveLength(1);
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
