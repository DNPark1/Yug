"use strict";
const assessments = new Map();
const regionCatalogs = new Map();
let currentAssessment;

function prepareCatalog(region) {
  const parks = OOPT.filter(p => !region || p.region.includes(region.name) ||
    (region.id === "adygea" && p.region.includes("Адыгея"))).map(p => ({...p, type: "park"}));
  const rows = [...PLACES.filter(p => !region || p.region === region.id), ...parks,
    ...OSM_PLACES.filter(p => !region || p.region === region.id)];
  const seen = new Set(), regional = [], pending = [], duplicates = [];
  for (const row of rows) {
    const name = row.name?.trim().replace(/\s+/g, " ") || "Без названия";
    const p = {...row, name};
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng) ||
        Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) {
      pending.push(p);
      continue;
    }
    const key = JSON.stringify([p.type, name.toLocaleLowerCase("ru"), p.lat, p.lng]);
    if (seen.has(key)) duplicates.push(p);
    else {
      seen.add(key);
      regional.push(p);
    }
  }
  return {regional, pending, duplicates};
}

function catalogFor(region) {
  const key = region?.id || "";
  if (!regionCatalogs.has(key)) regionCatalogs.set(key, prepareCatalog(region));
  return regionCatalogs.get(key);
}

function territoryData(region, center) {
  // Для круга берём общий каталог, даже если его центр выбран через регион.
  const {regional, pending, duplicates} = catalogFor(center ? null : region);
  const radius = searchRadiusMeters();
  const within = p => center.distanceTo(new maplibregl.LngLat(p.lng, p.lat)) <= radius;
  const nearby = center ? regional.filter(within) : regional;
  const repeated = center ? duplicates.filter(within) : duplicates;
  const noSource = nearby.filter(p => !/^https?:\/\//i.test(p.source || ""));
  const unnamed = nearby.filter(p => /без названия/i.test(p.name));
  const audit = {
    duplicates: repeated.length, pending: pending.length, noSource: noSource.length, unnamed: unnamed.length,
    examples: [...new Set([...pending, ...noSource, ...unnamed].map(p => p.name))].slice(0, 4)
  };
  return {regional, nearby, pending, audit};
}

const isLodging = place => place.type === "hotel" || place.type === "base";
const radiusBenchmarks = new Map();

// Сравниваем круги одинаковой площади. Пустая выборка может означать пробел в каталоге.
function medianSupply(radiusKm) {
  if (radiusBenchmarks.has(radiusKm)) return radiusBenchmarks.get(radiusKm);
  const lodging = catalogFor(null).regional.filter(isLodging);
  const totals = [];
  for (const city of Object.values(CITIES).flat()) {
    const center = new maplibregl.LngLat(city.lng, city.lat);
    let total = 0;
    for (const p of lodging) {
      // Дешёвая отсечка по широте перед расчётом расстояния на сфере.
      if (Math.abs(city.lat - p.lat) * 110 > radiusKm) continue;
      if (center.distanceTo(new maplibregl.LngLat(p.lng, p.lat)) <= radiusKm * 1000) total++;
    }
    if (total) totals.push(total);
  }
  totals.sort((a, b) => a - b);
  const mid = Math.floor(totals.length / 2);
  const median = totals.length % 2 ? totals[mid] : (totals[mid - 1] + totals[mid]) / 2;
  radiusBenchmarks.set(radiusKm, median);
  return median;
}

const enteredFlows = new Map();
const cityKey = (region, city) => JSON.stringify([region.id, city.name]);

function annualFlow(region, city) {
  if (city) {
    return SETTLEMENT_DATA[region.id]?.[city.name]?.annualFlow
      ?? enteredFlows.get(cityKey(region, city));
  }
  const flow = region.estimates.find(e => e.role === "rosstat" && e.unit === "млн поездок")
    ?? region.estimates.find(e => e.role === "regional" && e.unit === "млн чел.");
  return flow && {...flow, count: Math.round(flow.value * 1e6), year: region.period};
}

function marketPotential(region, city, radiusKm, localSupply) {
  const flow = annualFlow(region, city);
  const median = radiusKm ? medianSupply(radiusKm) : null;
  const result = {
    flow, localSupply, radiusKm,
    traffic: flow ? [flow.prefix, number(city ? flow.count : flow.value), flow.unit, "·", flow.year].filter(Boolean).join(" ") : "Нет данных",
    benchmark: median ? number(median) : "—",
    perObject: flow && localSupply ? number(Math.round(flow.count / localSupply)) : "—",
    score: "Недостаточно данных",
  };
  if (!flow) return {...result, reason: city ? "Нет отдельной годовой оценки турпотока населённого пункта." : "Нет годовой оценки турпотока региона."};
  if (!localSupply || (radiusKm && !median))
    return {...result, reason: "Недостаточно данных о размещении. Пустой каталог не подтверждает отсутствие конкурентов."};

  const traffic = flow.count;
  const demand = traffic / (traffic + 2e6);
  const balance = traffic / (traffic + 2000 * localSupply);
  const competition = radiusKm ? (balance + median / (median + localSupply)) / 2 : balance;
  result.score = Math.round(100 * Math.sqrt(demand * competition));
  return result;
}

const metrics = [
  ["score","Потенциал из 100"], ["traffic","Годовой турпоток"],
  ["perObject","Турпоток на объект в зоне"],
  ["localSupply","Объекты размещения в выбранной зоне"], ["benchmark","Медиана для такого радиуса"],
  ["hotel","Отели и другие средства размещения"],
  ["base","Базы отдыха и кемпинги"], ["spring","Термальные источники"],
  ["park","Опорные точки ООПТ"], ["total","Всего точек после проверки"]
];

function makeTable(items, controls = false) {
  const table = document.createElement("table");
  const header = table.createTHead().insertRow();
  for (const title of ["Показатель", ...items.map(x => x.name)]) {
    const th = document.createElement("th");
    th.textContent = title;
    header.append(th);
  }
  const body = table.createTBody();
  for (const [key, label] of metrics) {
    const row = body.insertRow();
    row.insertCell().textContent = label;
    for (const item of items) row.insertCell().textContent = item[key];
  }
  if (controls) {
    const row = body.insertRow();
    row.insertCell();
    for (const item of items) {
      const button = document.createElement("button");
      button.textContent = "Убрать";
      button.setAttribute("aria-label", "Убрать · " + item.name);
      button.onclick = () => { assessments.delete(item.key); refreshComparison(); };
      row.insertCell().append(button);
    }
  }
  return table;
}

function renderAssessment(region, city, places, audit) {
  const counts = {hotel:0, base:0, spring:0, park:0};
  for (const p of places) counts[p.type]++;
  const radiusKm = city ? searchRadiusMeters() / 1000 : null;
  const market = region ? marketPotential(region, city, radiusKm, counts.hotel + counts.base) : null;
  const name = city ? city.name + " · " + region.name + " (" + radiusKm + " км)" : region?.name || "Все регионы";
  const quality = 'Исключено точных повторов в зоне — ' + audit.duplicates +
    '. Записей без допустимых координат ' + (region && !city ? 'во всём регионе' : 'во всей подборке') + ' — ' + audit.pending +
    '. Среди точек зоны без ссылки на источник — ' + audit.noSource + ', без названия — ' + audit.unnamed + '.';
  currentAssessment = {key: JSON.stringify([region?.id, city?.name, radiusKm]), name, region, city, ...counts,
    ...market,
    total: places.length, quality, examples: audit.examples};
  el("assessment-name").textContent = name;
  showPotential(currentAssessment);
  el("audit").textContent = quality;
  el("issues").textContent = audit.examples.length ? "Примеры для уточнения: " + audit.examples.join(", ") + "." : "";
  refreshComparison();
  return counts;
}

function showPotential(item) {
  const form = el("local-flow");
  form.hidden = !item.city || Boolean(item.flow && !item.flow.manual);
  if (!form.hidden && form.dataset.city !== cityKey(item.region, item.city)) {
    form.dataset.city = cityKey(item.region, item.city);
    el("visitors").value = item.flow?.count ?? "";
    el("flow-year").value = item.flow?.year ?? "";
  }
  const box = el("assessment-result");
  box.replaceChildren();
  if (!item.region) {
    box.textContent = "Выберите регион или населённый пункт для оценки.";
    return;
  }
  const score = document.createElement("strong");
  score.textContent = item.reason ? item.score : item.score + " / 100";
  box.append(score);
  function detail(text) {
    const line = document.createElement("div");
    line.textContent = text;
    box.append(line);
    return line;
  }
  if (item.reason) detail(item.reason);
  if (item.flow) {
    const scope = item.city ? item.city.name : "регион";
    detail("Турпоток (" + scope + ") — " + item.traffic + " · ").append(flowSource(item.flow));
    if (item.flow.note) detail(item.flow.note);
    detail("Отношение турпотока к числу объектов в зоне — " + item.perObject + ".");
  }
  detail("Объектов размещения в зоне — " + number(item.localSupply) +
    (item.city ? ". Медиана для такого радиуса — " + item.benchmark : "") + ".");
}

function flowSource(flow) {
  return flow.manual ? flow.who : reportLink(flow.who + " ↗", flow.url);
}

function editLocalFlow(flow) {
  const {region, city} = currentAssessment;
  const key = cityKey(region, city);
  if (flow) enteredFlows.set(key, flow);
  else enteredFlows.delete(key);
  delete document.getElementById("local-flow").dataset.city;
  // Одно значение турпотока для всех радиусов этого города, включая таблицу.
  for (const item of assessments.values()) {
    if (item.city && cityKey(item.region, item.city) === key) {
      delete item.reason;
      Object.assign(item, marketPotential(item.region, item.city, item.radiusKm, item.localSupply));
    }
  }
  const center = new maplibregl.LngLat(city.lng, city.lat);
  const {nearby, audit} = territoryData(region, center);
  renderAssessment(region, city, nearby, audit);
  renderTraffic(region, city);
}

document.getElementById("flow-year").max = new Date().getFullYear() - 1;
document.getElementById("local-flow").onsubmit = event => {
  event.preventDefault();
  editLocalFlow({
    count: el("visitors").valueAsNumber, year: el("flow-year").valueAsNumber,
    unit: "чел.", who: "Введено вручную", manual: true,
  });
};
document.getElementById("clear-flow").onclick = () => editLocalFlow(null);

function refreshComparison() {
  const items = [...assessments.values()];
  const x = currentAssessment;
  let note = "";
  if (!x.region) note = "Для добавления выберите территорию.";
  else if (assessments.has(x.key)) note = "Территория уже в таблице.";
  else if (items.length && Boolean(items[0].city) !== Boolean(x.city)) note = "Сравнивайте регионы между собой или населённые пункты между собой.";
  el("pin").disabled = Boolean(note);
  el("pin-note").textContent = note;
  el("report").disabled = !items.length && !x.region;
  el("report").textContent = items.length ? "Скачать отчёт по таблице" : "Скачать отчёт по территории";
  el("comparison").replaceChildren();
  if (items.length) el("comparison").append(makeTable(items, true));
}

document.getElementById("pin").onclick = () => {
  assessments.set(currentAssessment.key, currentAssessment);
  refreshComparison();
};

function reportLink(label, url) {
  const link = document.createElement("a");
  link.href = url;
  link.textContent = label;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

document.getElementById("report").onclick = () => {
  const items = assessments.size ? [...assessments.values()] : [currentAssessment];
  const doc = document.implementation.createHTMLDocument("Юглокус · Отчёт по территориям");
  doc.documentElement.lang = "ru";
  const meta = doc.createElement("meta");
  meta.charset = "utf-8";
  doc.head.prepend(meta);
  const style = doc.createElement("style");
  style.textContent = "body{font:16px/1.5 system-ui;color:#193e32;margin:4vw}table{border-collapse:collapse}td,th{padding:8px;border:1px solid #b9c8bd}a{color:#284e42}@media print{body{font-size:10pt}tr{break-inside:avoid}}";
  doc.head.append(style);
  function line(tag, value) {
    const node = doc.createElement(tag);
    node.textContent = value;
    doc.body.append(node);
    return node;
  }
  line("h1","Юглокус · Потенциал для открытия объекта размещения");
  line("p","Дата формирования — " + new Date().toLocaleDateString("ru-RU") + ". Все категории каталога включены независимо от слоёв карты.");
  doc.body.append(makeTable(items));
  line("h2","Методика");
  line("p",el("limits").textContent);
  for (const paragraph of el("method").querySelectorAll("p")) line("p",paragraph.textContent);
  for (const item of items) {
    line("h2",item.name);
    if (item.reason) line("p",item.reason);
    if (item.flow) line("p","Годовой турпоток — " + item.traffic + " · ").append(flowSource(item.flow));
    if (item.flow?.note) line("p",item.flow.note);
    line("p",item.quality);
    if (item.examples.length) line("p","Примеры для уточнения: " + item.examples.join(", "));
    if (item.city) continue;
    line("h3","Турпоток региона · " + item.region.period);
    for (const e of item.region.estimates) {
      line("p",number(e.value) + " " + e.unit + " · ").append(reportLink(e.who,e.url));
    }
    line("p",item.region.note);
  }
  line("p","Каталог включает выгрузки за 17–27 ноября 2026 года. ").append(reportLink("© OpenStreetMap contributors · ODbL","https://www.openstreetmap.org/copyright"));
  const url = URL.createObjectURL(new Blob(["<!doctype html>\n",doc.documentElement.outerHTML],{type:"text/html;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "Юглокус-отчёт.html";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};
