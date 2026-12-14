import { MemoryEventStore } from './memory-store.js';
import { describeEventStore } from './store-contract.js';

describeEventStore('memory', () => new MemoryEventStore());
