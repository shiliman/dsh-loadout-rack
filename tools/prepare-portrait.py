"""把社区立绘的纯色底抠成透明 WebP（只供本机「立绘环绕」视图使用）。

来源：TreapGoGo/deepseek-whale-girl · site/assets/gallery/submissions/issue-02-05.webp
作者：hyq13886640（ComfyUI 鲸鱼娘工作流测试图）
该图不属于仓库的 MIT 代码或 CC BY-SA 提示词授权；这里只做本地展示用的裁切加工。

用法：python tools/prepare-portrait.py <源 webp> <输出 webp>
"""
import sys
from collections import deque

import numpy as np
from PIL import Image, ImageFilter


def main(src: str, out: str) -> None:
    image = Image.open(src).convert("RGB")
    rgb = np.asarray(image).astype(np.int16)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    hi = np.maximum(np.maximum(r, g), b)
    lo = np.minimum(np.minimum(r, g), b)

    # 浅色、低彩度的像素才有资格当外部背景；纯白衣服/围裙不是纯背景，
    # 且被线稿包围，所以用「从四边向内连通漫水」而不是全局阈值删白。
    candidate = (lo >= 228) & ((hi - lo) <= 22)
    h, w = candidate.shape
    outside = np.zeros((h, w), dtype=bool)
    queue = deque()
    for x in range(w):
        for y in (0, h - 1):
            if candidate[y, x] and not outside[y, x]:
                outside[y, x] = True
                queue.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if candidate[y, x] and not outside[y, x]:
                outside[y, x] = True
                queue.append((y, x))
    while queue:
        y, x = queue.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if 0 <= ny < h and 0 <= nx < w and candidate[ny, nx] and not outside[ny, nx]:
                outside[ny, nx] = True
                queue.append((ny, nx))

    # 原图脚下有一小块浅灰投影，亮度和裙边相近，不能全区降阈值（会咬破白色荷叶边）。
    # 只对已经连到外面的底部区域放宽到灰白，清掉这团投影；鞋子和白袜有深色轮廓隔开。
    relaxed = (lo >= 150) & ((hi - lo) <= 52) & (b >= r)
    start_y = int(h * 0.90)
    for y, x in zip(*np.nonzero(outside[start_y:])):
        yy = y + start_y
        for ny, nx in ((yy - 1, x), (yy + 1, x), (yy, x - 1), (yy, x + 1)):
            if start_y <= ny < h and 0 <= nx < w and relaxed[ny, nx] and not outside[ny, nx]:
                outside[ny, nx] = True
                queue.append((ny, nx))
    while queue:
        y, x = queue.popleft()
        for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
            if start_y <= ny < h and 0 <= nx < w and relaxed[ny, nx] and not outside[ny, nx]:
                outside[ny, nx] = True
                queue.append((ny, nx))

    # 卷发之间、腿之间还有不连外界的「封闭背景孔」：纯底色 (251,246,248) ±4。
    # 只认与底色逐通道几乎相等的像素；白围裙/白荷叶边的高光比底色更亮或偏暖，不在此列。
    # 不能直接把所有近底色像素都删掉：白围裙上的高光里也有零星的底色值。
    # 真正的背景孔是成片的（面积 ≥ 40px）；衣服上的近底色点都是很小的碎斑。
    background_rgb = np.array([251, 246, 248], dtype=np.int16)
    near_flat = (np.abs(rgb - background_rgb).max(axis=2) <= 4) & ~outside
    hh, ww = near_flat.shape
    visited = np.zeros((hh, ww), dtype=bool)
    for sy, sx in zip(*np.nonzero(near_flat)):
        if visited[sy, sx]:
            continue
        visited[sy, sx] = True
        island = [(sy, sx)]
        queue.append((sy, sx))
        while queue:
            yy, xx = queue.popleft()
            for ny, nx in ((yy - 1, xx), (yy + 1, xx), (yy, xx - 1), (yy, xx + 1)):
                if 0 <= ny < hh and 0 <= nx < ww and near_flat[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    island.append((ny, nx))
                    queue.append((ny, nx))
        # 只收两侧发卷之间、以及裙摆以下两腿之间的孔。围裙/荷叶边/领口高光
        # 恰好也会出现成片的底色值，不能只凭颜色删，否则白色衣服会被打出洞。
        iy = [p[0] for p in island]
        ix = [p[1] for p in island]
        in_hair_gap = (min(ix) > 850 or max(ix) < 450) and max(iy) < 1150
        in_leg_gap = min(iy) >= 1650 and 600 <= min(ix) <= 820
        if len(island) >= 40 and (in_hair_gap or in_leg_gap):
            for yy, xx in island:
                outside[yy, xx] = True

    # 先向内收 1px 切掉原白底留下的亮边，再做柔和的亚像素羽化；内部完全不透明。
    alpha = Image.fromarray(np.where(outside, 0, 255).astype(np.uint8), "L")
    alpha = alpha.filter(ImageFilter.MinFilter(5))
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.65))
    rgba = image.convert("RGBA")
    rgba.putalpha(alpha)
    # 轻微收紧画布：保留头顶呆毛与鞋底完整，不裁掉角色。
    bbox = rgba.getbbox()
    if bbox:
        left, top, right, bottom = bbox
        pad = 10
        rgba = rgba.crop((max(0, left - pad), max(0, top - pad), min(w, right + pad), min(h, bottom + pad)))
    rgba.save(out, "WEBP", quality=90, method=6)
    print("saved", out, rgba.size, "outer-bg pixels removed:", int(outside.sum()))


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("usage: prepare-portrait.py SRC OUT")
    main(sys.argv[1], sys.argv[2])
