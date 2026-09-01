// 一次性改写：把非人物场景预设（产品/美食/宠物/开箱/雪山空镜）替换为人物提示词。
// 通用镜头动作与声音预设保留；其余按原名删除后以人物版重建（内容与命名同步更新）
const fs = require("fs");

const path = "modpresets.json";
const data = JSON.parse(fs.readFileSync(path, "utf8"));
let entries = data.entries || [];

// 1) 删除旧的非人物条目
const REMOVE = [
  ["subject_definitions", "产品展示·瓶身全保留"],
  ["summary", "产品展示·黑背景旋转"],
  ["retention_analysis", "产品瓶身·全保留"],
  ["detailed_description", "产品展示·光影扫过旋转"],
  ["subject_definitions", "美食场景·器具道具全保留"],
  ["summary", "美食制作·手冲咖啡"],
  ["retention_analysis", "厨房道具·全保留"],
  ["detailed_description", "手冲咖啡·分步特写"],
  ["summary", "宠物·柯基草地慢动作"],
  ["retention_analysis", "宠物毛色·全保留"],
  ["detailed_description", "柯基奔跑·升格慢动作"],
  ["subject_definitions", "开箱·手机产品全保留"],
  ["summary", "科技开箱·手机"],
  ["retention_analysis", "开箱产品·全保留"],
  ["detailed_description", "手机开箱·两镜头"],
  ["summary", "风景空镜·雪山日出"],
  ["detailed_description", "雪山日出·大远景升镜"],
];
const rmKey = new Set(REMOVE.map(([m, n]) => m + "\n" + n));
const before = entries.length;
entries = entries.filter(e => !rmKey.has(e.module + "\n" + e.name));
const removed = before - entries.length;

