// 一次性迁移：把 presets.json 里各预设的提示词拆分为模块预设，合并写入 modpresets.json
// 拆分规则：按官方结构段头（subject_definitions/summary/retention_analysis/detailed_description/
// overall_soundscape/non_diegetic_music）逐段拆；detailed_description 内的 "Camera: …" 行拆为镜头动作；
// 无段头的自由文本按首个 [Shot/[镜头 标记切分为 主体定义 + 细节描述
const fs = require("fs");

const HEADERS = ["subject_definitions", "summary", "retention_analysis", "detailed_description",
  "overall_soundscape", "non_diegetic_music", "camera_action"];

function headerOf(line) {
  const t = line.trim();
  const m = t.match(/^([a-zA-Z_]+)\s*[:：]?\s*$/);
  return m && HEADERS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : null;
}

function splitPrompt(prompt) {
  const mods = {};
  if (!prompt || !prompt.trim()) return mods;
  const lines = prompt.replace(/\r\n/g, "\n").split("\n");
  const buf = {}, pre = [];
  let cur = null;
  for (const line of lines) {
    const h = headerOf(line);
    if (h) { cur = h; buf[cur] = buf[cur] || []; continue; }
    if (cur) buf[cur].push(line); else pre.push(line);
  }
  const text = k => (buf[k] || []).join("\n").trim();
  if (text("subject_definitions")) mods.subject_definitions = text("subject_definitions");
  if (text("summary")) mods.summary = text("summary");
  if (text("retention_analysis")) mods.retention_analysis = text("retention_analysis");
  // detailed_description 里的 "Camera: …" 行 → 镜头动作
  let det = text("detailed_description");
  const camLines = [];
  if (det) {
    const out = [];
    for (const line of det.split("\n")) {
      const m = line.trim().match(/^Camera[:：]\s*(.+)$/i);
      if (m) camLines.push(m[1]); else out.push(line);
    }
    det = out.join("\n").trim();
  }
  if (camLines.length) mods.camera_action = camLines.join("\n");
  if (det) mods.detailed_description = det;
  // 声音与配乐：保留两段结构头
  const snd1 = text("overall_soundscape"), snd2 = text("non_diegetic_music");
  if (snd1 || snd2) {
    let s = "";
    if (snd1) s += "overall_soundscape:\n" + snd1;
    if (snd2) s += (s ? "\n\n" : "") + "non_diegetic_music:\n" + snd2;
    mods.soundscape = s;
  }
  // 段头前的自由文本
  const free = pre.join("\n").trim();
  if (free) {
    if (Object.keys(mods).length) {
      mods.subject_definitions = (free + "\n\n" + (mods.subject_definitions || "")).trim();
    } else {
      const m = free.match(/\n(?=\[(?:Shot|镜头)\d)/i);
      if (m) {
        mods.subject_definitions = free.slice(0, m.index).trim();
        mods.detailed_description = free.slice(m.index + 1).trim();
      } else if (/^\s*\[(?:Shot|镜头)\d/i.test(free)) {
        mods.detailed_description = free;
      } else {
        mods.subject_definitions = free;
      }
    }
  }
  return mods;
}

const presets = JSON.parse(fs.readFileSync("presets.json", "utf8")).presets || [];
let existing = [];
try { existing = JSON.parse(fs.readFileSync("modpresets.json", "utf8")).entries || []; } catch (e) {}

const have = new Set(existing.map(e => e.module + "\n" + e.name));
const added = [], skipped = [];
const nameCount = {};
for (const p of presets) {
  const mods = splitPrompt(p.prompt);
  const keys = Object.keys(mods);
  if (!keys.length) { skipped.push(p.name + "（提示词为空）"); continue; }
  let name = p.name;
  nameCount[name] = (nameCount[name] || 0) + 1;
  if (nameCount[name] > 1) name = `${name} #${nameCount[name]}`;
  for (const k of keys) {
    if (have.has(k + "\n" + name)) { skipped.push(`${name}·${k}（已存在）`); continue; }
    have.add(k + "\n" + name);
    existing.push({ module: k, name, content: mods[k], created_at: p.created_at || "" });
    added.push(`${name} · ${k}`);
  }
}

fs.writeFileSync("modpresets.json",
  JSON.stringify({ entries: existing }, null, 2) + "\n");
console.log(`共 ${presets.length} 个预设，拆分新增 ${added.length} 条模块预设：`);
added.forEach(a => console.log("  + " + a));
if (skipped.length) { console.log("跳过："); skipped.forEach(s => console.log("  - " + s)); }
