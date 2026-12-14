import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { migrations } from './migrations.generated.js';

describe('embedded migrations', () => {
  it('match the SQL files drizzle-kit generated (run `pnpm --filter @pip/core db:generate` if not)', () => {
    const dir = fileURLToPath(new URL('../../drizzle/', import.meta.url));
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(migrations.map((m) => m.tag + '.sql')).toEqual(files);
    for (const m of migrations) {
      const sql = readFileSync(dir + m.tag + '.sql', 'utf8');
      expect(m.statements).toEqual(
        sql
          .split('--> statement-breakpoint')
          .map((s) => s.trim())
          .filter(Boolean),
      );
    }
  });
});
