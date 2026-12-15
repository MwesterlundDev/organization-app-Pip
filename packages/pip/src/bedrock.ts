import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ConverseCommandInput,
  type ConverseCommandOutput,
  type Message,
} from '@aws-sdk/client-bedrock-runtime';
import {
  PipError,
  type PipContext,
  type PipProvider,
  type PipTask,
  type Turn,
} from './provider.js';
import { REPLY_TOOL_NAME, SYSTEM_PROMPT } from './prompt.js';
import { PipReplySchema, pipReplyJsonSchema, type PipReply } from './schema.js';

/**
 * Haiku 4.5 until Haiku 5.5 is available on the account. Switching is this one line (or the
 * PIP_MODEL_ID variable); then re-run the eval to check the voice still holds.
 */
export const DEFAULT_MODEL_ID = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';

/** The only part of the AWS client we use, so tests can swap in a fake. */
export type BedrockLike = { send(command: ConverseCommand): Promise<ConverseCommandOutput> };

export type BedrockPipOptions = {
  client?: BedrockLike;
  region?: string;
  modelId?: string;
};

export class BedrockPip implements PipProvider {
  private readonly client: BedrockLike;
  private readonly modelId: string;

  constructor(options: BedrockPipOptions = {}) {
    this.client = options.client ?? new BedrockRuntimeClient({ region: options.region });
    this.modelId = options.modelId ?? DEFAULT_MODEL_ID;
  }

  generateFirstStep(task: PipTask, context: PipContext): Promise<PipReply> {
    return this.ask(
      brief(
        'They just captured this task. Suggest a tiny first step under 5 minutes (shrinkLevel 0) and a tidy title. The conversation ends here: give the FirstStepSuggested outcome and no summary.',
        task,
        context,
      ),
      [],
    );
  }

  shrinkTask(task: PipTask, context: PipContext): Promise<PipReply> {
    return this.ask(
      brief(
        'The current first step still feels too big. Make it clearly smaller (shrinkLevel one higher than the current one) and end with the StepShrunk outcome and a summary.',
        task,
        context,
      ),
      [],
    );
  }

  replyNotNow(task: PipTask, context: PipContext, history: Turn[]): Promise<PipReply> {
    if (history.at(-1)?.role !== 'user') {
      throw new PipError('A conversation must end on the person’s turn');
    }
    return this.ask(
      brief(
        'This conversation is about the task below. Reply with your next turn. If they said "not now", follow the not-now rules; if they are venting, resting or asking for quiet, just respond to that.',
        task,
        context,
      ),
      history,
    );
  }

  private async ask(opening: string, history: Turn[]): Promise<PipReply> {
    const input: ConverseCommandInput = {
      modelId: this.modelId,
      // The cache point makes the prompt reusable between calls. It only takes effect once the
      // prompt is longer than the model's minimum, so it may show no hits at first.
      system: [{ text: SYSTEM_PROMPT }, { cachePoint: { type: 'default' } }],
      messages: toMessages(opening, history),
      toolConfig: {
        tools: [
          {
            toolSpec: {
              name: REPLY_TOOL_NAME,
              description: 'Pip’s reply, as structured data.',
              inputSchema: { json: pipReplyJsonSchema as never },
            },
          },
        ],
        // Force the tool, so the answer is always JSON and never free text.
        toolChoice: { tool: { name: REPLY_TOOL_NAME } },
      },
      inferenceConfig: { maxTokens: 400, temperature: 0.7 },
    };

    let output: ConverseCommandOutput;
    try {
      output = await this.client.send(new ConverseCommand(input));
    } catch (error) {
      throw new PipError(`Bedrock call failed: ${error instanceof Error ? error.message : error}`);
    }

    const block = output.output?.message?.content?.find((c) => c.toolUse?.name === REPLY_TOOL_NAME);
    if (!block?.toolUse) throw new PipError('The model did not call the reply tool');
    const parsed = PipReplySchema.safeParse(block.toolUse.input);
    if (!parsed.success)
      throw new PipError(`The reply broke the contract: ${parsed.error.message}`);
    return parsed.data;
  }
}

/** The context the model needs, as one plain block of text. */
function brief(instruction: string, task: PipTask, context: PipContext): string {
  return [
    instruction,
    '',
    `Now: ${context.now} (${context.timeZone})`,
    `Calendar, in their time zone: ${upcomingDays(context.now)}`,
    `Task, as captured: ${task.rawText}`,
    task.title ? `Title: ${task.title}` : null,
    task.firstStep
      ? `Current first step (shrinkLevel ${task.firstStep.shrinkLevel}): ${task.firstStep.text}`
      : null,
    task.deadline ? `Deadline: ${task.deadline}` : null,
    task.isDeskJob ? 'This is a desk job.' : null,
  ]
    .filter((line) => line !== null)
    .join('\n');
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Today and the next week as "Tue 2026-12-15, Wed 2026-12-16, ...". Small models get weekday
 * arithmetic wrong ("Thursday" came back as Friday), so they read dates off this instead.
 */
export function upcomingDays(now: string): string {
  const [year, month, day] = now.slice(0, 10).split('-').map(Number);
  const start = Date.UTC(year!, month! - 1, day!);
  return Array.from({ length: 8 }, (_, i) => {
    const date = new Date(start + i * 86_400_000);
    return `${WEEKDAYS[date.getUTCDay()]} ${date.toISOString().slice(0, 10)}${i === 0 ? ' (today)' : ''}`;
  }).join(', ');
}

/**
 * Bedrock wants turns that alternate user, assistant, user. The opening brief is the first
 * user turn, so a conversation's own first turn is folded into it when it would clash.
 */
export function toMessages(opening: string, history: Turn[]): Message[] {
  const messages: Message[] = [{ role: 'user', content: [{ text: opening }] }];
  for (const turn of history) {
    const role = turn.role === 'pip' ? 'assistant' : 'user';
    const last = messages[messages.length - 1]!;
    if (last.role === role) {
      last.content = [{ text: `${last.content?.[0]?.text ?? ''}\n${turn.text}` }];
    } else {
      messages.push({ role, content: [{ text: turn.text }] });
    }
  }
  return messages;
}
