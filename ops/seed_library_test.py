"""资产库测试数据：写入 1 条角色库（带图）与 1 个含同名资产的剧本。"""
import json
import urllib.request

BASE = "http://127.0.0.1:3201"


def post(path, body):
    req = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    return json.loads(urllib.request.urlopen(req).read())


def get(path):
    return json.loads(urllib.request.urlopen(BASE + path).read())


# 1) 角色库条目（带图）
post(
    "/api/characters",
    {
        "id": "char-lib-1",
        "name": "阿零",
        "tag": "资产库",
        "description": "雨夜信使定妆",
        "prompt": "电影定妆照，25岁短发女性，深蓝风衣，雨夜霓虹",
        "imageUrl": "/media/libseed.png",
        "kind": "character",
        "source": "来自画布",
    },
)

# 2) 剧本：资产名与库一致
proj = get("/api/project")["project"]
if not proj:
    proj = post(
        "/api/project",
        {"canvases": [{"id": "canvas-l1", "name": "库测试", "nodes": [], "edges": []}], "activeCanvasId": "canvas-l1", "nodes": [], "edges": []},
    )["project"]

assets = {
    "characters": [{"name": "阿零", "prompt": "电影定妆照，25岁短发女性，深蓝风衣"}],
    "scenes": [{"name": "雨夜窄巷", "prompt": "雨夜窄巷空镜"}],
    "props": [],
}
shots = [
    {
        "id": "shot-1",
        "shotNumber": 1,
        "arc": "开场定调",
        "scale": "全景",
        "camera": "固定机位",
        "duration": 5,
        "character": "阿零",
        "characters": ["阿零"],
        "scene": "雨夜窄巷",
        "props": [],
        "recommendedMode": "ref2va",
        "visual": "阿零在雨夜窄巷检查胶片",
        "dialogueAudio": "雨声",
        "h3Prompt": "[Shot 1] Wide static shot, rainy alley, courier checking film can. [Shot 2] at 3s cut to close-up. overall_soundscape: rain. non_diegetic_music: low synth.",
    }
]
node = {
    "id": "script-l1",
    "kind": "script",
    "title": "剧本 · 库测试",
    "x": 400,
    "y": 300,
    "width": 320,
    "height": 220,
    "status": "idle",
    "progress": 0,
    "presets": {},
    "advanced": {"steps": 20, "cfg": 1.0, "seed": 1, "seedLocked": False},
    "scriptData": {
        "story": "雨夜窄巷，阿零护送胶片。",
        "targetDurationSec": 5,
        "shotCount": 1,
        "shots": shots,
        "assets": assets,
        "linkMode": "ref",
    },
}

cid = proj["activeCanvasId"]
for c in proj["canvases"]:
    if c["id"] == cid:
        c["nodes"] = [node]
        c["edges"] = []
proj["nodes"] = [node]
proj["edges"] = []
post("/api/project", proj)

print("library:", [(c["name"], c.get("kind"), c.get("imageUrl")) for c in get("/api/characters")["characters"]])
print("seeded", cid)
