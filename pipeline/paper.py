"""Everything the newspaper needs once the day's data is in: pictures, passages, search index, headlines, answers.

The local model is the slow part, so it gets a time limit. Whatever is left waits for the next run;
until then the paper prints outlets' own headlines and shows passages without a written answer.
"""
import os
import subprocess
import sys

import build_corpus
import headlines
import local_llm
import pictures
from common import ROOT

MINUTES = int(os.environ.get("MODEL_MINUTES", "40"))


def rag(*steps, **env):
    return subprocess.run(["node", "pipeline/rag.mjs", *steps], cwd=ROOT, env={**os.environ, **env}).returncode


def write(minutes):
    if minutes:
        pictures.draw()
    headlines.run(minutes=minutes // 2)
    if rag("answers", MINUTES=str(minutes // 2)):
        raise RuntimeError("the answers were not written")


def build():
    pictures.build()
    build_corpus.build()
    if rag("index", "score"):
        raise RuntimeError("the search index was not built")
    if not headlines.waiting() and not pictures.undrawn() and rag("pending") == 0:
        print("nothing new for the model to write")
        return write(0)
    try:
        with local_llm.server() as url:
            os.environ["LLM_URL"] = url
            write(MINUTES)
    except Exception:       # no model today: print what there is, then report it
        write(0)
        raise


if __name__ == "__main__":
    build()
