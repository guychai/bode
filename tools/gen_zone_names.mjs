#!/usr/bin/env node
// Writes lib/internal/intl/zones/*.js: how the languages call the times of places ("Pacific Daylight Time", "Pacific Time", "Ethiopia Time"), from the data of
// ICU in the Node.js that runs this script (see NOTICE for its license). A file has what ICU's bundles of one language say themselves, by their names (which bundle
// continues which is in parents.js, by gen_dates.mjs): { region, fallback: patterns, cities, names: by zones ("Europe/Paris") and by groups of zones with common
// names ("Europe_Central"), each { ls, ld, lg: long names for standard and summer time and for both, ss, sd, sg: short ones } }.
// It also writes places.js: the country and the groups of each zone.
// Usage: node tools/gen_zone_names.mjs
import { deflateRawSync } from "node:zlib";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { icuData, bundle } from "./icu_data.mjs";

const intl = new URL("../lib/internal/intl/", import.meta.url).pathname, out = `${intl}zones/`;
const { exe, table } = icuData(), read = (name, folder = "") => (table.has(`${folder}${name}.res`) ? bundle(exe, table.get(`${folder}${name}.res`), table.get(`${folder}pool.res`)) : {});
const isEmpty = (v) => Object.keys(v).length === 0, slashed = (id) => id.replaceAll(":", "/");
const load = (file) => { const shared = { exports: {} }; new Function("module", readFileSync(`${intl}${file}`, "utf8"))(shared); return shared.exports; };
const parentOf = new Map(Object.entries(load("parents.js")).flatMap(([parent, names]) => names.split(" ").map((name) => [name, parent])));

function names(name) {
  const b = read(name, "zone/"), all = {}, strings = b.zoneStrings ?? {}, parent = b["%%ALIAS"] === undefined ? b["%%Parent"] : `=${b["%%ALIAS"]}`;
  if (parent !== undefined && parentOf.get(name) !== parent) throw new Error(`${name} continues ${parent}, not ${parentOf.get(name)}`);
  if (strings.regionFormat !== undefined) all.region = strings.regionFormat;
  if (strings.fallbackFormat !== undefined) all.fallback = strings.fallbackFormat;
  for (const [key, v] of Object.entries(strings)) {
    if (typeof v !== "object") continue;
    const id = key.startsWith("meta:") ? key.slice(5) : slashed(key);
    for (const [kind, of] of Object.entries(v)) {
      const value = of === "∅∅∅" ? "" : of; // (no name, not even that of a bundle behind)
      if (kind === "ec") (all.cities ??= {})[id] = value;
      else if (/^[ls][sdg]$/.test(kind)) ((all.names ??= {})[id] ??= {})[kind] = value;
    }
  }
  return all;
}
const pack = (value) => { const bytes = Buffer.from(JSON.stringify(value)); return `'${bytes.length}:${deflateRawSync(bytes, { level: 9 }).toString("base64")}'`; };
const write = (file, value) => writeFileSync(`${intl}${file}`, `'use strict';\n// Written by tools/gen_zone_names.mjs from ICU ${process.versions.icu}. Do not edit.\nmodule.exports = ${value};\n`);
const languages = new Map(["root", ...load("shared.js").locales.split("|").map((line) => line.split(" ")[0])].map((l) => [l, {}]));
for (const key of table.keys()) {
  const name = /^zone\/(root|[a-z]{2,3}(?:_\w+)?)\.res$/.exec(key)?.[1], language = name?.split("_")[0];
  if (name === undefined || name === "res_index") continue;
  const all = names(name);
  if (isEmpty(all)) continue;
  if (!languages.has(language)) languages.set(language, {});
  languages.get(language)[name] = all;
}
// A language in a script and a region that has no bundle here, though the region has one for another script: ICU takes that where the script is not the usual one of the region (Serbian in Cyrillic letters in Montenegro).
for (const key of table.keys()) {
  const [, language, script, region] = /^([a-z]{2,3})_([A-Z][a-z]{3})_(\w+)\.res$/.exec(key) ?? [], other = read(`${language}_${region}`, "zone/")["%%ALIAS"];
  if (language === undefined || table.has(`zone/${key}`) || other === undefined || other.split("_")[1] === script) continue;
  const nameIn = (tag) => new Intl.DateTimeFormat(tag, { timeZone: "America/Halifax", timeZoneName: "long" }).formatToParts(0).at(-1).value;
  if (nameIn(key.slice(0, -4).replaceAll("_", "-")) !== nameIn(`${language}-${region}`) || nameIn(`${language}-${script}`) === nameIn(`${language}-${region}`)) continue;
  const all = { cities: {}, names: {} };
  for (const name of [`${language}_${other.split("_")[1]}`, other]) {
    const own = names(name);
    for (const kind of ["region", "fallback"]) if (own[kind] !== undefined) all[kind] = own[kind];
    Object.assign(all.cities, own.cities);
    for (const [id, v] of Object.entries(own.names ?? {})) all.names[id] = { ...all.names[id], ...v };
  }
  console.log(`${key.slice(0, -4)} has the names of ${other}`);
  languages.get(language)[key.slice(0, -4)] = all;
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const [language, all] of languages) write(`zones/${language}.js`, isEmpty(all) ? "{}" : pack(all));

// ---- places: { zones: { zone: [country, 1 if its name stands for the zone, group, or [group, from, to] for each of several, in minutes] }, golden: { group: { region: zone } },
// others: the names of ICU for zones that bode calls otherwise }

const meta = read("metaZones"), info = read("zoneinfo64"), types = read("timezoneTypes"), aliases = types.typeAlias.timezone;
const canonical = (id) => { const key = id.replaceAll("/", ":"); return aliases[key] ?? id; };
const regions = new Map(info.Names.map((id, i) => [id, info.Regions[i]])), zones = {}, others = {}, perCountry = new Map();
for (const [id, region] of regions) if (region !== "001" && canonical(id) === id && types.typeMap.timezone[id.replaceAll("/", ":")] !== undefined) perCountry.set(region, [...(perCountry.get(region) ?? []), id]);
const minutes = (text) => Date.parse(`${text.replace(" ", "T")}Z`) / 6e4;
for (const id of new Set([...regions.keys()].map(canonical))) {
  if (types.typeMap.timezone[id.replaceAll("/", ":")] === undefined) continue;
  const country = regions.get(id) ?? "001", groups = meta.metazoneInfo[id.replaceAll("/", ":")];
  const only = perCountry.get(country)?.length === 1 || meta.primaryZones[country] === id;
  zones[id] = [country === "001" ? "" : country, only ? 1 : 0, ...(groups === undefined ? [] : groups.length === 1 && groups[0].length === 1 ? groups[0] : groups.map(([group, from, to]) => (from === undefined ? [group] : [group, minutes(from), minutes(to)])))];
}
for (const name of [...Intl.supportedValuesOf("timeZone"), "UTC"]) if (canonical(name) !== name) others[name] = canonical(name);
write("places.js", pack({ zones, golden: meta.mapTimezones, others }));
