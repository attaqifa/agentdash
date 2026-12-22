export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function read(res: Response): Promise<string> {
  const text = await res.text();
  if (res.ok) return text;
  let message = 'agentdash answered with an error.';
  try { message = (JSON.parse(text) as { error?: string }).error ?? message; } catch { /* not JSON */ }
  throw new ApiError(res.status, message);
}

const offline = () => new ApiError(0, 'agentdash is not answering. Is it still running?');

export async function getText(url: string, signal?: AbortSignal): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, signal ? { signal } : {});
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw offline();
  }
  return read(res);
}

export const get = async <T>(url: string): Promise<T> => JSON.parse(await getText(url)) as T;

export async function post<T = void>(url: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw offline();
  }
  const text = await read(res);
  return (text === '' ? undefined : JSON.parse(text)) as T;
}

/** The address of one session's data. */
export const sessionUrl = (id: string, rest = '') => `/api/sessions/${encodeURIComponent(id)}${rest}`;
