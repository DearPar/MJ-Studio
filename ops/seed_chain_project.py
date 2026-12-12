"""注入 2 镜头剧本（含资产）到隔离实例，用于验证 chain 模式。"""
import json
import urllib.request

BASE = "http://127.0.0.1:3198"
try:
    proj = json.load(urllib.request.urlopen(BASE + "/api/project"))["project"]
except Exception:
    proj = None

if not proj:
    body = {
        "canvases": [{"id": "canvas-c1", "name": "链路测试", "nodes": [], "edges": []}],
        "activeCanvasId": "canvas-c1",
        "nodes": [],
        "edges": [],
    }
    req = urllib.request.Request(
        BASE + "/api/project",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    proj = json.loads(urllib.request.urlopen(req).read())["project"]

cid = proj["activeCanvasId"]
assets = {
    "characters": [
        {"name": "阿零", "prompt": "电影定妆照，25岁短发女性，深蓝风衣，中性背景，柔和轮廓光，35mm"}
    ],
    "scenes": [],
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
        "scene": "",
        "props": [],
        "recommendedMode": "ref2va",
        "visual": "雨夜窄巷里阿零背靠湿墙",
        "dialogueAudio": "雨声",
        "h3Prompt": "[Shot 1] Wide static shot, rainy neon alley, female courier leaning on wet wall. [Shot 2] at 3s cut to close-up of her eyes. overall_soundscape: heavy rain. non_diegetic_music: low synth.",
    },
    {
        "id": "shot-2",
        "shotNumber": 2,
        "arc": "追兵逼近",
        "scale": "中景",
        "camera": "手持跟随",
        "duration": 5,
        "character": "阿零",
        "characters": ["阿零"],
        "scene": "",
        "props": [],
        "recommendedMode": "flf2v",
        "visual": "阿零回头，追兵的手电扫过墙面",
        "dialogueAudio": "脚步与呼吸",
        "h3Prompt": "[Shot 1] Medium handheld tracking, she turns as a flashlight beam sweeps the wall. [Shot 2] at 3s cut to her hand gripping the film can. overall_soundscape: footsteps, rain. non_diegetic_music: rising pulse.",
    },
]
node = {
    "id": "script-c1",
    "kind": "script",
    "title": "剧本 · 链路测试",
    "x": 360,
    "y": 300,
    "width": 320,
    "height": 220,
    "status": "idle",
    "progress": 0,
    "presets": {},
    "advanced": {"steps": 20, "cfg": 1.0, "seed": 1, "seedLocked": False},
    "scriptData": {
        "story": "雨夜窄巷，阿零被追兵逼近。",
        "targetDurationSec": 10,
        "shotCount": 2,
        "shots": shots,
        "assets": assets,
        "linkMode": "ref",
    },
}
for c in proj["canvases"]:
    if c["id"] == cid:
        c["nodes"] = [node]
        c["edges"] = []
proj["nodes"] = [node]
proj["edges"] = []

req = urllib.request.Request(
    BASE + "/api/project",
    data=json.dumps(proj).encode(),
    headers={"Content-Type": "application/json"},
    method="POST",
)
urllib.request.urlopen(req).read()
print("seeded", cid)
