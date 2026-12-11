(() => {
  const menuButton = document.getElementById("menuButton");
  const drawer = document.getElementById("drawer");
  menuButton?.addEventListener("click", () => {
    const opening = drawer.hidden;
    drawer.hidden = !opening;
    menuButton.setAttribute("aria-expanded", String(opening));
    menuButton.setAttribute("aria-label", opening ? "Menüyü kapat" : "Menüyü aç");
  });
  document.getElementById("searchForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = document.getElementById("partSearch").value.trim();
    const target = new URL("/app/ilanlar/", window.location.origin);
    if (query) target.searchParams.set("q", query);
    window.location.href = target.toString();
  });
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("/app/sw.js", { scope: "/app/" }).catch(() => {}));
  }
})();