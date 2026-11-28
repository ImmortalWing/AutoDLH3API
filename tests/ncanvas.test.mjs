// 节点画布（web/js/nc-*.js + ncanvas.js，按角色分文件）纯逻辑单元测试。
// 运行：node --test tests/
// 用 vm 沙箱按 web.go jsOrder 的注入顺序加载画布各文件（桩掉 window/document/localStorage），
// 只测与 DOM 无关的组装/规范化逻辑。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const JS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "web", "js");
// 与 web.go jsOrder 中的节点画布段保持一致（nc-nodes 顶层常量被 nc-drawer 顶层求值引用，顺序不能颠倒）
const NC_FILES = ["nc-core.js", "nc-nodes.js", "nc-node-api.js", "nc-drawer.js", "ncanvas.js"];
const SRC_CODE = NC_FILES.map(f => readFileSync(join(JS_DIR, f), "utf8")).join("\n;\n");

// 加载节点画布全部文件，返回沙箱内暴露的测试接口
// opts.brokenStorage: 模拟 WebView2 SetHtml 不透明源——访问 localStorage 即抛 SecurityError
//（画布 UI 状态已改走 settings.json 的 cv 袋（CV_STATE/cvStateSet 桩），本用例退化为
//  验证画布加载完全不触碰 localStorage）
function loadCanvas(opts = {}) {
  const storage = opts.brokenStorage
    ? { getItem: () => { throw new Error("SecurityError: opaque origin"); }, setItem: () => { throw new Error("SecurityError: opaque origin"); } }
    : { getItem: () => null, setItem: () => {} };
  const sandbox = {
    window: { addEventListener: () => {} },
    document: { addEventListener: () => {}, querySelectorAll: () => [], getElementById: () => null },
    localStorage: storage,
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    console, setTimeout, clearTimeout, queueMicrotask, Date, Math, JSON, Promise,
    // 媒体节点绑定的是生成页参考列表（gen.js 全局）；$ 在 ncResolveRef 图片槽位分支里探测 fixPos 开关
    images: [], audios: [], videos: [], $: () => null,
    // gen.js 的参考文件内容哈希（测试用简化实现，同内容必同哈希）
    refHash: f => {
      if (f._h) return f._h;
      let h = 0;
      const s = f.dataUrl || "";
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
      f._h = "h" + h.toString(36) + "." + s.length.toString(36);
      return f._h;
    },
    // util.js 的画布 UI 状态键值袋（settings.json 的 cv 字段）
    CV_STATE: {}, cvStateSet: (k, v) => { sandbox.CV_STATE[k] = String(v); },
  };
  vm.createContext(sandbox);
  // const/let 在沙箱里不挂到全局对象，尾部追加导出语句把它们取出来
  vm.runInContext(SRC_CODE + `
;globalThis.__t = {
  NC_TYPES, NC_PORTS, NC_MERGER_ACCEPT, NC_PORT_NAMES,
  ncNormalize, ncSerialize, ncNodeText, ncPortText, ncBuildPrompt, ncMerger,
  ncAccepts, ncNodeTypeOfMod, NC_MOD_LABEL, ncMediaEntry, ncApiLinkedMedia, ncResolveRef,
  getImages: () => images, getAudios: () => audios, getVideos: () => videos,
  getNC: () => NC, setNC: d => { NC = d; },
  getList: () => NC_LIST, setList: (l, id) => { NC_LIST = l; ncActiveId = id; NC = l.find(e => e.id === id).data; },
  ncAddNode, ncLinkId,
};`, sandbox);
  return sandbox.__t;
}

let T;
test.beforeEach(() => { T = loadCanvas(); });

// 快捷造节点/连线
function mkNode(type, text, extra = {}) {
  return { id: extra.id || "n_" + type + "_" + Math.random().toString(36).slice(2, 7), seq: 0, type, x: 0, y: 0, text: text || "", ref: 0, ...extra };
}
function mkLink(from, to, port) { return { id: "l" + Math.random().toString(36).slice(2, 8), from, to, port }; }

