"""Shared single-turn options for the native llama-completion client."""
import struct


# b13171's built-in ChatML fallback ignores --reasoning off on Qwen3.5.
# Use the model's text-only, non-thinking turn suffix. No user text is
# interpolated into the template, nor is a template loaded from a model card.
_QWEN35 = (
    "{% for message in messages %}"
    "{{ '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}"
    "{% endfor %}"
    "{% if add_generation_prompt %}{{ '<|im_start|>assistant\\n<think>\\n\\n</think>\\n\\n' }}{% endif %}"
)
_KEY = struct.pack("<Q", 20) + b"general.architecture" + struct.pack("<I", 8)


def completion_options(path):
    # Identify the leading architecture tag on the GGUF v3 files tested here.
    # Leave other file layouts and families to the runtime's normal handler.
    with path.open("rb") as model:
        prefix = model.read(80)
    if prefix.startswith(b"GGUF\x03\x00\x00\x00") and any(
        prefix[24:].startswith(_KEY + struct.pack("<Q", len(arch)) + arch)
        for arch in (b"qwen35", b"qwen35moe")
    ):
        return ["--jinja", "--chat-template", _QWEN35]
    return []


def final_answer(output):
    text = output.strip().removesuffix("[end of text]").strip()
    if text.startswith("<think>"):
        # A token limit may truncate the thought block before a final answer exists.
        text = text.partition("</think>")[2].strip()
    return text
