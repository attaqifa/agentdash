import path from 'node:path';

/** The full path of a Windows system program. A bare name would first be looked up in the current folder, which may be a cloned project. */
export const system32 = (...parts: string[]) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...parts);
