import { formatReport, runConvergence, type Transport } from '../src/convergence.js';
import { getIdToken } from './google.js';

const apiUrl = process.env.PIP_API_URL?.replace(/\/+$/, '');
if (!apiUrl) {
  console.error('Set PIP_API_URL to the ApiUrl output from `pnpm cdk deploy`.');
  process.exit(2);
}

async function call(method: 'GET' | 'POST', path: string, body?: unknown) {
  const response = await fetch(`${apiUrl}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${await getIdToken()}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status} ${text}`);
  return JSON.parse(text);
}

const http = (): Transport => ({
  push: async (events) => (await call('POST', '/events', { events })).results,
  pull: (after, limit) => call('GET', `/events?limit=${limit}${after ? `&after=${after}` : ''}`),
});

console.log(`Running the convergence test against ${apiUrl}\n`);
const report = await runConvergence(http);
console.log(formatReport(report));
console.log(`\nTest events use the task id ${report.taskId}. They stay in your event log.`);
process.exit(report.passed ? 0 : 1);
