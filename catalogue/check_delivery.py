"""Refresh dated HTTPS observations for the bundled GGUF choices. No peers or uploads."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import argparse
import io
import json
from pathlib import Path
import re
import struct
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

DATA = Path(__file__).resolve().parents[1] / 'src/data'
LIMIT = 16384


class HubRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, url):
        target = urlsplit(url)
        if target.scheme != 'https' or target.username is not None or target.port is not None or not (
            target.hostname == 'huggingface.co' or (target.hostname or '').endswith('.hf.co')
        ):
            raise ValueError('Unexpected file host')
        if target.hostname != 'huggingface.co' and urlsplit(req.full_url).hostname == 'huggingface.co':
            if headers.get('x-linked-etag', '').strip('"') != self.expected['sha256'] or (
                headers.get('x-linked-size') != str(self.expected['bytes'])
                or headers.get('x-repo-commit') != self.revision
            ):
                raise ValueError('Mismatched revision, size or digest')
            self.matched = True
        return super().redirect_request(req, fp, code, msg, headers, url)


def header_fields(prefix):
    """Read only scalar geometry from a bounded v3 prefix. Tables and arrays end the scan."""
    if len(prefix) < 24:
        return {}
    stream = io.BytesIO(prefix[:LIMIT])

    def read(fmt):
        return struct.unpack('<' + fmt, stream.read(struct.calcsize('<' + fmt)))[0]
    def string():
        size = read('Q')
        if size > LIMIT:
            raise ValueError('Oversized string')
        data = stream.read(size)
        if len(data) != size:
            raise ValueError('Truncated string')
        return data.decode('utf-8')

    if stream.read(4) != b'GGUF' or read('I') != 3:
        return {}
    read('Q')  # tensors
    values = {}
    for _ in range(min(128, read('Q'))):
        try:
            key = string()
            kind = read('I')
            if kind == 8:
                value = string()
            elif kind in (0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 12):
                value = read('BbHhIif?xxQqd'[kind])
            else:
                break
            values[key] = value
        except (struct.error, ValueError):
            break
    arch = values.get('general.architecture')
    if not isinstance(arch, str) or not re.fullmatch('[a-z0-9_-]{1,32}', arch):
        return {}

    def number(name):
        val = values.get(arch + '.' + name)
        return val if type(val) is int and 0 < val <= 2**24 else None

    result = {'architecture': arch}
    if number('context_length'):
        result['maxContext'] = number('context_length')
    # Only model full-attention decoders here. Linear and sliding attention
    # require a different calculation, even when the same metadata is present.
    if arch in ('qwen2', 'qwen3', 'qwen3moe', 'llama') and not number('attention.sliding_window'):
        layers, heads = number('block_count'), number('attention.head_count_kv')
        embedding, query_heads = number('embedding_length'), number('attention.head_count')
        width = embedding // query_heads if embedding and query_heads and embedding % query_heads == 0 else None
        key_width = number('attention.key_length') or width
        value_width = number('attention.value_length') or width
        if layers and heads and key_width and value_width:
            cost = layers * heads * (key_width + value_width) * 2
            if cost <= 2**24:
                result['kvBytesPerToken'] = cost
    return result


def observe(pair):
    repo, file = pair
    if (not re.fullmatch(r'[\w.-]+/[\w.-]+', repo['name']) or not re.fullmatch(r'[0-9a-f]{40}', repo['revision'])
            or not re.fullmatch(r'[\w.-]+\.gguf', file['path'])):
        raise ValueError('Expected a pinned catalogue file')
    url = f"https://huggingface.co/{repo['name']}/resolve/{repo['revision']}/{file['path']}"
    handler = HubRedirect()
    handler.expected, handler.revision, handler.matched = file, repo['revision'], False
    row = {'sha256': file['sha256'], 'bytes': file['bytes'], 'url': url, 'available': False}
    try:
        req = Request(url, headers={'Range': f'bytes=0-{LIMIT-1}', 'Accept-Encoding': 'identity'})
        with build_opener(handler).open(req, timeout=18) as stream:
            prefix = stream.read(LIMIT)
            if (handler.matched and stream.status == 206 and len(prefix) == LIMIT and prefix.startswith(b'GGUF')
                    and stream.getheader('Content-Range') == f"bytes 0-{LIMIT-1}/{file['bytes']}"):
                row.update(available=True, **header_fields(prefix))
    except (OSError, ValueError):
        pass  # No positive evidence of availability. Do not persist temporary CDN links.
    row['checkedAt'] = datetime.now(timezone.utc).isoformat(timespec='seconds')
    print(file['path'], 'range OK' if row['available'] else 'unconfirmed', flush=True)
    return row


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    catalogue = json.loads((DATA / 'openface.json').read_text())
    pairs = [(catalogue['demo'], catalogue['demo'])]
    pairs += [(repo, file) for repo in catalogue['entries'] for file in repo['files']]
    with ThreadPoolExecutor(max_workers=3) as pool:
        rows = list(pool.map(observe, pairs))
    print(f"{sum(row['available'] for row in rows)}/{len(rows)} range checks passed")
    args.output.write_text(json.dumps(rows, indent=2) + '\n', encoding='utf-8')