// ---------- ncNormalize：数据规范化 / 旧版迁移 ----------

test("模块加载: localStorage 完全不可用（WebView2 不透明源）时画布照常工作", () => {
  // 画布 UI 状态持久化走 settings.json 的 cv 袋，不再触碰 localStorage；
  // 本用例确认 localStorage 抛错环境下整套画布文件加载与组装逻辑不受影响
  const S = loadCanvas({ brokenStorage: true });
  const n = mkNode("subject", "主体", { id: "s1" });
  S.setNC({ pan: { x: 0, y: 0 }, zoom: 1, nodes: [n], links: [] });
  assert.equal(S.ncNodeText(n), "主体");
});

test("ncNormalize: 非法输入返回 null", () => {
  assert.equal(T.ncNormalize(null), null);
  assert.equal(T.ncNormalize({}), null);
  assert.equal(T.ncNormalize({ nodes: "x" }), null);
});

test("ncNormalize: 未知节点类型被过滤，悬空连线被丢弃", () => {
  const d = T.ncNormalize({
    nodes: [mkNode("subject", "a", { id: "s1" }), { id: "bad", type: "ghost", x: 0, y: 0 }],
    links: [mkLink("s1", "bad", "subject"), mkLink("bad", "s1", "subject")],
  });
  assert.equal(d.nodes.length, 1);
  assert.equal(d.links.length, 0);
});

test("ncNormalize: zoom 越界收敛到 0.35~1.75，pan 非法回原点", () => {
  const d = T.ncNormalize({ nodes: [], zoom: 99, pan: { x: "a", y: 1 } });
  assert.equal(d.zoom, 1.75);
  assert.equal(d.pan.x, 0);   // vm 沙箱对象跨域，deepEqual 会因原型不同误判，逐字段比
  assert.equal(d.pan.y, 0);
  assert.equal(T.ncNormalize({ nodes: [], zoom: 0.01 }).zoom, 0.35);
});

test("ncNormalize: 旧版人物节点 fields 并入文本（原有文本保留在后）", () => {
  const d = T.ncNormalize({ nodes: [mkNode("character", "身份声明", { id: "c1", fields: { traits: "黑发", outfit: "白裙", pose: "", junk: "忽略" } })] });
  const text = d.nodes[0].text;
  assert.ok(text.includes("人物特征：黑发"));
  assert.ok(text.includes("服装：白裙"));
  assert.ok(!text.includes("姿势"));           // 空字段不进文本
  assert.ok(text.endsWith("身份声明"));
  assert.equal(d.nodes[0].fields, undefined);  // 迁移后 fields 不保留
});

// ---------- ncNodeText：链式聚合 ----------

test("ncNodeText: 无输入端口的节点只返回自己的文本", () => {
  const n = mkNode("traits", "黑发");
  T.setNC({ pan: { x: 0, y: 0 }, zoom: 1, nodes: [n], links: [] });
  assert.equal(T.ncNodeText(n), "黑发");
});

test("ncNodeText: 人物节点聚合左侧输入链（自己在前，输入在后）", () => {
  const traits = mkNode("traits", "黑发", { id: "t1" });
  const outfit = mkNode("outfit", "白裙", { id: "o1" });
  const cha = mkNode("character", "身份", { id: "c1" });
  T.setNC({ pan: { x: 0, y: 0 }, zoom: 1, nodes: [traits, outfit, cha], links: [mkLink("t1", "c1", "in"), mkLink("o1", "c1", "in")] });
  assert.equal(T.ncNodeText(cha), "身份\n黑发\n白裙");
});

test("ncNodeText: 环形连线不死循环（seen 去重）", () => {
  const a = mkNode("character", "A", { id: "a" });
  const b = mkNode("subject", "B", { id: "b" });
  T.setNC({ pan: { x: 0, y: 0 }, zoom: 1, nodes: [a, b], links: [mkLink("a", "b", "in"), mkLink("b", "a", "in")] });
  assert.equal(T.ncNodeText(a), "A\nB");
});

