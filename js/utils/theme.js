/**
 * Appearance (light / dark / follow the system), stored on this device.
 * js/theme-boot.js applies it before the first paint; this module changes it.
 */

const KEY = 'fie.theme';
export const THEME_CHOICES = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

export function themeChoice() {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch { return 'system'; }
}

export function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

export function setThemeChoice(choice) {
  const value = choice === 'light' || choice === 'dark' ? choice : 'system';
  try {
    if (value === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, value);
  } catch { /* private mode: still applies for this page */ }
  if (typeof window.__fieApplyTheme === 'function') window.__fieApplyTheme();
  else document.documentElement.setAttribute('data-theme', value === 'dark' ? 'dark' : 'light');
  if (value !== 'system') document.documentElement.setAttribute('data-theme', value);
  document.documentElement.setAttribute('data-theme-choice', value);
  window.dispatchEvent(new CustomEvent('fie:theme', { detail: { choice: value, theme: currentTheme() } }));
  return currentTheme();
}

/** Flip between light and dark (an explicit choice, no longer following the system). */
export function toggleTheme() {
  return setThemeChoice(currentTheme() === 'dark' ? 'light' : 'dark');
}
