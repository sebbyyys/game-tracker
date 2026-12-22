(function () {
  try {
    var d = document.documentElement;
    var DEFAULT_STYLE = "classic"; // keep in step with DEFAULT_STYLE in src/lib/looks.ts
    // Every look and its browser-chrome colour [dark, light]. Keep in step with LOOKS in src/lib/looks.ts (lib/looks.test.ts checks).
    var LOOKS = { classic: ["#0B0B0B", "#F7F7F7"], midnight: ["#0B0B0E", "#F6F6FA"], lamplight: ["#150A02", "#F6EFE8"], handheld: ["#11292D", "#D7DED7"] };
    var known = function (k) { return Object.prototype.hasOwnProperty.call(LOOKS, k); };
    var sp = new URLSearchParams(location.search);
    var q = sp.get("theme");
    var t = q === "light" || q === "dark" ? q : localStorage.getItem("gt-theme");
    if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    d.dataset.theme = t;
    var qs = sp.get("style");
    var s = known(qs) ? qs : localStorage.getItem("gt-style");
    if (!known(s)) s = DEFAULT_STYLE;
    d.dataset.style = s;
    var m = document.querySelector('meta[name="theme-color"]');
    var chrome = LOOKS[s][t === "light" ? 1 : 0];
    if (m) m.setAttribute("content", chrome);
    // The look's own colours: src/lib/theme.ts stores the finished variables (and handles ?accent=hex).
    if (s !== "classic") {
      var a = JSON.parse(localStorage.getItem(s === "midnight" ? "gt-accent" : "gt-accent." + s) || "null");
      if (s === "lamplight") {
        d.dataset.glow = (a && a.glow) || "full";
        // Following the game: paint the last game's room.
        if (!a || a.mode !== "own") a = JSON.parse(localStorage.getItem("gt-room") || "null");
      }
      var vs = a && a.v && a.v[t];
      if (vs) {
        for (var k in vs) d.style.setProperty(k, vs[k]);
        if (m) m.setAttribute("content", vs["--room"] || vs["--shell"] || chrome);
      }
    }
    if (localStorage.getItem("gt-rail") === "1") d.classList.add("rail");
  } catch (e) {}
})();