// ---------- ncPortText / ncBuildPrompt：合并器端口拼接（.map 下标误传回归） ----------

// 场景：合并器一个端口连多条线——复现 seen.has is not a function 的现场
function setupMultiLinkCanvas() {
  const s1 = mkNode("subject", "主体一", { id: "s1" });
  const s2 = mkNode("subject", "主体二", { id: "s2" });
  const c1 = mkNode("character", "人物一", { id: "c1" });
  const sm = mkNode("summary", "目标", { id: "sm" });
  const m = mkNode("merger", "", { id: "m" });
  const o = mkNode("output", "", { id: "o" });
  T.setNC({
    pan: { x: 0, y: 0 }, zoom: 1,
    nodes: [s1, s2, c1, sm, m, o],
    links: [mkLink("m", "o", "out"), mkLink("s1", "m", "subject"), mkLink("s2", "m", "subject"), mkLink("c1", "m", "subject"), mkLink("sm", "m", "summary")],
  });
}

test("ncPortText: 同一端口多条连线按顺序拼接（回归：map 下标误传 seen）", () => {
  setupMultiLinkCanvas();
  assert.equal(T.ncPortText("subject"), "主体一\n主体二\n人物一");
  assert.equal(T.ncPortText("summary"), "目标");
  assert.equal(T.ncPortText("sound"), "");
});

test("ncBuildPrompt: 按官方结构顺序组装，空段落省略", () => {
  setupMultiLinkCanvas();
  assert.equal(T.ncBuildPrompt(),
    "subject_definitions:\n主体一\n主体二\n人物一\n\nsummary:\n目标");
});

test("ncBuildPrompt: 保留分析/细节/声音/附加各归各位", () => {
  const m = mkNode("merger", "", { id: "m" });
  const o = mkNode("output", "", { id: "o" });
  const rt = mkNode("retention", "保留X", { id: "rt" });
  const sc = mkNode("scene", "场景Y", { id: "sc" });
  const sd = mkNode("sound", "声音Z", { id: "sd" });
  const ot = mkNode("other", "附加W", { id: "ot" });
  T.setNC({
    pan: { x: 0, y: 0 }, zoom: 1,
    nodes: [m, o, rt, sc, sd, ot],
    links: [mkLink("m", "o", "out"), mkLink("rt", "m", "retention"), mkLink("sc", "m", "detail"), mkLink("sd", "m", "sound"), mkLink("ot", "m", "other")],
  });
  assert.equal(T.ncBuildPrompt(),
    "retention_analysis:\n保留X\n\ndetailed_description:\n场景Y\n\n声音Z\n\n附加W");
});

test("ncMerger: 优先取连到输出节点的合并器，否则取第一个", () => {
  const m1 = mkNode("merger", "", { id: "m1" });
  const m2 = mkNode("merger", "", { id: "m2" });
  const o = mkNode("output", "", { id: "o" });
  T.setNC({ pan: { x: 0, y: 0 }, zoom: 1, nodes: [m1, m2, o], links: [mkLink("m2", "o", "out")] });
  assert.equal(T.ncMerger().id, "m2");
  T.setNC({ pan: { x: 0, y: 0 }, zoom: 1, nodes: [m1, m2, o], links: [] });
  assert.equal(T.ncMerger().id, "m1");
});

// ---------- ncAccepts：端口类型校验 ----------

test("ncAccepts: 合并器 subject 口放宽，其余端口按类型匹配", () => {
  const m = mkNode("merger", "", { id: "m" });
  assert.ok(T.ncAccepts(m, "subject", "subject"));
  assert.ok(T.ncAccepts(m, "subject", "character"));
  assert.ok(T.ncAccepts(m, "subject", "charpart"));
  assert.ok(!T.ncAccepts(m, "subject", "sound"));
  assert.ok(T.ncAccepts(m, "sound", "sound"));
  assert.ok(!T.ncAccepts(m, "sound", "subject"));
});

