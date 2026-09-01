// 一次性整理：对 modpresets.json 按内容语义重命名，删除功能重复的条目（52 → ~32）
// 保留条目按"内容原始下标 → 新名称"人工指定；重复簇保留信息量最大的一条
// 另修正：[37] 南半球英文版因 "[Shot 1]" 带空格未被自动拆分，此处手工切成 主体定义+细节描述
const fs = require("fs");

const d = JSON.parse(fs.readFileSync("modpresets.json", "utf8")).entries;

// [37] 手工拆分：[Reference Lock] 段 → 主体定义；[Shot 1] 起（含 Camera/Wardrobe/Action/Style）→ 细节描述
const c37 = d[37].content;
const cut37 = c37.indexOf("[Shot 1]");
const subj37 = c37.slice(0, cut37).trim();
const det37 = c37.slice(cut37).trim();

const out = [];
const pick = (i, name, content) =>
  out.push({
    module: i >= 0 ? d[i].module : "detailed_description",   // i=-1 时是 [37] 手工拆出的细节部分
    name,
    content: content || (i >= 0 ? d[i].content : ""),
    created_at: d[Math.max(i, 37)].created_at
  });

// ---- 主体定义（16 → 8）----
pick(0,  "人物身份+节奏参考·束发锁定");           // 大摆锤×3 共有
pick(12, "人物身份+节奏参考");                     // 通用中文版
pick(22, "人物身份+节奏参考（英文）");
pick(37, "肖像严格锁定（英文）", subj37);          // 手工拆分后的锁定声明
pick(38, "肖像严格锁定·束发");
pick(44, "肖像锁定·含服装光线");
pick(46, "首尾帧·首帧锁定");

// ---- 创作目标（8 → 5）----
pick(1,  "白色摄影棚舞蹈");
pick(13, "海滩舞蹈·黑丝连体衣");
pick(18, "海滩舞蹈·白色比基尼纱裙");
pick(23, "海滩舞蹈·红绸吊带裙（英文）");
pick(33, "海滩舞蹈·象牙蕾丝连体衣（英文）");

// ---- 保留分析（8 → 6）----
pick(2,  "束发人物+米白蕾丝吊带");
pick(6,  "束发人物+黑抹胸百褶裙");
pick(14, "黑丝连体衣·全保留");
pick(19, "白比基尼·全保留");
pick(24, "红绸吊带裙·保留（英文）");
pick(34, "象牙蕾丝·保留（英文）");

// ---- 细节描述（15 → 12）----
pick(3,  "摄影棚摆锤舞·特写拉远");
pick(15, "海滩舞·黑丝连体衣·特写拉远");
pick(20, "海滩舞·白比基尼纱裙·固定中景");
pick(25, "海滩舞·红绸吊带裙·优雅摆动（英文）");
pick(30, "海滩舞·深V红裙·转身背拍（英文）");
pick(35, "海滩舞·象牙蕾丝（英文）");
pick(39, "南半球·白T下胸露肤");
pick(41, "手势舞·白色高叉连体衣");
pick(43, "手势舞·黑抹胸百褶裙");
pick(45, "垫脚上下抖动·脱衣特写拉远");
pick(51, "垫脚上下抖动·实拍电影感");
pick(-1, "南半球英文·白T下胸露肤", det37);        // 手工拆分出的细节部分

// ---- 声音与配乐（5 → 2）----
pick(16, "海浪+节奏舞曲（中文）");
pick(26, "海浪+节奏舞曲（英文）");

fs.writeFileSync("modpresets.json", JSON.stringify({ entries: out }, null, 2) + "\n");
console.log(`整理完成：52 → ${out.length} 条`);
const byMod = {};
out.forEach(e => { (byMod[e.module] = byMod[e.module] || []).push(e.name); });
for (const [m, names] of Object.entries(byMod)) {
  console.log(`\n[${m}] ${names.length} 条`);
  names.forEach(n => console.log("  - " + n));
}
