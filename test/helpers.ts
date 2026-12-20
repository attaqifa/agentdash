import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2026-12-01T10:00:00Z — start of the synthetic Claude session. */
export const T = 1796119200000;
/** 2026-12-02T09:00:00Z — start of the synthetic Codex session. */
export const B = 1796202000000;
export const CLAUDE_SID = 'claude:11111111-1111-4111-8111-111111111111';
export const CODEX_SID = 'codex:019a0000-0000-7000-8000-000000000001';
export const CHILD = '019a0000-0000-7000-8000-000000000002';

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'synthetic');
