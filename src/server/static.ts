import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

/** Pages the dashboard draws itself; all of them are index.html. */
const PAGE = /^\/(?:sessions(?:\/[^/]+)?|settings)?$/;

/** No script, style, font or request may come from or go to another address. Inline style attributes position the marks. */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const PAGE_HEADERS: Record<string, string> = {
  'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
};

export interface StaticFile { type: string; cache: string; body: Buffer }

/** Where the built dashboard is: next to the compiled server. */
export const builtWeb = () => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');

export const isPage = (pathname: string) => PAGE.test(pathname);

/** A file of the built dashboard, or null when the address is not one. `pathname` is decoded. */
export function staticFile(root: string, pathname: string): StaticFile | null {
  const name = isPage(pathname) ? 'index.html' : pathname.slice(1);
  const type = TYPES[path.extname(name)];
  // Only plain names: no "..", drive letter, stream or backslash can leave the folder.
  if (!type || !/^[\w-]+(?:[./][\w-]+)*$/.test(name)) return null;
  try {
    const body = fs.readFileSync(path.join(root, name));
    // Built files carry a hash of their content in the name, so they never change.
    return { type, body, cache: name.startsWith('assets/') ? 'private, max-age=31536000, immutable' : 'no-store' };
  } catch {
    return null;
  }
}

const page = (title: string, text: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title} · agentdash</title></head><body style="margin:0;background:Canvas;color:CanvasText;color-scheme:light dark;font:16px/1.5 system-ui,sans-serif">
<main style="max-width:34rem;margin:18vh auto 0;padding:0 1.5rem"><h1 style="font-size:1.375rem;line-height:1.25;margin:0 0 .5rem">${title}</h1><p style="margin:0">${text}</p></main></body></html>`;

export const NOT_BUILT = page('The dashboard is not built', 'agentdash is running, but its pages are missing. Run <code>npm run build</code> and start it again. The API is at /api/health.');
export const NO_TOKEN = page('Open agentdash from its link', 'This browser has not been let in yet. Use the link that agentdash printed in the terminal when it started. It contains the key.');
