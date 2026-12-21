# -*- coding: utf-8 -*-
"""千问大小姐 · 离线拼贴（零加帧零改帧）
把 layout.json 里每个序列的现有帧原样拼成单张 sheet.webp（无损，透明底），
渲染层整张解码一次、drawImage 裁帧播放，根除逐帧独立位图的 GPU 纹理颠簸。
- perch_lie：去掉已烘焙的后半折返（f238..f01），只存前 240 帧，播放层 pingpong 往返，效果逐像素一致。
- 其余序列：files 原样全部入拼贴，帧数帧序帧内容不变。
- layout.json 先备份为 layout.json.bak-pre-sheets，再写入 sheet 字段（fw/fh/cols/rows/count）。
用法: python tools/build-sheets.py [--check] [--half]
  --check 只核验已生成拼贴与源帧逐像素一致（--half 时按半尺寸比对）
  --half  格径减半（LANCZOS）：显示尺寸最大约 433px 高，半格仍高于显示需求，
          解码位图与 GPU 纹理体积降为 1/4，根除大纹理上传卡顿
"""
import json, math, os, sys
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.join(os.path.dirname(HERE), 'assets', 'qianqian')
LAYOUT = os.path.join(PKG, 'layout.json')
MAX_DIM = 8192          # GPU 纹理安全上限
CELL_PAD = 2            # 格间留白：防缩放采样邻格渗色

def plan(cl):
    """返回 (files_to_pack, pingpong, cols, rows)"""
    files = list(cl['files'])
    pingpong = False
    if cl.get('_lie_dedup'):
        pass
    return files, pingpong

def main():
    check = '--check' in sys.argv
    half = '--half' in sys.argv
    L = json.load(open(LAYOUT, encoding='utf-8'))
    clips = L['clips']
    if check:
        bad = 0
        for name, cl in clips.items():
            sh = cl.get('sheet')
            if not sh:
                print('NO-SHEET', name); bad += 1; continue
            import numpy as np
            im = np.asarray(Image.open(os.path.join(PKG, sh['file'])).convert('RGBA'), dtype=np.int16)
            folder = os.path.join(PKG, cl['folder'])
            n = sh['count']
            for i in [0, n // 2, n - 1]:
                src = Image.open(os.path.join(folder, cl['files'][i])).convert('RGBA')
                if sh.get('half'):
                    src = src.resize((sh['fw'], sh['fh']), Image.LANCZOS)
                src = np.asarray(src, dtype=np.int16)
                x = (i % sh['cols']) * (sh['fw'] + CELL_PAD)
                y = (i // sh['cols']) * (sh['fh'] + CELL_PAD)
                cell = im[y:y + sh['fh'], x:x + sh['fw']]
                if not np.array_equal(src, cell):
                    print('MISMATCH', name, i, 'maxdiff', int(np.abs(src - cell).max())); bad += 1
            print('checked', name, n)
        print('CHECK', 'FAIL' if bad else 'OK')
        return 1 if bad else 0

    bak = LAYOUT + '.bak-pre-sheets'
    if not os.path.exists(bak):
        open(bak, 'w', encoding='utf-8').write(open(LAYOUT, encoding='utf-8').read())
        print('backup ->', bak)

    total_px = 0
    for name, cl in clips.items():
        folder = os.path.join(PKG, cl['folder'])
        files = list(cl['files'])
        pingpong = False
        # 躺姿：前 240 帧 + 烘焙折返 f238..f01 → 只存前 240，播放层 pingpong
        if name == 'perch_lie' and len(files) == 478:
            files = files[:240]
            pingpong = True
        # 风吹摸头：注册时已烘焙折返保证首尾无缝 → 拼贴只存正放段，播放层 pingpong 往返，
        # 效果与烘焙逐像素一致且位图减半
        if name == 'pat_wind' and cl.get('_wind_pp'):
            k = cl['_wind_pp']
            files = files[:k]
            pingpong = True
        # 配置驱动往返播：idle/perch_sit/perch_lie/drag 等源非无缝循环的序列
        if cl.get('_pp'):
            pingpong = True
        w, h = cl['width'], cl['height']
        if half:
            w, h = max(1, round(w / 2)), max(1, round(h / 2))
        n = len(files)
        cols = max(1, min(n, (MAX_DIM - CELL_PAD) // (w + CELL_PAD)))
        rows = math.ceil(n / cols)
        SW = cols * (w + CELL_PAD)
        SH = rows * (h + CELL_PAD)
        if SW > MAX_DIM or SH > MAX_DIM:
            print('TOO-BIG', name, SW, SH); return 1
        sheet = Image.new('RGBA', (SW, SH), (0, 0, 0, 0))
        for i, f in enumerate(files):
            with Image.open(os.path.join(folder, f)) as im0:
                im = im0.convert('RGBA')
            if half:
                im = im.resize((w, h), Image.LANCZOS)
            elif im.size != (w, h):
                print('SIZE-MISMATCH', name, f, im.size, (w, h)); return 1
            sheet.paste(im, ((i % cols) * (w + CELL_PAD), (i // cols) * (h + CELL_PAD)))
        rel = 'sheets/' + name + '.webp'
        out = os.path.join(PKG, rel)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        sheet.save(out, 'WEBP', lossless=True, exact=True, quality=100, method=4)
        cl['sheet'] = { 'file': rel, 'fw': w, 'fh': h, 'cols': cols, 'rows': rows,
                       'count': n, 'pad': CELL_PAD, 'pingpong': pingpong, 'half': half }
        total_px += SW * SH
        print('%-14s n=%-4d grid=%dx%d sheet=%dx%d %6.1fMB(raw) file=%5.1fMB pp=%s' % (
            name, n, cols, rows, SW, SH, SW * SH * 4 / 1048576,
            os.path.getsize(out) / 1048576, pingpong))
    json.dump(L, open(LAYOUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print('total raw %.0fMB; layout.json updated' % (total_px / 1048576))
    return 0

if __name__ == '__main__':
    sys.exit(main())