"""A local, open-weights language model. Nothing is sent to an outside AI service.

Qwen 3.5 (Apache 2.0) runs under llama.cpp on whatever machine runs the pipeline: a
GitHub Actions runner every morning, or your own computer. The weights and the llama.cpp
image come from Docker Hub, pinned by digest, and the weights are checksummed after download.

Set LLM_URL to use a llama.cpp (or any OpenAI-style) server that is already running.
"""
import contextlib
import hashlib
import json
import os
import subprocess
import time
import urllib.request
from pathlib import Path

NAME = "Qwen 3.5 9B"
REPO, DIGEST = "ai/qwen3.5", "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8"
IMAGE = "docker/model-runner@sha256:7414b4398da49a96ce431db3b6fb306b53e2906ef720cb2e29258c74fb4dca0f"
CACHE = Path(os.environ.get("MODEL_DIR", Path.home() / ".cache" / "jobs-paper"))
PORT = 8181
SLOTS = int(os.environ.get("MODEL_SLOTS", "4"))   # requests answered together: writing is limited by memory speed, so four cost little more than one


def fetch_blob(repo, digest, out):
    """Download one Docker Hub blob and check it against its digest."""
    out = Path(out)
    if out.exists():
        return out
    out.parent.mkdir(parents=True, exist_ok=True)
    auth = f"https://auth.docker.io/token?service=registry.docker.io&scope=repository:{repo}:pull"
    token = json.load(urllib.request.urlopen(auth, timeout=60))["token"]
    part = out.with_suffix(".part")
    subprocess.run(["curl", "-sSfL", "--retry", "4", "-H", f"Authorization: Bearer {token}", "-o", str(part),
                    f"https://registry-1.docker.io/v2/{repo}/blobs/sha256:{digest}"], check=True)
    h = hashlib.sha256()
    with part.open("rb") as f:
        while block := f.read(1 << 24):
            h.update(block)
    if h.hexdigest() != digest:
        part.unlink()
        raise RuntimeError(f"checksum mismatch for {repo}")
    part.rename(out)
    return out


def healthy(url):
    try:
        with urllib.request.urlopen(url + "/health", timeout=3) as r:
            return r.status == 200
    except OSError:
        return False


@contextlib.contextmanager
def server():
    """Yield the address of a running model server, starting one if needed."""
    url = os.environ.get("LLM_URL")
    if url:
        if not healthy(url):
            raise RuntimeError(f"no model server at {url}")
        yield url
        return
    gguf = fetch_blob(REPO, DIGEST, CACHE / f"{DIGEST[:12]}.gguf")
    url = f"http://127.0.0.1:{PORT}"
    box = subprocess.run(
        ["docker", "run", "-d", "--rm", "-p", f"127.0.0.1:{PORT}:{PORT}", "-v", f"{gguf.parent}:/models:ro",
         "-w", "/app", "--entrypoint", "/app/llama-server", IMAGE, "-m", f"/models/{gguf.name}", "--host", "0.0.0.0",
         "--port", str(PORT), "-c", str(4096 * SLOTS), "-np", str(SLOTS), "-t", str(os.cpu_count() or 4), "--jinja", "-ngl", "0",
         "--cache-ram", "256", "--ctx-checkpoints", "2"],      # the defaults grow past 8 GB, too much for a 16 GB runner
        check=True, capture_output=True, text=True).stdout.strip()
    try:
        for _ in range(180):
            if healthy(url):
                break
            time.sleep(1)
        else:
            raise RuntimeError("the model server did not start")
        yield url
    finally:
        subprocess.run(["docker", "stop", box], capture_output=True)


def chat(url, system, user, schema=None, max_tokens=200, temperature=0.2, seed=1):
    """One reply. With a schema, the reply is parsed JSON. Returns (reply, usage)."""
    body = {"messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "temperature": temperature, "max_tokens": max_tokens, "seed": seed,
            "chat_template_kwargs": {"enable_thinking": False}}
    if schema:
        body["response_format"] = {"type": "json_schema", "json_schema": {"name": "reply", "schema": schema}}
    req = urllib.request.Request(url + "/v1/chat/completions", json.dumps(body).encode(),
                                 {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as r:
        out = json.load(r)
    text = out["choices"][0]["message"]["content"].strip()
    return (json.loads(text) if schema else text), {**out.get("usage", {}), **out.get("timings", {})}
