import { BedrockPip, DEFAULT_MODEL_ID, passed, runEval } from '@pip/pip';

/**
 * Run the eight example situations against the real model and check each reply against the
 * voice checklist. `pnpm pip-eval`. It prints every reply, because whether Pip sounds like
 * Pip takes a person reading them. Costs a few cents at most.
 */
const modelId = process.env.PIP_MODEL_ID?.trim() || DEFAULT_MODEL_ID;
const pip = new BedrockPip({ region: process.env.PIP_AWS_REGION?.trim() || undefined, modelId });

console.log(`Model: ${modelId}\n`);
const results = await runEval(pip);

for (const r of results) {
  console.log(`${passed(r) ? 'PASS' : 'FAIL'}  ${r.scenario.name}`);
  if (r.reply) {
    console.log(`      Pip: ${r.reply.reply}`);
    if (r.reply.title) console.log(`      title: ${r.reply.title}`);
    if (r.reply.outcome) console.log(`      outcome: ${JSON.stringify(r.reply.outcome)}`);
    if (r.reply.summary) console.log(`      summary: ${r.reply.summary}`);
  }
  if (r.error) console.log(`      error: ${r.error}`);
  for (const p of [...r.voice.problems, ...r.expectationProblems])
    console.log(`      problem: ${p}`);
  for (const w of r.voice.warnings) console.log(`      note: ${w}`);
  console.log();
}

const failed = results.filter((r) => !passed(r)).length;
console.log(failed === 0 ? 'All scenarios passed.' : `${failed} of ${results.length} need a look.`);
process.exit(failed === 0 ? 0 : 1);
