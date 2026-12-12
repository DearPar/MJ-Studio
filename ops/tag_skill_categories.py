# -*- coding: utf-8 -*-
"""给 skills/ 下的技能文件写入 category 分组字段（幂等，可重复执行）。

- .json  : 在顶层写入 "category"（已有则覆盖为该分组）
- .md    : 在 YAML frontmatter 的 description 行后插入/替换 category 行
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKILLS = os.path.join(ROOT, "skills")

# 分组 ID -> 文件（不含扩展名）
GROUPS = {
    "quality": [
        "AI生图降噪去脏",
        "真实皮肤（去 AI 感）",
        "光影逻辑统一",
        "画面文字准确",
    ],
    "anatomy": [
        "手部与肢体正常",
        "空间透视正确",
        "真实物理运动",
    ],
    "consistency": [
        "多角色特征不串",
        "角色换装",
        "角色设定提取",
        "局部修改保持不变",
        "产品_商品精准还原",
        "commercial_portrait_consistency",
    ],
    "reference": [
        "白模素材参考提示词",
        "影调参考",
        "深度视频参考",
        "画幅推进",
    ],
    "audio": [
        "AI漫剧通用负面提示词",
        "背景配乐（纯音乐）",
    ],
    "style": [
        "cinematic_film_director",
        "guofeng_anime_aesthetics",
        "漫剧提示词体系",
        "action_impact_frames",
    ],}

file_to_cat = {}
for cat, names in GROUPS.items():
    for n in names:
        file_to_cat[n] = cat


def patch_json(path, cat):
    with open(path, "r", encoding="utf-8") as f:
        obj = json.load(f)
    if obj.get("category") == cat:
        return False
    # 保持 id/name/description 在最前，category 放在 description 后
    new = {}
    for k, v in obj.items():
        if k == "category":
            continue
        new[k] = v
        if k == "description":
            new["category"] = cat
    if "category" not in new:
        new["category"] = cat
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(new, f, ensure_ascii=False, indent=2)
        f.write("\n")
    return True


def patch_md(path, cat):
    with open(path, "r", encoding="utf-8") as f:
        text = f.read()
    nl = "\r\n" if "\r\n" in text else "\n"
    m = re.match(r"^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$", text)
    if not m:
        return False
    head, body = m.group(1), m.group(2)
    lines = head.split("\n")
    lines = [l for l in lines if not re.match(r"^\s*category\s*:", l)]
    idx = None
    for i, l in enumerate(lines):
        if re.match(r"^\s*description\s*:", l):
            idx = i + 1
            break
    if idx is None:
        idx = len(lines)
    lines.insert(idx, "category: %s" % cat)
    new_text = "---" + nl + nl.join(l.rstrip("\r") for l in lines) + nl + "---" + nl + body
    if new_text == text:
        return False
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(new_text)
    return True


def main():
    touched, missing, skipped = [], [], []
    for stem, cat in file_to_cat.items():
        hit = None
        for ext in (".json", ".md", ".txt"):
            p = os.path.join(SKILLS, stem + ext)
            if os.path.isfile(p):
                hit = (p, ext)
                break
        if not hit:
            missing.append(stem)
            continue
        p, ext = hit
        changed = patch_json(p, cat) if ext == ".json" else patch_md(p, cat)
        (touched if changed else skipped).append(os.path.basename(p))

    print("更新 %d 个，无变化 %d 个，缺失 %d 个" % (len(touched), len(skipped), len(missing)))
    for t in touched:
        print("  +", t)
    if missing:
        print("缺失：", ", ".join(missing))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
