(function () {
  try {
    var d = document.documentElement;
    var DEFAULT_STYLE = "classic"; // keep in step with DEFAULT_STYLE in src/lib/theme.ts
    var sp = new URLSearchParams(location.search);
    var q = sp.get("theme");
    var t = q === "light" || q === "dark" ? q : localStorage.getItem("gt-theme");
    if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    d.dataset.theme = t;
    var qs = sp.get("style");
    var s = qs === "classic" || qs === "midnight" ? qs : localStorage.getItem("gt-style");
    if (s !== "classic" && s !== "midnight") s = DEFAULT_STYLE;
    d.dataset.style = s;
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", s === "midnight" ? (t === "light" ? "#F6F6FA" : "#0B0B0E") : t === "light" ? "#F7F7F7" : "#0B0B0B");
    // Custom accent (Midnight only): the finished variables are stored by src/lib/theme.ts; ?accent=hex is handled there.
    if (s === "midnight") {
      var a = JSON.parse(localStorage.getItem("gt-accent") || "null");
      var vs = a && a.v && a.v[t];
      if (vs) for (var k in vs) d.style.setProperty(k, vs[k]);
    }
    if (localStorage.getItem("gt-rail") === "1") d.classList.add("rail");
  } catch (e) {}
})();
