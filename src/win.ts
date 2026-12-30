import path from 'node:path';
import { execFileSync } from 'node:child_process';

/** The full path of a Windows system program. A bare name would first be looked up in the current folder, which may be a cloned project. */
export const system32 = (...parts: string[]) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...parts);

/** How spreadsheets on this computer expect a CSV file. Excel follows the region of Windows: with a decimal comma, columns are split by a semicolon. */
export interface TableFormat { separator: string; decimal: string }
export const PLAIN_FORMAT: TableFormat = { separator: ',', decimal: '.' };
export function tableFormat(): TableFormat {
  if (process.platform !== 'win32') return PLAIN_FORMAT;
  const read = (name: string) => {
    try {
      const out = execFileSync(system32('reg.exe'), ['query', 'HKCU\\Control Panel\\International', '/v', name], { encoding: 'utf8', windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
      return /REG_SZ\s+(\S)\s*$/m.exec(out)?.[1];
    } catch { return undefined; }
  };
  const separator = read('sList') ?? ',';
  const decimal = read('sDecimal') ?? '.';
  return [',', ';', '|'].includes(separator) && ['.', ','].includes(decimal) && separator !== decimal ? { separator, decimal } : PLAIN_FORMAT;
}
