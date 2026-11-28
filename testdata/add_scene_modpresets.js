// 追加多场景模块预设：产品展示 / 美食制作 / 城市夜景 / 宠物 / 科技开箱 / 风景空镜
// 与已有条目按 模块+名称 去重，已存在则跳过
const fs = require("fs");

const ADD = [
  // ===== 场景一：产品展示（香水/香瓶 黑背景旋转） =====
  { module: "subject_definitions", name: "产品展示·瓶身全保留", content:
`<Subject 1> is the product shown in <Picture 1>; preserve its bottle geometry, glass material, liquid color, cap finish and engraved logo exactly — 不新增任何元素，文字与刻印不变形。` },
  { module: "summary", name: "产品展示·黑背景旋转", content:
`[reference generation] <Subject 1> 在纯黑无缝背景中缓慢旋转一周，顶部柔光扫过瓶身，突出玻璃质感与曲线轮廓。` },
  { module: "retention_analysis", name: "产品瓶身·全保留", content:
`<Subject 1>: fully_preserved - 瓶身几何、玻璃材质、液体颜色与液位、瓶盖工艺、logo 刻印
背景: fully_preserved - 纯黑无缝背景、顶部单一柔光方向
 Camera 与旋转节奏: weak_reference - 仅跟随光斑位置，不改变瓶身呈现角度顺序` },
  { module: "detailed_description", name: "产品展示·光影扫过旋转", content:
`高端商业广告质感，纯黑背景，单光源。
[Shot 1] 00:00.000，<Subject 1> 居中静置，一道柔光自瓶顶缓缓扫过瓶身，高光沿玻璃曲面流动。
00:03.000，瓶体开始匀速缓慢旋转，标签面在 00:06.000 正对镜头停留一瞬，随后继续旋转回到初始角度。
Camera: Arc Shot + small amplitude + slow speed` },
  { module: "camera_action", name: "环绕弧形·小幅度慢速", content:
`Arc Shot + small amplitude + slow speed` },
  { module: "soundscape", name: "产品广告·极简钢琴", content:
`overall_soundscape:
安静室内底噪；瓶底与台面轻微摩擦声
non_diegetic_music:
极简钢琴单音，70 BPM，随光影扫过轻微渐强` },

  // ===== 场景二：美食制作（手冲咖啡） =====
  { module: "subject_definitions", name: "美食场景·器具道具全保留", content:
`<Picture 1> 为厨房场景与器具参考；保持手冲壶、滤杯、分享壶的材质颜色与台面布置完全一致，木纹方向与餐具位置不变。` },
  { module: "summary", name: "美食制作·手冲咖啡", content:
`[reference generation] 完整呈现一段手冲咖啡的制作过程：磨豆、布粉、注水闷蒸，暖光下的生活质感。` },
  { module: "retention_analysis", name: "厨房道具·全保留", content:
`器具与台面 (appears in [Shot 1]): fully_preserved - 手冲壶、滤杯、木纹台面、背景色调
手部动作: weak_reference - 仅参考操作节奏，允许自然差异` },
  { module: "detailed_description", name: "手冲咖啡·分步特写", content:
`温暖生活流质感，侧逆光，浅景深。
[Shot 1] 00:00.000，磨豆机特写，咖啡豆缓缓落入粉仓，颗粒飞扬被光束照亮。
00:04.000，细嘴壶画圈注水，粉层均匀隆起冒泡，热气在逆光中上升。
Camera: Push In + small amplitude + slow speed` },
  { module: "camera_action", name: "俯拍推近·缓慢", content:
`High Angle 俯拍 + Push In + small amplitude + slow speed` },
  { module: "soundscape", name: "厨房环境音·无配乐", content:
`overall_soundscape:
磨豆机嗡鸣、水流注注声、器皿轻碰
non_diegetic_music:
N/A` },

  // ===== 场景三：城市夜景 Vlog =====
  { module: "subject_definitions", name: "旅拍人物·夜景街头", content:
`<Subject 1> 是 <Picture 1> 中的人物身份参考；保持面部、发型与外套穿搭完全一致。<Picture 2> 为城市街景氛围参考，仅作光影与色调弱参考。` },
  { module: "summary", name: "城市夜景·街头漫步", content:
`[reference generation] <Subject 1> 穿行于霓虹夜晚的街头，雨后地面反射灯光，随性回眸。` },
  { module: "retention_analysis", name: "夜景人物·面部锁定", content:
`<Subject 1> (appears in [Shot 1]): fully_preserved - 面部、发型、外套颜色与轮廓
<RecordPicture 2> (霓虹色调): weak_reference - 仅取灯光色彩氛围，招牌内容可不同` },
  { module: "detailed_description", name: "雨后街头·霓虹回眸", content:
`赛博感夜景，霓虹与湿地反光，浅景深。
[Shot 1] 00:00.000，<Subject 1> 背向镜头缓步走入街道，两侧招牌灯光在积水中拉出倒影。
00:04.000，她放慢脚步侧身回眸，面部被暖色招牌照亮，发丝边缘有轮廓光。
Camera: 手持跟踪 + medium amplitude + medium speed` },
  { module: "camera_action", name: "手持跟踪·中幅中速", content:
`手持跟踪 + medium amplitude + medium speed` },
  { module: "soundscape", name: "城市夜景·车流氛围", content:
`overall_soundscape:
湿润街道的车流声、远处人声、脚步踏水
non_diegetic_music:
City Pop 风格合成器，95 BPM，松弛律动` },

  // ===== 场景四：宠物（柯基草地奔跑） =====
  { module: "summary", name: "宠物·柯基草地慢动作", content:
`[reference generation] 一只柯基在阳光草地上朝镜头奔来，耳朵飞扬，草屑四溅，慢动作呈现。` },
  { module: "retention_analysis", name: "宠物毛色·全保留", content:
`柯基外观: fully_preserved - 毛色分布、体型比例、耳型
草地环境: fully_preserved - 光照方向与草地绿色调
奔跑路径: weak_reference - 仅参考朝向镜头的动势` },
  { module: "detailed_description", name: "柯基奔跑·升格慢动作", content:
`清新户外质感，午后侧光，高帧率升格。
[Shot 1] 00:00.000，柯基从远处草地朝镜头奔跑，短腿腾空，耳朵上下拍打，草屑在逆光中飞舞。
00:03.000，它跃过一小段水洼，水花呈弧线溅起，慢动作中清晰可见。
Camera: 跟拍 + medium amplitude + slow speed` },
  { module: "camera_action", name: "低机位跟拍·与奔跑同速", content:
`低机位跟踪 + medium amplitude + slow speed` },
  { module: "soundscape", name: "宠物户外·轻快配乐", content:
`overall_soundscape:
草地沙沙声、轻快犬吠、水花声
non_diegetic_music:
轻快尤克里里，110 BPM，跳跃节奏` },

  // ===== 场景五：科技开箱（手机） =====
  { module: "subject_definitions", name: "开箱·手机产品全保留", content:
`<Subject 1> is the phone shown in <Picture 1>; preserve its body color, camera module layout, frame finish and screen-off state exactly; 包装盒印刷文字不变形。` },
  { module: "summary", name: "科技开箱·手机", content:
`[reference generation] 极简风格的开箱过程：掀开盒盖、揭膜、拿起 <Subject 1> 对向镜头，冷调产品光。` },
  { module: "retention_analysis", name: "开箱产品·全保留", content:
`<Subject 1>: fully_preserved - 机身颜色、摄像模组、边框工艺
包装盒: fully_preserved - 盒体颜色与印刷
开箱节奏: weak_reference - 仅参考动作顺序` },
  { module: "detailed_description", name: "手机开箱·两镜头", content:
`极简科技风，冷白背景，硬质产品光。
[Shot 1] 00:00.000，俯拍盒体，一只手平稳掀开盒盖，手机静静躺在内衬中。
[Shot 2] At 00:04.000，中景，双手将 <Subject 1> 拿起并举至胸前，屏幕朝向镜头微微倾斜，边缘高光划过。
Camera: Pedestal Up + small amplitude + slow speed` },
  { module: "soundscape", name: "开箱·ASMR 质感", content:
`overall_soundscape:
纸盒摩擦、保护膜撕揭的清脆声、指纹触碰玻璃的轻响
non_diegetic_music:
极简电子脉冲，85 BPM，克制冷感` },

  // ===== 场景六：风景空镜（雪山日出） =====
  { module: "summary", name: "风景空镜·雪山日出", content:
`[reference generation] 雪山山脊线上的日出时刻，云海缓慢流动，金光逐层染亮雪面。` },
  { module: "detailed_description", name: "雪山日出·大远景升镜", content:
`史诗感自然纪录片风格，大远景。
[Shot 1] 00:00.000，黎明前的蓝调时刻，雪山剪影静卧于云海之上，天际微光初现。
00:04.000，第一缕阳光沿山脊自左向右染亮雪面，云海被镀上金边，光影持续流动。
Camera: Pedestal Up + small amplitude + very slow speed` },
  { module: "camera_action", name: "缓慢升镜·大远景", content:
`Pedestal Up + small amplitude + very slow speed` },
  { module: "soundscape", name: "自然空镜·大气氛围", content:
`overall_soundscape:
高空风声、远处鸟鸣
non_diegetic_music:
弦乐铺底，60 BPM，随日出缓缓上扬` },
];

const path = "modpresets.json";
const data = JSON.parse(fs.readFileSync(path, "utf8"));
const entries = data.entries || [];
const have = new Set(entries.map(e => e.module + "\n" + e.name));
let added = 0, skipped = 0;
for (const e of ADD) {
  if (have.has(e.module + "\n" + e.name)) { skipped++; continue; }
  have.add(e.module + "\n" + e.name);
  entries.push({ module: e.module, name: e.name, content: e.content, created_at: new Date().toISOString().slice(0, 19).replace("T", " ") });
  added++;
}
fs.writeFileSync(path, JSON.stringify({ entries }, null, 2) + "\n");
console.log(`新增 ${added} 条，跳过(已存在) ${skipped} 条，总数 ${entries.length} 条`);
