// 追加性感服装场景模块预设：改良旗袍 / 皮质束身衣 / 牛仔热裤街拍 / 丝绸睡裙
// 与已有条目按 模块+名称 去重
const fs = require("fs");

const ADD = [
  // ===== 场景一：改良旗袍·高开叉（中式宴会厅） =====
  { module: "subject_definitions", name: "旗袍人物·开叉刺绣全保留", content:
`<Subject 1> 是 <Picture 1> 中的人物身份参考；保持面部、肤色、五官与发型完全一致。
<Picture 2> 是服装参考：改良黑色真丝旗袍，立领盘扣，腰身贴合，裙摆两侧高开叉至大腿；保持开叉高度、盘扣数量与刺绣纹样全程不变。` },
  { module: "summary", name: "旗袍·宴会厅缓步", content:
`[reference generation] <Subject 1> 身着高开叉旗袍在中式宴会厅缓步走来，灯光下旗袍随步态若隐若现，端庄而妩媚。` },
  { module: "retention_analysis", name: "旗袍·盘扣刺绣锁定", content:
`<Subject 1> (appears in [Shot 1]): fully_preserved - 面部、五官、发型
<Picture 2> (服装): fully_preserved - 旗袍黑色真丝面料、立领盘扣、刺绣纹样、高开叉位置；开叉处露肤范围全程一致，不滑落、不变形` },
  { module: "detailed_description", name: "旗袍缓步·开叉随步", content:
`中式轻奢质感，暖金灯光，浅景深。
[Shot 1] 00:00.000，<Subject 1> 自走廊深处缓步走来，旗袍裙摆随步伐轻晃，高开叉处腿部线条随步态若隐若现。
00:05.000，她在灯下侧身驻足，手抚立领盘扣，回眸看向镜头，耳坠轻晃。
Camera: Push In + small amplitude + slow speed` },
  { module: "camera_action", name: "迎向推近·缓慢", content:
`Push In + small amplitude + slow speed` },
  { module: "soundscape", name: "宴会厅·古筝点染", content:
`overall_soundscape:
安静厅堂底噪、高跟鞋踏地声、衣料摩擦轻响
non_diegetic_music:
古筝与弦乐，65 BPM，婉转点缀` },

  // ===== 场景二：黑色皮质束身衣（工业风影棚） =====
  { module: "subject_definitions", name: "皮质束身衣·金属件全保留", content:
`<Subject 1> 是 <Picture 1> 中的人物身份参考；保持面部、黑发与肤色完全一致。
<Picture 2> 是服装参考：黑色皮质束身衣（corset），正面金属扣件与侧面系带；保持皮革光泽、扣件位置与系带交叉纹路全程一致。` },
  { module: "summary", name: "束身衣·影棚硬光摆姿", content:
`[reference generation] <Subject 1> 身着黑色皮质束身衣在工业风影棚摆姿，硬光勾勒皮革质感与身体曲线。` },
  { module: "retention_analysis", name: "束身衣·皮革质感锁定", content:
`<Subject 1> (appears in [Shot 1]): fully_preserved - 面部、黑发、肤色
服装: fully_preserved - 皮革纹理与光泽度、正面金属扣件、侧面系带纹路；轮廓贴合位置不变` },
  { module: "detailed_description", name: "束身衣·硬光曲线", content:
`工业风影棚，深灰水泥背景，硬质侧光与轮廓光。
[Shot 1] 00:00.000，<Subject 1> 侧身站立，手扶头顶钢管，皮革在硬光下呈现高光曲线，腰线被束身衣收紧勾勒。
00:05.000，她缓缓转身面向镜头，下颌微抬，眼神凌厉，金属扣件反光一闪。
Camera: Arc Shot + small amplitude + slow speed` },
  { module: "camera_action", name: "半环绕弧形·凝视感", content:
`Arc Shot + small amplitude + slow speed` },
  { module: "soundscape", name: "工业风·暗黑电子", content:
`overall_soundscape:
影棚安静底噪、皮革轻微摩擦声
non_diegetic_music:
暗黑工业电子，90 BPM，低音脉冲` },

  // ===== 场景三：牛仔热裤+露脐吊带（街头日光） =====
  { module: "subject_definitions", name: "街头热裤·穿搭全保留", content:
`<Subject 1> 是 <Picture 1> 中的人物身份参考；保持面部、肤色与长发完全一致。
<Picture 2> 是穿搭参考：浅色牛仔热裤配白色露脐吊带背心与帆布鞋；保持破洞位置、腰线高度与穿搭层次全程不变。` },
  { module: "summary", name: "街头日光·热裤随性", content:
`[reference generation] <Subject 1> 在午后街头倚墙而立、随性转身，阳光下的牛仔热裤搭配充满活力。` },
  { module: "retention_analysis", name: "街头穿搭·破洞腰线锁定", content:
`<Subject 1> (appears in [Shot 1]): fully_preserved - 面部、长发、肤色
穿搭: fully_preserved - 牛仔热裤破洞位置、白色吊带长度、露出腰腹的范围；帆布鞋款式一致` },
  { module: "detailed_description", name: "街头倚墙·阳光转身", content:
`胶片感街拍风格，午后硬阳光，对比明快。
[Shot 1] 00:00.000，<Subject 1> 倚在斑驳砖墙旁，单腿交叠，手拿冰饮轻晃，露脐装在阳光下勾勒腰线。
00:04.000，她随性转身背对镜头又回眸一笑，发丝扬起，墙面粉漆色块构成背景。
Camera: 手持 + small amplitude + medium speed` },
  { module: "soundscape", name: "街头午后·清爽流行", content:
`overall_soundscape:
街道环境声、冰块碰杯声、远处的车流
non_diegetic_music:
清爽夏日流行，105 BPM，明亮吉他` },

  // ===== 场景四：丝绸吊带睡裙（卧室晨光） =====
  { module: "subject_definitions", name: "睡裙·香槟色丝绸全保留", content:
`<Subject 1> 是 <Picture 1> 中的人物身份参考；保持面部、肤色与蓬松卷发完全一致。
<Picture 2> 是服装参考：香槟色真丝吊带睡裙，蕾丝滚边；保持吊带细带、裙摆长度与蕾丝位置全程不变。` },
  { module: "summary", name: "睡裙·晨光慵懒", content:
`[reference generation] 清晨柔光中，<Subject 1> 身着丝绸睡裙坐在床边伸懒腰，慵懒而温柔。` },
  { module: "retention_analysis", name: "睡裙·蕾丝滚边锁定", content:
`<Subject 1> (appears in [Shot 1]): fully_preserved - 面部、卷发、肤色
服装: fully_preserved - 香槟色真丝垂坠感、吊带细带、蕾丝滚边位置；裙摆开衩范围一致
卧室环境: fully_preserved - 纱帘柔光方向与床品色调` },
  { module: "detailed_description", name: "晨光床边·慵懒伸腰", content:
`柔和晨景，纱帘透光，逆光轮廓。
[Shot 1] 00:00.000，<Subject 1> 坐在床沿背对纱帘，丝绸睡裙随转身泛起流光，她双臂上举伸懒腰，腰线在薄料下若隐若现。
00:05.000，她拢了拢头发侧头望向窗外，睫毛在逆光里透光，嘴角带笑。
Camera: Push In + small amplitude + very slow speed` },
  { module: "camera_action", name: "缓慢推近·柔焦", content:
`Push In + small amplitude + very slow speed` },
  { module: "soundscape", name: "卧室晨光·轻柔钢琴", content:
`overall_soundscape:
清晨鸟鸣、丝绸摩擦的细响、织物窸窣
non_diegetic_music:
轻柔钢琴独奏，60 BPM，晨光般的缓慢展开` },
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
console.log(`新增 ${added} 条，跳过 ${skipped} 条，总数 ${entries.length} 条`);
