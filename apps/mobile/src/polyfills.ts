import { getRandomValues } from 'expo-crypto';

/**
 * Hermes has no global `crypto`, and the event ids from @pip/core need its random numbers.
 * Imported first by index.ts, before anything can make an id.
 */
const scope = globalThis as { crypto?: { getRandomValues?: typeof getRandomValues } };
scope.crypto ??= {};
scope.crypto.getRandomValues ??= getRandomValues;
