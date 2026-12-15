import { useSyncExternalStore } from "react";

const theme = window.HCMVTheme;
export function useTheme() {
  return useSyncExternalStore(theme.subscribe, theme.get);
}

export default function ThemeToggle() {
  const dark = useTheme() === "dark";
  return (
    <button type="button" className="theme-toggle" aria-label="Dark mode" aria-pressed={dark}
      title={dark ? "Switch to light mode" : "Switch to dark mode"} onClick={theme.toggle}>
      <span className="theme-icon theme-sun" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg></span>
      <span className="theme-icon theme-moon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M20.8 14.1A9 9 0 0 1 9.9 3.2a9 9 0 1 0 10.9 10.9Z"/></svg></span>
    </button>
  );
}
