(function () {
  try {
    var d = document.documentElement;
    var q = new URLSearchParams(location.search).get("theme");
    var t = q === "light" || q === "dark" ? q : localStorage.getItem("gt-theme");
    if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    d.dataset.theme = t;
    if (localStorage.getItem("gt-rail") === "1") d.classList.add("rail");
  } catch (e) {}
})();