test("ncAccepts: 输出节点只收合并器 out，聚合节点只收声明的输入类型", () => {
  const o = mkNode("output", "", { id: "o" });
  assert.ok(T.ncAccepts(o, "out", "out"));
  assert.ok(!T.ncAccepts(o, "out", "subject"));
  const c = mkNode("character", "", { id: "c" });
  assert.ok(T.ncAccepts(c, "in", "charpart"));
  assert.ok(!T.ncAccepts(c, "in", "subject"));
  const t = mkNode("traits", "", { id: "t" });
  assert.ok(!T.ncAccepts(t, "in", "charpart"));   // 无 accept 的节点不收线
});

test("ncAccepts: API 节点的媒体口只收同类媒体节点，参数口规则不变", () => {
  const a = mkNode("api", "", { id: "a" });
  assert.ok(T.ncAccepts(a, "img", "img"));
  assert.ok(T.ncAccepts(a, "aud", "aud"));
  assert.ok(T.ncAccepts(a, "vid", "vid"));
  assert.ok(!T.ncAccepts(a, "img", "aud"));      // 媒体口不跨类
  assert.ok(!T.ncAccepts(a, "img", "subject"));  // 不收文本节点
  assert.ok(!T.ncAccepts(a, "out", "img"));      // 提示词口仍只收合并器
  assert.ok(T.ncAccepts(a, "dur", "param"));
  assert.ok(T.ncAccepts(a, "res", "param"));
  assert.ok(T.ncAccepts(a, "seed", "param"));    // seed 口也走参数节点
  assert.ok(!T.ncAccepts(a, "seed", "img"));
  assert.ok(!T.ncAccepts(a, "dur", "img"));
  const r = mkNode("refimg", "", { id: "r" });
  assert.ok(!T.ncAccepts(r, "in", "img"));       // 媒体节点自身不收线
});

// ---------- 内容哈希绑定（ncResolveRef / ncMediaEntry 的 refh 优先、序号回落） ----------

test("ncMediaEntry: refh 哈希绑定在列表重排后仍命中同一文件", () => {
  T.getAudios().push({ name: "a.mp3", dataUrl: "data:audio/mpeg;base64,x" }, { name: "b.wav", dataUrl: "data:audio/wav;base64,yy" });
  const n = mkNode("refaud", "", { id: "r1", ref: 2 });
  assert.equal(T.ncMediaEntry(n).name, "b.wav");
  assert.ok(n.refh);   // 序号回落命中后已升级为哈希绑定
  // 模拟列表重排/前插：原第 2 项变成第 3 项，序号绑定会漂，哈希不会
  T.getAudios().unshift({ name: "c.mp3", dataUrl: "data:audio/mpeg;base64,zzz" });
  assert.equal(T.ncMediaEntry(n).name, "b.wav");
});

test("ncMediaEntry: refh 与 ref 都没有时未绑定；refh 找不到时按 ref 序号回落", () => {
  T.getAudios().push({ name: "a.mp3", dataUrl: "data:audio/mpeg;base64,x" });
  assert.equal(T.ncMediaEntry(mkNode("refaud", "", { ref: 0 })), null);
  // 旧画布迁移前：refh 指向不在列表里的内容，ref=1 仍能兜底
  assert.equal(T.ncMediaEntry(mkNode("refaud", "", { ref: 1, refh: "hnotfound.0" })).name, "a.mp3");
});

test("ncNormalize: refh 字段透传，非法值归一为字符串", () => {
  const d = T.ncNormalize({ nodes: [mkNode("refimg", "", { id: "r", ref: 1, refh: "habc.1" }), { id: "x", type: "refaud", x: 0, y: 0, refh: 42 }] });
  assert.equal(d.nodes[0].refh, "habc.1");
  assert.equal(d.nodes[1].refh, "");
});

