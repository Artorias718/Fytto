// Tema chiaro o scuro. Caricato prima della pagina, così non lampeggia il colore sbagliato.
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const auto = () => (system.matches ? 'dark' : 'light');
  let choice = null; // null = segue il dispositivo
  try { choice = localStorage.getItem('theme'); } catch { /* archivio non disponibile */ }
  if (!['light', 'dark'].includes(choice)) choice = null;
  function apply() {
    const theme = choice ?? auto();
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name=theme-color]').content = theme === 'dark' ? '#101215' : '#eff3f8';
  }
  system.addEventListener('change', apply);
  globalThis.toggleTheme = () => {
    const next = (choice ?? auto()) === 'dark' ? 'light' : 'dark';
    choice = next === auto() ? null : next; // tornando al tema del dispositivo si ricomincia a seguirlo
    try { if (choice) localStorage.setItem('theme', choice); else localStorage.removeItem('theme'); } catch { /* vale fino alla chiusura */ }
    apply();
  };
  apply();
})();
