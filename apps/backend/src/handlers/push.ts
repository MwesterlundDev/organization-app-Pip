import { pushHandler } from '../http.js';
import { createDeps } from './deps.js';

export const handler = pushHandler(createDeps());