// 2) 追加人物版条目
const ADD = [
  // ---- 产品展示：模特持瓶 ----
  { module: "subject_definitions", name: "产品展示·模特持瓶", content:
`<Subject 1> 是 <Picture 1> 中的人物身份参考；保持面部、妆容与低盘发完全一致。
<Picture 2> 是手持产品参考：香水瓶的瓶身几何、玻璃材质、液体颜色与 logo 刻印全程保持不变，文字不变形。` },
  { module: "summary", name: "产品展示·模特持瓶", content:
`[reference generation] <Subject 1> 身着黑色礼服在纯黑背景中手持香水瓶缓慢展示，光影依次扫过瓶身与她的肩线。` },
  { module: "retention_analysis", name: "持瓶模特·人与产品全保留", content:
`<Subject 1> (appears in [Shot 1]): fully_preserved - 面部、妆容、黑色礼服轮廓
<Picture 2> (产品): fully_preserved - 瓶身几何、液体颜色与液位、logo 刻印
灯光: weak_reference - 仅参考光斑移动节奏` },
  { module: "detailed_description", name: "产品展示·模特持瓶光影", content:
`高端商业广告质感，纯黑背景，单光源。
[Shot 1] 00:00.000，<Subject 1> 侧身站立，指尖托瓶置于腰前，一道柔光扫过瓶身与她的肩线。
00:04.000，她将瓶身缓缓转向镜头，标签面正对镜头停留一瞬，微笑浅淡，耳坠轻晃。
Camera: Arc Shot + small amplitude + slow speed` },

  // ---- 美食：人物下厨 ----
  { module: "subject_definitions", name: "美食场景·人物与器具", content:
`<Subject 1> 是 <Picture 1> 中的人物身份参考；保持面部、束起的发髻与米色围裙完全一致。
器具与台面保持不变：手冲壶、滤杯、木纹台面布置与背景色调。` },
  { module: "summary", name: "美食制作·人物手冲", content:
`[reference generation] <Subject 1> 在暖光厨房中专注地手冲咖啡，磨豆、注水一气呵成，生活感十足。` },
  { module: "retention_analysis", name: "厨房人物·围裙器具锁定", content:
`<Subject 1> (appears in [Shot 1]): fully_preserved - 面部、发髻、米色围裙
器具与台面: fully_preserved - 手冲壶、滤杯、木纹台面与背景色调
手部动作: weak_reference - 仅参考操作节奏` },
  { module: "detailed_description", name: "手冲咖啡·人物分步", content:
`温暖生活流质感，侧逆光，浅景深。
[Shot 1] 00:00.000，<Subject 1> 低头磨豆，发髻旁的碎发被热气轻轻吹起。
00:04.000，她执细嘴壶画圈注水，眼神专注，蒸汽在逆光中上升，侧脸被暖光勾勒。
Camera: Push In + small amplitude + slow speed` },

  // ---- 宠物：人物牵柯基 ----
  { module: "summary", name: "宠物·人物牵柯基奔跑", content:
`[reference generation] <Subject 1> 牵着柯基在阳光草地上朝镜头奔跑，裙摆与长发飞扬，慢动作呈现。` },
  { module: "retention_analysis", name: "人物与柯基·全保留", content:
`<Subject 1> (appears in [Shot 1]): fully_preserved - 面部、长发、白色连衣裙
柯基: fully_preserved - 毛色分布、体型比例、耳型
草地环境: fully_preserved - 光照方向与绿色调` },
  { module: "detailed_description", name: "牵柯基奔跑·升格", content:
`清新户外质感，午后侧光，高帧率升格。
[Shot 1] 00:00.000，<Subject 1> 牵着牵引绳与柯基一同朝镜头奔跑，白色裙摆与长发飞扬，柯基短腿腾空、耳朵拍打。
00:03.000，柯基跃过水洼，她低头笑出声，水花在逆光中呈弧线溅起。
Camera: 跟拍 + medium amplitude + slow speed` },

  // ---- 开箱：人物开箱 ----
  { module: "subject_definitions", name: "开箱·人物与手机", content:
`<Subject 1> 是 <Picture 1> 中的人物身份参考；保持面部、红唇与黑色高领衫完全一致。
<Subject 2> is the phone shown in <Picture 2>; preserve its body color, camera module layout and frame finish exactly。` },
  { module: "summary", name: "科技开箱·人物", content:
`[reference generation] <Subject 1> 以极简风格开箱 <Subject 2>：掀盖、揭膜、举机对向镜头，动作干净利落。` },
  { module: "retention_analysis", name: "开箱人物·服装手机锁定", content:
`<Subject 1> (appears in [Shot 1]): fully_preserved - 面部、红唇、黑色高领衫
<Subject 2>: fully_preserved - 机身颜色、摄像模组布局、边框工艺
开箱节奏: weak_reference - 仅参考动作顺序` },
  { module: "detailed_description", name: "手机开箱·人物两镜头", content:
`极简科技风，冷白背景，硬质产品光。
[Shot 1] 00:00.000，俯拍，<Subject 1> 的双手平稳掀开盒盖，<Subject 2> 静静躺在内衬中。
[Shot 2] At 00:04.000，中景，她将 <Subject 2> 拿起举至胸前，指节轻扶边框，屏幕朝镜头微微倾斜，边缘高光划过她的下颌线。
Camera: Pedestal Up + small amplitude + slow speed` },

  // ---- 雪山：人物观景 ----
  { module: "summary", name: "雪山日出·人物观景", content:
`[reference generation] <Subject 1> 背对镜头立于雪原观景台，静看云海上的日出染亮山脊，大衣衣角随风轻摆。` },
  { module: "retention_analysis", name: "雪山人物·背影大衣锁定", content:
`<Subject 1> (appears in [Shot 1]): fully_preserved - 发型、米白色大衣轮廓与长度、围巾系法（背影为主，面部不入画）
雪原环境: fully_preserved - 山脊线位置、云海层次与日出光向` },
  { module: "detailed_description", name: "雪山观景·人物剪影", content:
`史诗感自然纪录片风格，大远景。
[Shot 1] 00:00.000，黎明蓝调，<Subject 1> 背对镜头静立观景台边缘，米白大衣与围巾在风中轻摆，雪山剪影横陈天际。
00:04.000，第一缕阳光越过山脊染亮雪面，也照亮她的侧脸轮廓，她呵出一口白气，肩线微微放松。
Camera: Pedestal Up + small amplitude + very slow speed` },
];

const have = new Set(entries.map(e => e.module + "\n" + e.name));
let added = 0;
for (const e of ADD) {
  if (have.has(e.module + "\n" + e.name)) continue;
  have.add(e.module + "\n" + e.name);
  entries.push({ module: e.module, name: e.name, content: e.content, created_at: new Date().toISOString().slice(0, 19).replace("T", " ") });
  added++;
}
fs.writeFileSync(path, JSON.stringify({ entries }, null, 2) + "\n");
console.log(`删除 ${removed} 条旧条目，新增 ${added} 条人物版，总数 ${entries.length} 条`);
