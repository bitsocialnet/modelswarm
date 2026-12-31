"""Read a real device list from the packaged llama.cpp.

GitHub's machines have no graphics card, so Mesa's software driver stands in for
one. A llama.cpp update that changes these lines would otherwise go unnoticed.
Run with GGML_VK_VISIBLE_DEVICES=0: llama.cpp skips a software driver by default.
"""
import subprocess
import sys

sys.path.insert(0, sys.argv[1])
import worker  # noqa: E402

done = subprocess.run([worker.llama(), "-lv", "5", "--list-devices"], capture_output=True, text=True, timeout=30, check=True)
print(done.stdout, *(line for line in done.stderr.splitlines() if "ggml_vulkan" in line), sep="\n")
[(name, gib, shared)] = worker.graphics_cards(done.stdout, done.stderr)
assert name.startswith("llvmpipe") and gib > 0 and not shared, (name, gib, shared)
# The same line from built-in graphics differs only in this number.
[(_, _, shared)] = worker.graphics_cards(done.stdout, done.stderr.replace("| uma: 0 |", "| uma: 1 |"))
assert shared, "the shared memory mark was not found"
found = worker.detect_hardware()
assert found["kind"] == "gpu" and found["chip"] == name, found
print(f"Read {found}.")
