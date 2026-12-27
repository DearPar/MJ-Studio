#!/usr/bin/env python3
"""Download pinned Windows runtime dependencies into packaging/.cache."""
import concurrent.futures
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import zipfile
import struct
import tempfile

CACHE = Path(__file__).resolve().parent / ".cache" / "windows-deps"
PY_BASE = "https://github.com/astral-sh/python-build-standalone/releases/download/20261215/"
PY = {
    "x86": ("i686", "d5b599096a225fe733044024252666f7d9767e2ccda04b185c1a6284c7edbfa2"),
    "x64": ("x86_64", "b5bd28026facbca690b9bd546d98e638a1fa9351298de0896f0d31073c4e7a81"),
    "arm64": ("aarch64", "a842b95eceea309be6ab2bafc75c53babf777b8a587ea77d972bca227305e64c"),
}
FF = {
    "x86": ("https://github.com/defisym/FFmpeg-Builds-Win32/releases/download/latest/ffmpeg-n8.1-latest-win32-lgpl-8.1.zip", "1fde0adb5b5622bac4e89baf793263a30e99f6f6ea9121dd3f617f6f239fd696"),
    "x64": ("https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n8.1-latest-win64-lgpl-8.1.zip", "5896695b1fa124b8d515500d66d9e230cf1fd6e77ee6fc16c6aec07156f69030"),
    "arm64": ("https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n8.1-latest-winarm64-lgpl-8.1.zip", "d8e5e7c4958fbb5ef67ca6b3fbea0359065710ee7a39c526f0a449f950d2bdde"),
}
COMFY_URL = "https://codeload.github.com/Comfy-Org/ComfyUI/tar.gz/refs/tags/v0.50.0"

def digest(p):
    h = hashlib.sha256()
    with p.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()

def download(url, path, expected=None):
    if path.exists() and (not expected or digest(path) == expected):
        return path
    tmp = path.with_suffix(path.suffix + ".part")
    subprocess.run(["curl", "-fLsS", "--retry", "4", "--retry-all-errors", "--max-time", "900",
                    "-o", str(tmp), url], check=True)
    if expected and digest(tmp) != expected:
        raise RuntimeError(f"Checksum mismatch for {url}; release may have changed")
    tmp.replace(path)
    return path

def safe_tar(archive, dest):
    dest.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive) as tf:
        root = dest.resolve()
        for m in tf.getmembers():
            target = (dest / m.name).resolve()
            if not target.is_relative_to(root) or m.issym() or m.islnk() or m.isdev():
                raise RuntimeError(f"Unsafe archive entry: {m.name}")
        tf.extractall(dest)

def pe_machine(data):
    off = struct.unpack_from("<I", data, 0x3c)[0]
    return struct.unpack_from("<H", data, off + 4)[0]

def prepare(arch):
    py_arch, py_hash = PY[arch]
    name = f"cpython-3.12.16+20261215-{py_arch}-pc-windows-msvc-install_only.tar.gz"
    py = download(PY_BASE + name.replace("+", "%2B"), CACHE / name, py_hash)
    ff_url, ff_hash = FF[arch]
    ff = download(ff_url, CACHE / f"ffmpeg-{arch}.zip", ff_hash)
    dest = CACHE / arch
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir()
    with tempfile.TemporaryDirectory(dir=CACHE) as td:
        safe_tar(py, Path(td))
        shutil.copytree(Path(td) / "python", dest / "python")
    expected = {"x86": 0x14c, "x64": 0x8664, "arm64": 0xaa64}[arch]
    ffdir = dest / "ffmpeg"
    ffdir.mkdir()
    with zipfile.ZipFile(ff) as z:
        for exe in ("ffmpeg.exe", "ffprobe.exe"):
            matches = [n for n in z.namelist() if n.endswith("/bin/" + exe)]
            if len(matches) != 1:
                raise RuntimeError(f"Cannot identify {exe} in {ff}")
            data = z.read(matches[0])
            if pe_machine(data[:4096]) != expected:
                raise RuntimeError(f"Wrong architecture for {exe}")
            (ffdir / exe).write_bytes(data)
        for n in z.namelist():
            base = Path(n).name
            if base.upper().startswith(("LICENSE", "COPYING")) and not n.endswith("/"):
                (ffdir / base).write_bytes(z.read(n))
    print("Prepared", arch, flush=True)

def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    comfy = download(COMFY_URL, CACHE / "ComfyUI-v0.50.0.tar.gz",
                     "c191c43fdf60f40005f546c9a7c4e140a576fc6e655269049ab58264eaba80cb")
    with tempfile.TemporaryDirectory(dir=CACHE) as td:
        safe_tar(comfy, Path(td))
        src = next(Path(td).iterdir())
        out = CACHE / "ComfyUI"
        if out.exists():
            shutil.rmtree(out)
        shutil.copytree(src, out)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(prepare, PY))
    print("ComfyUI SHA256", digest(comfy))

if __name__ == "__main__":
    main()
