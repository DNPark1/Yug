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

function territoryData(region, center) {
  const key = region?.id || "";
  if (!regionCatalogs.has(key)) regionCatalogs.set(key, prepareCatalog(region));
  const {regional, pending, duplicates} = regionCatalogs.get(key);
  const within = p => center.distanceTo(new maplibregl.LngLat(p.lng, p.lat)) <= CITY_RADIUS_METERS;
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

const metrics = [
  ["score","Индекс из 100"], ["hotel","Отели и другие средства размещения"],
  ["base","Базы отдыха и кемпинги"], ["spring","Термальные источники"],
  ["park","Опорные точки ООПТ"], ["depth","Баллы за размещение (до 60)"],
  ["mix","Баллы за разнообразие (до 40)"], ["total","Всего точек после проверки"]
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
  const types = ["hotel","base","spring"].filter(k => counts[k]).length;
  const depth = Math.min(60, 3 * (counts.hotel + counts.base));
  const mix = 40 * types / 3;
  const name = city ? city.name + " · " + region.name + " (" + CITY_RADIUS_METERS / 1000 + " км)" : region?.name || "Все регионы";
  const quality = 'Исключено точных повторов в зоне — ' + audit.duplicates +
    '. Записей без допустимых координат ' + (region ? 'во всём регионе' : 'во всей подборке') + ' — ' + audit.pending +
    '. Среди точек зоны без ссылки на источник — ' + audit.noSource + ', без названия — ' + audit.unnamed + '.';
  currentAssessment = {key: JSON.stringify([region?.id, city?.name]), name, region, city, ...counts,
    score: types ? Math.round(depth + mix) : "Недостаточно данных", depth, mix: mix.toLocaleString("ru-RU",{maximumFractionDigits:1}),
    total: places.length, quality, examples: audit.examples};
  el("assessment-name").textContent = name;
  el("assessment-result").textContent = region ? (types ? currentAssessment.score + " / 100" : currentAssessment.score) +
    " · объектов размещения — " + (counts.hotel + counts.base) + " · типов инфраструктуры — " + types + " из 3" :
    "Выберите регион или населённый пункт для оценки.";
  el("audit").textContent = quality;
  el("issues").textContent = audit.examples.length ? "Примеры для уточнения: " + audit.examples.join(", ") + "." : "";
  refreshComparison();
}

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
  line("h1","Юглокус · Оценка территорий");
  line("p","Дата формирования — " + new Date().toLocaleDateString("ru-RU") + ". Все категории каталога включены независимо от слоёв карты.");
  doc.body.append(makeTable(items));
  line("h2","Методика");
  line("p",el("method").textContent);
  for (const item of items) {
    line("h2",item.name);
    line("p",item.quality);
    if (item.examples.length) line("p","Примеры для уточнения: " + item.examples.join(", "));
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
