import { pullHandler } from '../http.js';
import { createDeps } from './deps.js';

export const handler = pullHandler(createDeps());
