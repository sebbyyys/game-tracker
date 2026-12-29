(function () {
  try {
    var d = document.documentElement;
    var DEFAULT_STYLE = "classic"; // keep in step with DEFAULT_STYLE in src/lib/looks.ts
    // Every look and its browser-chrome colour [dark, light]. Keep in step with LOOKS in src/lib/looks.ts (lib/looks.test.ts checks).
    var LOOKS = { classic: ["#0B0B0B", "#F4F2EE"], midnight: ["#0B0B0E", "#F2F2F8"], lamplight: ["#150A02", "#F6EFE8"], handheld: ["#11292D", "#D7DED7"] };
    var known = function (k) { return Object.prototype.hasOwnProperty.call(LOOKS, k); };
    var sp = new URLSearchParams(location.search);
    // "Change with the time of day": the same answer as `scheduled` in src/lib/autoLook.ts (lib/looks.test.ts checks).
    var auto = null;
    try {
      var al = JSON.parse(localStorage.getItem("gt-auto-look") || "null");
      var now = new Date();
      if (al && al.on && !(now.getTime() < al.until && al.until - now.getTime() <= 9e7)) {
        var hm = function (v) { return +v.slice(0, 2) * 60 + +v.slice(3); };
        var from = hm(al.day.at), to = hm(al.evening.at), at = now.getHours() * 60 + now.getMinutes();
        auto = from === to || (from < to ? at >= from && at < to : at >= from || at < to) ? al.day : al.evening;
      }
    } catch (e) {}
    var q = sp.get("theme");
    var t = q === "light" || q === "dark" ? q : (auto && auto.theme) || localStorage.getItem("gt-theme");
    if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    d.dataset.theme = t;
    var qs = sp.get("style");
    var s = known(qs) ? qs : auto && known(auto.style) ? auto.style : localStorage.getItem("gt-style");
    if (!known(s)) s = DEFAULT_STYLE;
    d.dataset.style = s;
    // High contrast: the stored choice, else (Automatic) the device's own setting. Keep in step with src/lib/theme.ts.
    var c = localStorage.getItem("gt-contrast");
    var high = c === "high" || (c !== "standard" && matchMedia("(prefers-contrast: more)").matches);
    if (high) d.dataset.contrast = "more";
    var m = document.querySelector('meta[name="theme-color"]');
    var chrome = LOOKS[s][t === "light" ? 1 : 0];
    if (m) m.setAttribute("content", chrome);
    // The look's own colours: src/lib/theme.ts stores the finished variables (and handles ?accent=hex).
    var a = JSON.parse(localStorage.getItem(s === "midnight" ? "gt-accent" : "gt-accent." + s) || "null");
    if (s === "classic" && a && a.accent) d.dataset.accent = "on";
    if (s === "lamplight") {
      d.dataset.glow = (a && a.glow) || "full";
      // Following the game: paint the last game's room.
      if (!a || a.mode !== "own") a = JSON.parse(localStorage.getItem("gt-room") || "null");
    }
    var vs = a && (high ? a.vh : a.v);
    vs = vs && vs[t];
    if (vs) {
      for (var k in vs) d.style.setProperty(k, vs[k]);
      if (m) m.setAttribute("content", vs["--room"] || vs["--shell"] || chrome);
    }
    if (localStorage.getItem("gt-rail") === "1") d.classList.add("rail");
  } catch (e) {}
})();
