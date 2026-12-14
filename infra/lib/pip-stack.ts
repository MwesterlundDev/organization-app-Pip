import { fileURLToPath } from 'node:url';
import {
  Annotations,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
} from 'aws-cdk-lib';
import { HttpApi, HttpMethod, HttpStage } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { AttributeType, BillingMode, StreamViewType, Table } from 'aws-cdk-lib/aws-dynamodb';
import { Architecture, Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';

export type PipStackProps = StackProps & {
  /** The one Google account allowed to use the API. Unset means everyone is refused. */
  ownerEmail?: string;
  /** OAuth client IDs the API accepts Google tokens for. Unset means no token is accepted. */
  googleClientIds?: string[];
};

const UNSET_CLIENT_ID = 'unset.invalid';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const backendHandler = (name: string) =>
  fileURLToPath(new URL(`../../apps/backend/src/handlers/${name}.ts`, import.meta.url));
const coreSource = fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url));

export class PipStack extends Stack {
  readonly table: Table;
  readonly api: HttpApi;

  constructor(scope: Construct, id: string, props: PipStackProps = {}) {
    super(scope, id, props);
    const { ownerEmail = '' } = props;
    // API Gateway refuses a repeated audience, so drop repeats instead of failing the deploy.
    const googleClientIds = [...new Set(props.googleClientIds ?? [])];
    if (googleClientIds.length < (props.googleClientIds ?? []).length) {
      Annotations.of(this).addWarning(
        'PIP_GOOGLE_CLIENT_ID lists the same client ID more than once. Repeats were ignored. Check that the iOS client ID was added, not the desktop one again.',
      );
    }

    if (ownerEmail === '' || googleClientIds.length === 0) {
      Annotations.of(this).addWarning(
        'PIP_OWNER_EMAIL or PIP_GOOGLE_CLIENT_ID is not set. The API will refuse every request until you deploy with both.',
      );
    }

    // The event log. One table holds every user's counter, duplicate markers and events,
    // told apart by an explicit `recordType` attribute. See apps/backend/src/keys.ts.
    this.table = new Table(this, 'EventLog', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      sortKey: { name: 'sk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      stream: StreamViewType.NEW_IMAGE,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      // This is the only copy of the history in the cloud. `cdk destroy` leaves it behind.
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const makeFunction = (name: 'push' | 'pull') =>
      new NodejsFunction(this, `${name}Function`, {
        entry: backendHandler(name),
        handler: 'handler',
        runtime: Runtime.NODEJS_24_X,
        architecture: Architecture.ARM_64,
        memorySize: 256,
        timeout: Duration.seconds(10),
        environment: { TABLE_NAME: this.table.tableName, OWNER_EMAIL: ownerEmail },
        logGroup: new LogGroup(this, `${name}Logs`, {
          retention: RetentionDays.ONE_MONTH,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
        projectRoot: repoRoot,
        depsLockFilePath: fileURLToPath(new URL('../../pnpm-lock.yaml', import.meta.url)),
        bundling: {
          minify: true,
          sourceMap: true,
          target: 'node24',
          // Bundle core from source, so deploying never depends on a stale build.
          esbuildArgs: { [`--alias:@pip/core`]: coreSource },
        },
      });

    const push = makeFunction('push');
    const pull = makeFunction('pull');
    this.table.grantReadWriteData(push);
    this.table.grantReadData(pull);

    // API Gateway checks the token came from Google for our client. The Lambda then checks
    // it is the owner (apps/backend/src/auth.ts), because Google would sign in anyone.
    const authorizer = new HttpJwtAuthorizer('GoogleAuthorizer', 'https://accounts.google.com', {
      jwtAudience: googleClientIds.length > 0 ? googleClientIds : [UNSET_CLIENT_ID],
    });

    this.api = new HttpApi(this, 'SyncApi', {
      apiName: 'pip-sync',
      createDefaultStage: false,
    });
    this.api.addRoutes({
      path: '/events',
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration('PushIntegration', push),
      authorizer,
    });
    this.api.addRoutes({
      path: '/events',
      methods: [HttpMethod.GET],
      integration: new HttpLambdaIntegration('PullIntegration', pull),
      authorizer,
    });

    // A cap, so a bug in a client can't run up a bill.
    const stage = new HttpStage(this, 'DefaultStage', {
      httpApi: this.api,
      autoDeploy: true,
      throttle: { rateLimit: 20, burstLimit: 40 },
    });

    new CfnOutput(this, 'ApiUrl', { value: stage.url });
    new CfnOutput(this, 'TableName', { value: this.table.tableName });
  }
}
