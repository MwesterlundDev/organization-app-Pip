import { BedrockPip } from '@pip/pip';
import { converseHandler } from '../http.js';

export const handler = converseHandler({
  pip: new BedrockPip({ modelId: process.env.PIP_MODEL_ID || undefined }),
  ownerEmail: process.env.OWNER_EMAIL,
});
