/**
 * Apply the saved appearance mode before the stylesheet paints, so a dark
 * theme does not flash light while the module script is still loading.
 * Kept as a tiny classic script because it runs in <head>.
 */
(function () {
  var STORAGE_KEY = 'simpletexteditor.theme';
  var mode = 'auto';
  try {
    var stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'auto' || stored === 'light' || stored === 'dark') mode = stored;
  } catch (error) {
    /* localStorage can be unavailable in hardened browser contexts */
  }
  var prefersDark = false;
  try {
    prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch (error) {
    prefersDark = false;
  }
  var resolved = mode === 'dark' || (mode === 'auto' && prefersDark) ? 'dark' : 'light';
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themeMode = mode;
})();
