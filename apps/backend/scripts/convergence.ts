import { formatReport, runConvergence } from '../src/convergence.js';
import { apiUrl, httpTransport } from './http.js';

console.log(`Running the convergence test against ${apiUrl()}\n`);
const report = await runConvergence(httpTransport);
console.log(formatReport(report));
console.log(`\nTest events use the task id ${report.taskId}. They stay in your event log.`);
process.exit(report.passed ? 0 : 1);
