"use strict";

const drawer = el("drawer");
const mobile = matchMedia("(max-width: 760px)");
const dashboard = document.querySelector(".dashboard");
const filters = el("filters");
const mapCard = document.querySelector(".mapcard");

el("about").onclick = () => document.querySelector("dialog").showModal();
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.onclick = (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  };
}

function arrangeFilters() {
  drawer.close();
  filters.inert = !mobile.matches && mapCard.classList.contains("expanded");
  (mobile.matches ? drawer : dashboard).prepend(filters);
}
arrangeFilters();
mobile.addEventListener("change", arrangeFilters);
el("open-filters").onclick = () => {
  drawer.showModal();
  el("open-filters").setAttribute("aria-expanded", "true");
};
drawer.onclose = () => el("open-filters").setAttribute("aria-expanded", "false");
el("close-filters").onclick = () => drawer.close();
function leaveMap() {
  drawer.close();
  if (mapCard.classList.contains("expanded")) expandMap(false);
}
document.querySelector(".analysis-link").onclick = leaveMap;
document.querySelector(".maptitle").onclick = leaveMap;

function expandMap(expanded) {
  mapCard.classList.toggle("expanded", expanded);
  const label = expanded ? "Свернуть карту" : "Развернуть карту";
  el("expand").title = label;
  el("expand").setAttribute("aria-label", label);
  el("expand").querySelector("use").setAttribute("href", expanded ? "#i-close" : "#i-expand");
  for (const section of document.querySelectorAll("header, main > article, #analysis, footer, .dashboard > aside"))
    section.inert = expanded;
  map?.resize();
}
el("expand").onclick = () => expandMap(!mapCard.classList.contains("expanded"));
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !drawer.open && mapCard.classList.contains("expanded"))
    expandMap(false);
});
el("recenter").onclick = () => fitTerritory();
if (map) new ResizeObserver(() => map.resize()).observe(el("map"));

const links = document.querySelectorAll("nav a");
function markSection() {
  const section = el("objects").getBoundingClientRect().top < innerHeight * .42 ? "#objects"
    : el("assessment").getBoundingClientRect().top < innerHeight * .42 ? "#assessment" : "#atlas";
  for (const link of links) {
    if (link.hash === section) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}
markSection();
window.addEventListener("scroll", markSection, {passive: true});
