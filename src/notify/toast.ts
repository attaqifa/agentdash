import { spawn } from 'node:child_process';
import { system32 } from '../win.js';

export interface Toast { title: string; body: string; url: string }

/** The id Windows knows PowerShell by; a toast needs the id of an installed program. */
const APP_ID = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe';
const TIMEOUT_MS = 15_000;

/** Fixed text: nothing from a session is ever part of the command. The toast itself arrives on stdin. */
const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
  '$x = New-Object Windows.Data.Xml.Dom.XmlDocument',
  '$x.LoadXml([Console]::In.ReadToEnd())',
  `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${APP_ID}').Show([Windows.UI.Notifications.ToastNotification]::new($x))`,
].join('; ');

const NAMED: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** XML-safe and plain ASCII, so the console's code page cannot change it on the way. */
function escapeXml(s: string): string {
  // Characters XML does not allow at all are dropped.
  return s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/[&<>"']|[^\x00-\x7F]/gu, (c) => NAMED[c] ?? `&#${c.codePointAt(0)};`);
}

export function toastXml(t: Toast): string {
  return `<toast activationType="protocol" launch="${escapeXml(t.url)}"><visual><binding template="ToastGeneric">`
    + `<text>${escapeXml(t.title)}</text><text>${escapeXml(t.body)}</text></binding></visual></toast>`;
}

/** Shows one Windows notification. A click opens its address in the browser. */
export function showToast(t: Toast, spawnFn: typeof spawn = spawn): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawnFn(system32('WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: TIMEOUT_MS });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Windows did not show the notification (PowerShell ${code ?? 'timed out'})`))));
    child.stdin!.on('error', () => {});
    child.stdin!.end(toastXml(t));
  });
}
