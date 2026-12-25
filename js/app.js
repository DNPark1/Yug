"use strict";
const el = (id) => document.getElementById(id);
// Подпись, значок и цвет для каждого слоя карты.
const kinds = {
  hotel: ["Отели и другие средства размещения", "#7450df"],
  base: ["Базы отдыха и кемпинги", "#e47b1a"],
  spring: ["Термальные источники", "#2085dc"],
  park: ["Охраняемые территории", "#469535"],
};
const icon = (key, pin = false) =>
  '<span aria-hidden="true" class="symbol ' +
  (pin ? "placepin" : "") +
  '" style="--color:' +
  kinds[key][1] +
  '"><svg class="icon"><use href="#i-' + key + '"/></svg></span>';
const regionSelect = el("region");
const citySelect = el("city");
regionSelect.add(new Option("Все регионы", ""));
REGIONS.forEach((r) => regionSelect.add(new Option(r.name, r.id)));
for (const [key, [title]] of Object.entries(kinds)) {
  el("layers").insertAdjacentHTML(
    "beforeend",
    '<label class="layer">' +
      icon(key) +
      '<span>' + title + '</span><span class="layer-count" id="total-' + key + '"></span>' +
      '<input type="checkbox" checked value="' +
      key +
      '"></label>',
  );
}
function updateCities() {
  citySelect.disabled = !regionSelect.value;
  citySelect.replaceChildren(new Option(regionSelect.value ? "Весь регион" : "Все населённые пункты", ""));
  if (!regionSelect.value) return;
  CITIES[regionSelect.value].forEach(({ name }) =>
    citySelect.add(new Option(name, name)),
  );
  const region = REGIONS.find(r => r.id === regionSelect.value);
  citySelect.value = region.center || "";
}
const number = (value) => value.toLocaleString("ru-RU");
const objectForms = { one: "объект", few: "объекта", many: "объектов" };
const plurals = new Intl.PluralRules("ru");
const regionNames = new Map(REGIONS.map(region => [region.id, region.name]));
function placeRegion(place) {
  return regionNames.get(place.region) || place.region || "";
}

