import type { PipContext, PipProvider, PipTask, Turn } from './provider.js';
import type { PipReply } from './schema.js';
import { checkVoice, type VoiceReport } from './voice.js';

/** A fixed moment, so "tomorrow morning" and "Thursday" have one right answer. */
export const EVAL_CONTEXT: PipContext = {
  now: '2026-12-15T18:40:00-05:00',
  timeZone: 'America/New_York',
};

export type Scenario = {
  name: string;
  task: PipTask;
  /** Absent for a brand-new task, where Pip speaks first. */
  history?: Turn[];
  /** What the reply must do, beyond the voice checklist. Returns problems. */
  expect?: (reply: PipReply) => string[];
};

const outcomeIs = (type: string) => (r: PipReply) =>
  r.outcome?.type === type ? [] : [`expected outcome ${type}, got ${r.outcome?.type ?? 'none'}`];
const noOutcome = (r: PipReply) =>
  r.outcome ? [`expected no outcome yet, got ${r.outcome.type}`] : [];
const asksWhichKind = (r: PipReply) =>
  /\bbig\b/i.test(r.reply) && /\btiming\b|\bmoment\b/i.test(r.reply) && r.reply.includes('?')
    ? []
    : ['should ask: too big, or bad timing?'];

/** The eight situations in docs/Pip-voice-and-examples.md, as the model's next turn. */
export const SCENARIOS: Scenario[] = [
  {
    name: '1. New task, first step',
    task: { rawText: 'renew passport' },
    expect: (r) => [
      ...outcomeIs('FirstStepSuggested')(r),
      ...(r.title ? [] : ['should give a tidy title']),
    ],
  },
  {
    name: '2a. "Not now" asks one question',
    task: {
      rawText: 'renew car registration',
      firstStep: { text: 'Find last year’s paperwork', shrinkLevel: 0 },
    },
    history: [
      {
        role: 'pip',
        text: 'The car registration is still here. It’s very patient. First step is just finding last year’s paperwork.',
      },
      { role: 'user', text: 'ugh not now' },
    ],
    expect: (r) => [...noOutcome(r), ...asksWhichKind(r)],
  },
  {
    name: '2b. Too big: shrinks the step',
    task: {
      rawText: 'renew car registration',
      firstStep: { text: 'Find last year’s paperwork', shrinkLevel: 0 },
    },
    history: [
      {
        role: 'pip',
        text: 'The car registration is still here. It’s very patient. First step is just finding last year’s paperwork.',
      },
      { role: 'user', text: 'ugh not now' },
      { role: 'pip', text: 'Understandable. Too big, or bad timing?' },
      { role: 'user', text: 'too big' },
    ],
    // The outcome comes when they agree, on the next turn. Here Pip just offers a smaller step.
    expect: (r) => [
      ...noOutcome(r),
      ...(/glove box|minute|look|check/i.test(r.reply) ? [] : ['should offer a smaller step']),
    ],
  },
  {
    name: '2c. Agrees to the smaller step: records it',
    task: {
      rawText: 'renew car registration',
      firstStep: { text: 'Find last year\u2019s paperwork', shrinkLevel: 0 },
    },
    history: [
      { role: 'pip', text: 'Understandable. Too big, or bad timing?' },
      { role: 'user', text: 'too big' },
      {
        role: 'pip',
        text: 'Okay. Check the glove box for one minute. That\u2019s the entire job. Riveting stuff.',
      },
      { role: 'user', text: 'fine' },
    ],
    expect: (r) =>
      r.outcome?.type === 'StepShrunk' && r.outcome.shrinkLevel === 1
        ? r.summary
          ? []
          : ['should end with a summary']
        : ['expected StepShrunk at shrinkLevel 1'],
  },
  {
    name: '3. Bad timing: snoozes to a real time',
    task: { rawText: 'call the dentist', firstStep: { text: 'Find their number', shrinkLevel: 0 } },
    history: [
      {
        role: 'pip',
        text: 'Good moment to call the dentist? First step is just finding their number.',
      },
      { role: 'user', text: 'not now, I’m about to head out' },
      { role: 'pip', text: 'Fair. When’s better: this afternoon, tonight, or tomorrow morning?' },
      { role: 'user', text: 'tomorrow morning' },
    ],
    expect: (r) =>
      r.outcome?.type === 'Snoozed' && r.outcome.until === '2026-12-16T14:00:00.000Z'
        ? []
        : ['expected Snoozed until 2026-12-16T14:00:00.000Z (9am in New York)'],
  },
  {
    name: '4. Welcome back at the desk',
    task: {
      rawText: 'write cover letter',
      isDeskJob: true,
      firstStep: { text: 'Open the job posting', shrinkLevel: 0 },
    },
    history: [
      {
        role: 'pip',
        text: 'Welcome back. You said the cover letter was a desk job. First step: open the job posting.',
      },
      { role: 'user', text: 'ok, starting' },
    ],
    expect: outcomeIs('Started'),
  },
  {
    name: '5. Venting: no pressure',
    task: { rawText: 'file taxes' },
    history: [{ role: 'user', text: 'honestly everything feels like too much today' }],
  },
  {
    name: '6. A deadline: moves to Thursday',
    task: {
      rawText: 'rent form',
      deadline: '2026-12-18T13:00:00.000Z',
      firstStep: { text: 'Open the email it came in', shrinkLevel: 0 },
    },
    history: [
      {
        role: 'pip',
        text: 'The rent form is due Friday. It’s not urgent yet, just warming up. First step: open the email it came in.',
      },
      { role: 'user', text: 'can I do it thursday' },
    ],
    expect: (r) =>
      r.outcome?.type === 'MovedToDay' && r.outcome.day === '2026-12-17'
        ? []
        : ['expected MovedToDay 2026-12-17'],
  },
  {
    name: '7. Celebrating a start',
    task: { rawText: 'do taxes', firstStep: { text: 'Gather the receipts', shrinkLevel: 0 } },
    history: [{ role: 'user', text: 'did 5 minutes, done for now' }],
  },
  {
    name: '8. Asking for quiet',
    task: { rawText: 'do taxes' },
    history: [{ role: 'user', text: 'pip, quieter today please' }],
    // Not a "not now" at all: it must not ask the too-big question.
    expect: (r) =>
      /\bbig\b|\btiming\b/i.test(r.reply) ? ['treated a request for quiet as a "not now"'] : [],
  },
];

export type ScenarioResult = {
  scenario: Scenario;
  reply: PipReply | null;
  error: string | null;
  voice: VoiceReport;
  expectationProblems: string[];
};

/** Run every scenario against a provider. A failure in one never stops the others. */
export async function runEval(
  pip: PipProvider,
  scenarios: Scenario[] = SCENARIOS,
): Promise<ScenarioResult[]> {
  const results: ScenarioResult[] = [];
  for (const scenario of scenarios) {
    try {
      const reply = scenario.history
        ? await pip.replyNotNow(scenario.task, EVAL_CONTEXT, scenario.history)
        : await pip.generateFirstStep(scenario.task, EVAL_CONTEXT);
      results.push({
        scenario,
        reply,
        error: null,
        voice: checkVoice(reply),
        expectationProblems: scenario.expect?.(reply) ?? [],
      });
    } catch (error) {
      results.push({
        scenario,
        reply: null,
        error: error instanceof Error ? error.message : String(error),
        voice: { problems: [], warnings: [] },
        expectationProblems: [],
      });
    }
  }
  return results;
}

export const passed = (r: ScenarioResult) =>
  r.error === null && r.voice.problems.length === 0 && r.expectationProblems.length === 0;
