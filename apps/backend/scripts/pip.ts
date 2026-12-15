import { BedrockPip, DEFAULT_MODEL_ID } from '@pip/pip';

/**
 * Ask Pip about a task, once, with the real model. `pnpm pip "renew passport"`.
 * Uses your AWS credentials. PIP_AWS_REGION picks the region and PIP_MODEL_ID the model.
 */
const text = process.argv.slice(2).join(' ').trim();
if (!text) {
  console.error('Usage: pnpm pip "renew passport"');
  process.exit(1);
}

/** The current time as an ISO string with the local offset, e.g. 2026-12-15T18:40:00-05:00. */
function localIso(date: Date): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
  );
}

const modelId = process.env.PIP_MODEL_ID?.trim() || DEFAULT_MODEL_ID;
const pip = new BedrockPip({ region: process.env.PIP_AWS_REGION?.trim() || undefined, modelId });
const context = {
  now: localIso(new Date()),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
};

console.log(`Asking ${modelId}...\n`);
const started = Date.now();
const reply = await pip.generateFirstStep({ rawText: text }, context);
console.log(JSON.stringify(reply, null, 2));
console.log(`\n${((Date.now() - started) / 1000).toFixed(1)}s`);
