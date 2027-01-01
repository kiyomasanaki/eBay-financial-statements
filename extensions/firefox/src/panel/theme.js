// Theme: follows the system until the user picks the other one. Loaded in <head>, before the first paint.
(() => {
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const ofSystem = () => (system.matches ? 'dark' : 'light');

  function apply() {
    root.dataset.theme = localStorage.getItem('theme') || ofSystem();
    const label = `Switch to ${root.dataset.theme === 'dark' ? 'light' : 'dark'} theme`;
    const button = document.getElementById('theme');
    button?.setAttribute('aria-label', label);
    button?.setAttribute('title', label);
  }

  function flip() {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    if (next === ofSystem()) localStorage.removeItem('theme'); // back to the system theme: follow it again
    else localStorage.setItem('theme', next);
    apply();
  }

  // The new theme grows as a circle, from the button to the farthest corner.
  async function change(event) {
    if (!document.startViewTransition || calm.matches) return flip(); // Firefox before 144: no animation
    const box = event.currentTarget.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    try {
      await document.startViewTransition(flip).ready;
      root.animate(
        { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 650, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' }
      );
    } catch { /* another click replaced this animation: the theme is changed anyway */ }
  }

  apply();
  system.addEventListener('change', apply);
  addEventListener('storage', apply); // panel of another window
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.getElementById('theme').addEventListener('click', change);
  });
})();