// ---------- 媒体输入节点：绑定与连线收集 ----------

test("ncMediaEntry: 按编号取生成页参考列表项，未绑定/越界返回 null", () => {
  T.getAudios().push({ name: "a.mp3", dataUrl: "data:audio/mpeg;base64,x" }, { name: "b.wav", dataUrl: "data:audio/wav;base64,y" });
  const n = mkNode("refaud", "", { id: "r1", ref: 2 });
  assert.equal(T.ncMediaEntry(n).name, "b.wav");
  assert.equal(T.ncMediaEntry(mkNode("refaud", "", { ref: 0 })), null);
  assert.equal(T.ncMediaEntry(mkNode("refaud", "", { ref: 9 })), null);   // 绑定项已被删除
});

test("ncApiLinkedMedia: 按连线顺序收集已绑定的媒体项，未连线/全未绑定返回 null", () => {
  T.getVideos().push({ name: "v1.mp4", dataUrl: "data:video/mp4;base64,a", dur: 5 }, { name: "v2.mp4", dataUrl: "data:video/mp4;base64,b", dur: 8 });
  const api = mkNode("api", "", { id: "api" });
  const r1 = mkNode("refvid", "", { id: "r1", ref: 1 });
  const r2 = mkNode("refvid", "", { id: "r2", ref: 2 });
  const r0 = mkNode("refvid", "", { id: "r0", ref: 0 });   // 未绑定的媒体节点
  const wrong = mkNode("refaud", "", { id: "w", ref: 1 }); // 类型不符的连线（正常拖线进不来，防脏数据）
  T.setNC({
    pan: { x: 0, y: 0 }, zoom: 1,
    nodes: [api, r1, r2, r0, wrong],
    links: [mkLink("r2", "api", "vid"), mkLink("r1", "api", "vid"), mkLink("r0", "api", "vid"), mkLink("w", "api", "vid")],
  });
  assert.deepEqual(T.ncApiLinkedMedia(api, "vid").map(f => f.name), ["v2.mp4", "v1.mp4"]);   // 连线顺序
  assert.equal(T.ncApiLinkedMedia(api, "aud"), null);   // 该类没连线 → 调用方沿用生成页整份列表
  T.setNC({ pan: { x: 0, y: 0 }, zoom: 1, nodes: [api, r0], links: [mkLink("r0", "api", "vid")] });
  assert.equal(T.ncApiLinkedMedia(api, "vid"), null);   // 连了但都没绑定 → 同样回退整份列表
});

// ---------- module 键映射（预设 → 节点类型） ----------

test("ncNodeTypeOfMod: 旧模块预设键映射到节点类型，节点类型直通，枢纽/未知返回空", () => {
  assert.equal(T.ncNodeTypeOfMod("subject_definitions"), "subject");
  assert.equal(T.ncNodeTypeOfMod("var_outfit"), "outfit");
  assert.equal(T.ncNodeTypeOfMod("soundscape"), "sound");
  assert.equal(T.ncNodeTypeOfMod("scene"), "scene");
  assert.equal(T.ncNodeTypeOfMod("merger"), "");
  assert.equal(T.ncNodeTypeOfMod("output"), "");
  assert.equal(T.ncNodeTypeOfMod("nonsense"), "");
  assert.equal(T.NC_MOD_LABEL("subject_definitions"), "主体定义");
});

// ---------- 序列化往返 ----------

test("ncSerialize → ncNormalize 往返保持节点与连线", () => {
  setupMultiLinkCanvas();
  T.setList([{ id: "cv1", name: "画布 1", data: T.getNC() }], "cv1");
  const saved = JSON.parse(T.ncSerialize());
  assert.equal(saved.v, 2);
  const back = T.ncNormalize(saved.canvases[0].data);
  assert.equal(back.nodes.length, 6);
  assert.equal(back.links.length, 5);
  assert.deepEqual(back.links.map(l => l.port), ["out", "subject", "subject", "subject", "summary"]);
});
