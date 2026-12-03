"""生成 PWA 图标：圆角渐变底 + 白色卡牌图形。"""
import os
from PIL import Image, ImageDraw, ImageFilter

OUT = r"C:\Users\Richard\OneDrive\Documents\deepseek-harness\default-workspace\ecards\icons"
os.makedirs(OUT, exist_ok=True)


def gradient(size, c1, c2):
    img = Image.new("RGB", (size, size))
    d = ImageDraw.Draw(img)
    for y in range(size):
        t = y / max(1, size - 1)
        r = int(c1[0] + (c2[0] - c1[0]) * t)
        g = int(c1[1] + (c2[1] - c1[1]) * t)
        b = int(c1[2] + (c2[2] - c1[2]) * t)
        d.line([(0, y), (size, y)], fill=(r, g, b))
    return img


def rounded_mask(size, radius):
    m = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(m)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return m


def make(size, pad_ratio=0.0):
    """pad_ratio>0 时给 maskable 版本留安全边距。"""
    ss = 4
    big = size * ss
    base = gradient(big, (255, 168, 46), (238, 82, 0))
    d = ImageDraw.Draw(base)

    # 卡牌（略微倾斜）
    card_w, card_h = int(big * 0.46), int(big * 0.66)
    card = Image.new("RGBA", (card_w, card_h), (0, 0, 0, 0))
    cd = ImageDraw.Draw(card)
    cd.rounded_rectangle([0, 0, card_w - 1, card_h - 1], radius=int(card_w * 0.12),
                         fill=(255, 255, 255, 255))
    # 卡面上的两条“字”
    cd.rounded_rectangle([card_w * 0.16, card_h * 0.60, card_w * 0.84, card_h * 0.66],
                         radius=int(card_w * 0.03), fill=(238, 110, 20, 255))
    cd.rounded_rectangle([card_w * 0.16, card_h * 0.72, card_w * 0.62, card_h * 0.78],
                         radius=int(card_w * 0.03), fill=(255, 190, 120, 255))
    card = card.rotate(-12, expand=True, resample=Image.BICUBIC)

    # 阴影
    shadow = Image.new("RGBA", base.size, (0, 0, 0, 0))
    sx = (big - card.width) // 2 + int(big * 0.012)
    sy = (big - card.height) // 2 + int(big * 0.02)
    shadow.paste((0, 0, 0, 90), (sx, sy), card)
    shadow = shadow.filter(ImageFilter.GaussianBlur(big * 0.012))
    base = Image.alpha_composite(base.convert("RGBA"), shadow)
    base.alpha_composite(card, ((big - card.width) // 2, (big - card.height) // 2))

    img = base.resize((size, size), Image.LANCZOS)
    mask = rounded_mask(size, int(size * (0.225 if pad_ratio == 0 else 0.225)))
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


for name, size in [("icon-192.png", 192), ("icon-512.png", 512),
                   ("apple-touch-icon.png", 180), ("favicon.png", 64)]:
    make(size).save(os.path.join(OUT, name))
    print("wrote", name)

# maskable：内容缩小到 80% 安全区
big = make(512)
safe = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
inner = big.resize((410, 410), Image.LANCZOS)
safe.alpha_composite(inner, (51, 51))
# 用底色填满正方形（maskable 会被裁切）
bg = gradient(512, (255, 168, 46), (238, 82, 0)).convert("RGBA")
bg.alpha_composite(safe)
bg.save(os.path.join(OUT, "icon-maskable-512.png"))
print("wrote icon-maskable-512.png")
