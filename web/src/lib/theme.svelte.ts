export type Theme = 'system' | 'light' | 'dark';
const KEY = 'agentdash-theme';

const saved = document.documentElement.dataset.theme;
export const theme = $state<{ value: Theme }>({ value: saved === 'light' || saved === 'dark' ? saved : 'system' });

export function setTheme(value: Theme): void {
  theme.value = value;
  if (value === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = value;
  try {
    if (value === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
  } catch { /* storage is off: the choice lasts until the page closes */ }
}