function placeCard(place) {
  const card = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = place.name;
  const note = document.createElement("p");
  note.textContent = [placeRegion(place), place.locationNote || kinds[place.type][0]]
    .filter(Boolean).join(" · ");
  const position = document.createElement("p");
  position.textContent = place.lat.toFixed(6) + ", " + place.lng.toFixed(6);
  card.append(title, note, position);
  const mapLink =
    "https://www.openstreetmap.org/?mlat=" +
    place.lat +
    "&mlon=" +
    place.lng +
    "#map=17/" +
    place.lat +
    "/" +
    place.lng;
  for (const [label, url] of [
    ["Точка на OpenStreetMap ↗", mapLink],
    ["Источник положения ↗", place.source],
  ]) {
    if (!url || !/^https?:\/\//i.test(url)) continue;
    const a = document.createElement("a");
    a.textContent = label;
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener";
    card.append(a, document.createElement("br"));
  }
  return card;
}

let catalogPlaces = [];
function drawCatalog() {
  const list = el("catalog-list");
  list.replaceChildren();
  const query = el("catalog-query").value.trim().toLocaleLowerCase("ru");
  const matches = catalogPlaces.filter((p) =>
    (p.name + " " + (p.locationNote || "") + " " + placeRegion(p))
      .toLocaleLowerCase("ru")
      .includes(query),
  );
  let start = 0;
  function appendBatch() {
    const batch = matches.slice(start, start + 80);
    for (const place of batch) {
      const button = document.createElement("button");
      button.className = "listbtn";
      button.innerHTML = icon(place.type);
      const label = document.createElement("span");
      label.textContent = place.name;
      if (citySelect.value) {
        const region = document.createElement("small");
        region.textContent = placeRegion(place);
        label.append(document.createElement("br"), region);
      }
      button.append(label);
      button.disabled = !map;
      button.onclick = () => showPlace(place, true);
      list.append(button);
    }
    start += batch.length;
    if (start < matches.length) {
      const more = document.createElement("button");
      more.className = "listbtn";
      more.textContent = "Показать ещё · осталось " + (matches.length - start);
      more.onclick = () => {
        more.remove();
        appendBatch();
      };
      list.append(more);
    }
  }
  appendBatch();
  if (query && !matches.length)
    list.textContent = "По этому запросу ничего не найдено.";
}
el("catalog-query").oninput = drawCatalog;
function render(zoom = true) {
  const r = REGIONS.find((x) => x.id === regionSelect.value);
  const cities = r ? CITIES[r.id] : Object.values(CITIES).flat();
  const city = cities.find((city) => city.name === citySelect.value);
  const center = city && new maplibregl.LngLat(city.lng, city.lat);
  const {regional, nearby, pending, audit} = territoryData(r, center);
  const counts = renderAssessment(r, city, nearby, audit);
  for (const key of Object.keys(kinds)) {
    const total = el("total-" + key);
    total.hidden = !r;
    total.textContent = number(counts[key]);
  }
  const radius = searchRadiusMeters() / 1000 + " км";
  el("radius-note").textContent = city ? "По всему кругу, включая соседние регионы" :
    r ? "Для поиска по радиусу выберите населённый пункт" : "Выберите регион для поиска по радиусу";
  const active = new Set(
    [...document.querySelectorAll("#layers input:checked")].map((x) => x.value),
  );
  const visible = nearby.filter((p) => active.has(p.type));
  el("mapname").textContent = city ? city.name + " · " + radius : r?.name || "Все регионы";
  el("count").textContent = visible.length === nearby.length
    ? number(visible.length) + " " + objectForms[plurals.select(visible.length)]
    : "Объектов: " + number(visible.length) + " из " + number(nearby.length);
  el("catalog").replaceChildren();
  const list = document.createElement("div");
  list.id = "catalog-list";
  el("catalog").append(list);
  updateMapView(city, city ? [] : [...regional, ...cities], zoom);
  filteredPlaces = visible;
  drawPlaceGroups();
  catalogPlaces = visible;
  el("catalog-query").value = "";
  drawCatalog();
  if (!visible.length)
    list.textContent = nearby.length
      ? "Все доступные слои скрыты."
      : "В подборке нет точек в этой зоне.";
  if (!city) {
    for (const place of pending.filter(
      (p) => active.has(p.type),
    )) {
      const pending = document.createElement("p");
      pending.className = "note";
      pending.textContent = place.name + " — " + place.locationNote;
      el("catalog").append(pending);
    }
  }
  el("catalog").insertAdjacentHTML(
    "beforeend",
    '<p class="note">В карточке указано, к чему относятся координаты. Зелёный контур показывает парки, сады и зоны отдыха по OpenStreetMap. Для проверки участка нужны официальные границы и режим охраны.</p>',
  );
  renderTraffic(r, city);
}

function renderTraffic(r, city) {
  el("traffic-title").textContent = city ? "Турпоток · " + city.name : "Турпоток региона";
  if (city) {
    const box = el("traffic");
    const {flow, traffic} = currentAssessment;
    box.replaceChildren();
    if (!flow) {
      box.textContent = "Нет годовых данных для этого населённого пункта.";
      const link = document.createElement("a");
      link.href = "#assessment";
      link.textContent = "Ввести свои данные";
      box.append(" ", link);
      return;
    }
    const value = document.createElement("strong");
    value.textContent = traffic;
    box.append(value, document.createElement("br"), flowSource(flow));
    if (flow.note) {
      const note = document.createElement("p");
      note.textContent = flow.note;
      box.append(note);
    }
    return;
  }
  el("traffic").innerHTML = (r ? [r] : REGIONS).map((region) =>
    "<small>" +
    region.name +
    " · " +
    region.period +
    " год</small>" +
    region.estimates
      .map(
        (e) =>
          '<div class="stats"><div><b>' +
          number(e.value) +
          "</b><br><small>" +
          e.unit +
          '</small></div><a href="' +
          e.url +
          '" target="_blank" rel="noopener">' +
          e.who +
          " ↗</a></div>",
      )
      .join("") +
    '<p class="note">' +
    region.note +
    "</p>"
  ).join("");
}
regionSelect.onchange = () => {
  updateCities();
  render();
};
citySelect.onchange = () => render();
el("radius").onchange = () => {
  if (citySelect.value) render();
};
el("layers").onchange = () => render(false);
el("reset").onclick = () => {
  regionSelect.selectedIndex = 0;
  el("radius").querySelector("input[checked]").checked = true;
  el("recreation-toggle").checked = true;
  el("recreation-toggle").dispatchEvent(new Event("change"));
  document.querySelectorAll("#layers input").forEach((i) => (i.checked = true));
  updateCities();
  render();
};
updateCities();
render();
