# 生成 h3api-gui 应用图标：深色圆角方块底 + 蓝紫渐变光环 + 白色播放键
# 用法: python assets/make_icon.py
import os
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
os.makedirs(ASSETS, exist_ok=True)

S = 1024  # 超采样画布

def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))

# 蓝 #7aa2f7 -> 紫 #bb9af7
BLUE = (0x7A, 0xA2, 0xF7)
PURPLE = (0xBB, 0x9A, 0xF7)
DARK_TOP = (0x24, 0x26, 0x33)
DARK_BOT = (0x16, 0x17, 0x1F)

def rounded_mask(size, radius, inset=0):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle([inset, inset, size - inset, size - inset],
                        radius=radius, fill=255)
    return m

def diag_gradient(size, c1, c2):
    """对角线渐变（左上->右下）"""
    g = Image.new("RGB", (size, size))
    px = g.load()
    for y in range(size):
        row = [lerp(c1, c2, (y + x) / (2 * size)) for x in range(0, size, 8)]
        for x in range(size):
            px[x, y] = row[x // 8]
    return g

def build_master():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    R = int(S * 0.22)  # 圆角半径

    # 1) 深色圆角方块底（轻微纵向渐变，避免死黑）
    bg = Image.new("RGB", (S, S))
    px = bg.load()
    for y in range(S):
        c = lerp(DARK_TOP, DARK_BOT, y / S)
        for x in range(0, S, 4):
            for xx in range(x, min(x + 4, S)):
                px[xx, y] = c
    img.paste(bg, (0, 0), rounded_mask(S, R))

    # 2) 蓝紫渐变光环（外圈描边）
    ring_w = int(S * 0.055)
    inset = int(S * 0.045)
    outer = rounded_mask(S, R - inset, inset)
    inner = rounded_mask(S, R - inset - ring_w, inset + ring_w)
    ring = Image.new("L", (S, S), 0)
    ring.paste(outer, (0, 0))
    # outer - inner
    from PIL import ImageChops
    ring = ImageChops.subtract(outer, inner)
    grad = diag_gradient(S, BLUE, PURPLE).convert("RGBA")
    img.paste(grad, (0, 0), ring)

    # 3) 白色播放三角（圆角顶点），略偏右视觉居中
    tri = Image.new("L", (S, S), 0)
    d = ImageDraw.Draw(tri)
    cx = S * 0.54
    w = S * 0.34
    h = S * 0.40
    pts = [(cx - w / 2, S * 0.5 - h / 2),
           (cx - w / 2, S * 0.5 + h / 2),
           (cx + w / 2, S * 0.5)]
    r = S * 0.018
    d.polygon(pts, fill=255)
    for p in pts:
        d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=255)
    img.paste((255, 255, 255, 255), (0, 0), tri)
    return img

def main():
    master = build_master()
    pngs = []
    for size in (16, 32, 48, 256):
        im = master.resize((size, size), Image.LANCZOS)
        p = os.path.join(ASSETS, f"icon-{size}.png")
        im.save(p)
        pngs.append(p)
        print("wrote", p)

    # 打包 .ico（256 用 PNG 压缩，其余也用 PNG，Vista+ 均支持）
    ico_path = os.path.join(ROOT, "app.ico")
    master.save(ico_path, format="ICO",
                sizes=[(16, 16), (32, 32), (48, 48), (256, 256)])
    print("wrote", ico_path)

if __name__ == "__main__":
    main()
