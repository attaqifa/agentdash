import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Every file the dashboard serves. A path outside this list is never read. */
const FILES: Record<string, [name: string, type: string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/flow.css': ['flow.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  ...Object.fromEntries(['app', 'chapters', 'config', 'evidence', 'flow', 'lib', 'live', 'motion', 'overview', 'palette', 'quota', 'rail', 'recap', 'session', 'sessions', 'settings', 'talk', 'usage', 'year']
    .map((n) => [`/${n}.js`, [`${n}.js`, 'text/javascript; charset=utf-8']])),
};

/** A file of the dashboard, or null for any other path. */
export function webFile(pathname: string): { file: Buffer; type: string } | null {
  if (!Object.hasOwn(FILES, pathname)) return null;
  const [name, type] = FILES[pathname]!;
  return { file: readFileSync(fileURLToPath(new URL(`../../web/${name}`, import.meta.url))), type };
}
