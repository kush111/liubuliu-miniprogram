# -*- coding: utf-8 -*-
"""溜不溜 · 小程序图标生成器（纯 PIL 绘制，无外部依赖）。
输出：
  liubuliu_icon_1024.png  主图标（带安全区，可上交公众平台）
  liubuliu_icon_512.png   通用预览
  liubuliu_icon_144.png   微信小程序推荐尺寸
设计语言：硬朗机械风 / 墨黑底 + 荧光绿速度线 + 橙色警示块。
"""
from PIL import Image, ImageDraw

INK = (13, 14, 17, 255)        # #0d0e11
INK2 = (27, 30, 36, 255)       # #1b1e24
GREEN = (216, 255, 62, 255)    # #d8ff3e 荧光绿（与小程序内品牌标记一致）
GREEN_D = (150, 190, 30, 255)
ORANGE = (255, 90, 31, 255)    # #ff5a1f
ORANGE_D = (232, 70, 12, 255)
WHITE = (255, 255, 255, 255)
GREY = (139, 149, 164, 255)    # #8b95a4

S = 1024
C = S // 2


def draw_icon():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # 圆角方形底（公众平台会裁圆角，满底色保证无白边）
    r = 210
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=r, fill=INK)

    # 机械风底纹：极淡的斜向网格线
    overlay = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    for x in range(-S, S * 2, 96):
        od.line([(x, 0), (x + S, S)], fill=(255, 255, 255, 8), width=2)
    for y in range(0, S, 96):
        od.line([(0, y), (S, y)], fill=(255, 255, 255, 6), width=2)
    img = Image.alpha_composite(img, overlay)
    d = ImageDraw.Draw(img)

    # 中心肌肉车轮廓：用粗线几何拼出摩托车侧面剪影（极简、可辨识）
    # 后轮 / 前轮
    def wheel(cx, cy):
        d.ellipse([cx - 108, cy - 108, cx + 108, cy + 108], outline=GREEN, width=30)
        d.ellipse([cx - 44, cy - 44, cx + 44, cy + 44], fill=INK2, outline=GREEN_D, width=14)
        d.ellipse([cx - 14, cy - 14, cx + 14, cy + 14], fill=GREEN)

    wheel(340, 690)
    wheel(720, 690)

    # 车架主梁（V 型） + 座椅 + 油箱
    d.line([(340, 690), (470, 470), (604, 470), (720, 690)], fill=GREEN, width=34, joint="curve")
    d.line([(452, 452), (566, 452)], fill=ORANGE, width=26)            # 座椅橙色条
    d.polygon([(500, 470), (620, 470), (596, 560), (520, 560)], fill=GREEN_D)  # 油箱

    # 前叉 + 车把
    d.line([(720, 690), (742, 430)], fill=GREEN, width=28)
    d.line([(690, 430), (800, 430)], fill=GREEN, width=26)

    # 排气管（右下斜出）
    d.line([(470, 560), (372, 636)], fill=ORANGE, width=22)

    # 速度线（左上三道）—— 表达"溜"的速度感
    d.line([(188, 330), (320, 330)], fill=WHITE, width=16)
    d.line([(150, 386), (286, 386)], fill=GREEN, width=20)
    d.line([(214, 442), (308, 442)], fill=ORANGE, width=14)

    return img


def draw_logo_lockup():
    """横版 logo 组合：图标 + 品牌字，用于分享图/说明文档。带墨黑底保证任意场景可见。"""
    W, H = 1240, 400
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, W - 1, H - 1], radius=48, fill=INK)
    icon = draw_icon().resize((340, 340), Image.LANCZOS)
    img.paste(icon, (24, 30), icon)
    d = ImageDraw.Draw(img)
    from PIL import ImageFont
    font = None
    fp = None
    for fp in ["C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/simhei.ttf"]:
        try:
            font = ImageFont.truetype(fp, 150)
            break
        except Exception:
            pass
    if font:
        d.text((408, 78), "溜不溜", fill=WHITE, font=font)
        small = ImageFont.truetype(fp, 42)
        d.text((416, 256), "约上队友，一起出发", fill=GREY, font=small)
    return img


if __name__ == "__main__":
    base = "C:/Users/zsh/WorkBuddy/2026-11-19-09-37-55/moto-ride-design/brand"
    icon = draw_icon()
    icon.save(base + "/liubuliu_icon_1024.png")
    icon.resize((512, 512), Image.LANCZOS).save(base + "/liubuliu_icon_512.png")
    icon.resize((144, 144), Image.LANCZOS).save(base + "/liubuliu_icon_144.png")
    draw_logo_lockup().save(base + "/liubuliu_logo_lockup.png")
    print("done")
