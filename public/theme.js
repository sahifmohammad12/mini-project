/* Shared, pre-render theme preference for all HCMV pages. */
(() => {
  const key = "hcmv-theme";
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  const valid = value => value === "light" || value === "dark";
  function stored() {
    try { const value = localStorage.getItem(key); return valid(value) ? value : null; }
    catch { return null; }
  }
  let preference = stored();
  let current = preference || (media.matches ? "dark" : "light");
  const listeners = new Set();
  function refreshButtons() {
    for (const button of document.querySelectorAll("[data-theme-toggle]")) {
      button.setAttribute("aria-pressed", String(current === "dark"));
      button.title = current === "dark" ? "Switch to light mode" : "Switch to dark mode";
    }
  }
  function apply() {
    current = preference || (media.matches ? "dark" : "light");
    root.dataset.theme = current;
    root.classList.toggle("dark", current === "dark");
    refreshButtons();
    for (const listener of listeners) listener();
  }
  function toggle() {
    preference = current === "dark" ? "light" : "dark";
    try { localStorage.setItem(key, preference); } catch { /* current page still works */ }
    apply();
  }
  window.HCMVTheme = {
    get: () => current,
    toggle,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  apply();
  media.addEventListener("change", () => { if (!preference) apply(); });
  window.addEventListener("storage", event => {
    if (event.key === key || event.key === null) { preference = stored(); apply(); }
  });
  document.addEventListener("DOMContentLoaded", refreshButtons);
  document.addEventListener("click", event => {
    if (event.target.closest?.("[data-theme-toggle]")) toggle();
  });
})();
