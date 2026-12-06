(function () {
  var key = "falta-gente-theme-v1";
  var legacyKey = "hyt-theme-v1";

  function isPreference(value) {
    return value === "light" || value === "dark" || value === "system";
  }

  function readPreference() {
    var saved;
    var legacy;
    try {
      saved = localStorage.getItem(key);
      legacy = localStorage.getItem(legacyKey);
    } catch (_) {
      return "system";
    }
    if (isPreference(saved)) {
      if (legacy !== null) {
        try { localStorage.removeItem(legacyKey); } catch (_) {}
      }
      return saved;
    }
    if (!isPreference(legacy)) return "system";
    try {
      localStorage.setItem(key, legacy);
      if (localStorage.getItem(key) === legacy) {
        try { localStorage.removeItem(legacyKey); } catch (_) {}
      }
    } catch (_) {}
    return legacy;
  }

  function apply() {
    var preference = readPreference();
    var dark = preference === "dark" || (preference === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
  }

  apply();
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", apply);
  window.addEventListener("storage", apply);
})();
