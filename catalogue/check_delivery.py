"""Refresh dated HTTPS checks and existing archive identities for bundled GGUFs. No peers or uploads."""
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
    """Read bounded v3 scalars and small arrays. Never follow offsets or tensor data."""
    if len(prefix) < 24:
        return {}
    stream = io.BytesIO(prefix[:LIMIT])
    formats = 'BbHhIif?xxQqd'

    def read(fmt):
        return struct.unpack('<' + fmt, stream.read(struct.calcsize('<' + fmt)))[0]

    def string():
        size = read('Q')
        if size > min(len(prefix), LIMIT) - stream.tell():
            raise ValueError('String outside GGUF prefix')
        return stream.read(size).decode('utf-8')

    def scalar(kind):
        if kind == 8:
            return string()
        if kind >= len(formats) or kind == 9:
            raise ValueError('Unsupported metadata type')
        if kind == 7:
            flag = read('B')
            if flag > 1:
                raise ValueError('Invalid boolean')
            return bool(flag)
        return read(formats[kind])

    if stream.read(4) != b'GGUF' or read('I') != 3:
        return {}
    read('Q')  # tensors
    values = {}
    for _ in range(min(128, read('Q'))):
        try:
            key = string()
            kind = read('I')
            if key in values:
                return {}
            if kind == 9:
                element, count = read('I'), read('Q')
                if count > 512 or element == 9:
                    break  # Large vocabulary tables and nested arrays are outside this probe.
                values[key] = [scalar(element) for _ in range(count)]
            else:
                values[key] = scalar(kind)
        except (struct.error, ValueError):
            break
    arch = values.get('general.architecture')
    if not isinstance(arch, str) or not re.fullmatch('[a-z0-9_-]{1,32}', arch):
        return {}
    fields = {k[len(arch)+1:]: v for k, v in values.items() if k.startswith(arch + '.')}
    result = {'architecture': arch}
    if positive(fields.get('context_length')):
        result['maxContext'] = fields['context_length']
    return {**result, **cache_geometry(arch, fields)}


def positive(value):
    return type(value) is int and 0 < value <= 2**24


def cache_geometry(arch, fields):
    """One text sequence with llama.cpp b13171. All KV rates are F16 bytes."""
    layers = fields.get('block_count')
    if not positive(layers) or layers > 512:
        return {}
    heads = fields.get('attention.head_count_kv')
    embed, queries = fields.get('embedding_length'), fields.get('attention.head_count')
    width = embed // queries if positive(embed) and positive(queries) and embed % queries == 0 else None
    key = fields.get('attention.key_length', width)
    value = fields.get('attention.value_length', width)
    if not positive(key) or not positive(value):
        return {}
    if arch == 'gemma4':
        return gemma_cache(fields, layers, heads, key, value)
    if not positive(heads) or 'attention.sliding_window' in fields:
        return {}
    extra = {}
    if arch in ('qwen35', 'qwen35moe'):
        # Full attention every N layers. The others have fixed F32 convolution
        # and state buffers. Speculative decoding is off in single-prompt runs.
        interval = fields.get('full_attention_interval')
        mtp = fields.get('nextn_predict_layers', 0)
        if (type(mtp) is not int or not 0 <= mtp < layers or not positive(interval)
                or 'attention.recurrent_layers' in fields):
            return {}
        layers -= mtp
        full = layers // interval
        kernel, inner, state, groups = (fields.get('ssm.' + k) for k in ('conv_kernel', 'inner_size', 'state_size', 'group_count'))
        if not full or not all(map(positive, (kernel, inner, state, groups))):
            return {}
        conv = (kernel - 1) * (inner + 2 * groups * state)
        recurrent = (layers - full) * 4 * (conv + state * inner)
        if not 0 < recurrent <= 2**34:
            return {}
        extra['recurrentBytes'] = recurrent
        layers = full
    elif arch == 'nanbeige':
        loops = fields.get('num_loops')
        if not positive(loops) or layers * loops > 512:
            return {}
        layers *= loops
    elif arch not in ('qwen2', 'qwen3', 'qwen3moe', 'llama', 'qwen3vl', 'qwen3vlmoe', 'minicpm5_moe'):
        return {}
    cost = layers * heads * (key + value) * 2
    return {'kvBytesPerToken': cost, **extra} if positive(cost) else {}


def gemma_cache(fields, layers, heads, key, value):
    # The last shared layers reuse existing caches. Earlier layers can have
    # different KV head counts and dimensions for global and local attention.
    shared = fields.get('attention.shared_kv_layers')
    pattern = fields.get('attention.sliding_window_pattern')
    window = fields.get('attention.sliding_window')
    local_key, local_value = fields.get('attention.key_length_swa'), fields.get('attention.value_length_swa')
    if positive(heads):
        heads = [heads] * layers
    if (type(shared) is not int or not 0 <= shared <= layers - 2
            or not isinstance(pattern, list) or len(pattern) != layers or any(type(p) is not bool for p in pattern)
            or not isinstance(heads, list) or len(heads) != layers or not all(map(positive, heads))
            or not all(map(positive, (window, local_key, local_value)))):
        return {}
    full = sliding = 0
    for index in range(layers - shared):
        if pattern[index]:
            sliding += heads[index] * (local_key + local_value) * 2
        else:
            full += heads[index] * (key + value) * 2
    if not positive(full) or not positive(sliding):
        return {}
    return {'kvBytesPerToken': full, 'windowBytesPerToken': sliding, 'windowTokens': window}


def alternatives(snapshot, announcements):
    """Preserve the upstream archive identities, including nonstandard older swarms."""
    seen = {r["infohashV2"] for r in snapshot["entries"]}
    for repo in [snapshot["demo"], *snapshot["entries"]]:
        files = repo["files"] if "files" in repo else [repo]
        pirate = repo.get("pirateFace")
        if pirate and pirate["infohashV2"] not in seen:
            # Only the primary file is required by the importer.
            seen.add(pirate["infohashV2"])
            yield {**pirate, "name": repo["name"], "revision": repo["revision"],
                   "files": files[:1], "variants": files[1:]}, f"https://pirateface.co/api/torrents/{pirate['infohash']}.torrent"
        for listing in announcements:
            if (listing["name"] != repo["name"] or listing["revision"] != repo["revision"]
                    or listing["infohashV2"] in seen):
                continue
            matched = [file for file in files if any(
                all(file[k] == offered[k] for k in ("sha256", "piecesRoot", "path", "bytes"))
                for offered in listing["files"])]
            if matched:
                seen.add(listing["infohashV2"])
                yield {**listing, "files": matched}, f"https://openface.co/api/v1/torrents/{listing['infohashV2']}.torrent"


def swarm_pins(catalogue, announcements):
    """Use exact file identities only. A listed swarm does not imply a live seeder."""
    pins = {}

    def add(repo, source):
        v1, v2 = repo['infohash'], repo['infohashV2']
        if not re.fullmatch('[0-9a-f]{40}', v1) or not re.fullmatch('[0-9a-f]{64}', v2):
            raise ValueError('Expected both hybrid archive hashes')
        for file in repo['files']:
            key = (file['sha256'], file['bytes'], file['path'])
            pin = pins.setdefault(key, {'piecesRoot': file['piecesRoot'], 'swarms': []})
            if pin['piecesRoot'] != file['piecesRoot']:
                raise ValueError('Conflicting swarm file identities')
            pin['swarms'].append({'source': source, 'v1': v1, 'v2': v2})

    for repo in catalogue['entries']:
        add(repo, 'openface')
    for repo, url in alternatives(catalogue, announcements):
        add(repo, 'pirateface' if urlsplit(url).hostname == 'pirateface.co' else 'openface')
    return pins


def other_variants(repo, pins):
    """Bind other standalone GGUFs to the same pinned Hub revision and hybrid archives."""
    import libtorrent as lt
    from modelswarm.formats import standalone_path
    from modelswarm.peer_delivery import archive_url, checked_metadata
    from openface import pinned_source, read_torrent

    selected = repo.get('files', [repo])
    primary = selected[0]
    archives = pins[primary['sha256'], primary['bytes'], primary['path']]['swarms']
    source = pinned_source(repo['name'], repo['revision'])
    trees = []
    for archive in archives:
        raw = checked_metadata(read_torrent(archive_url(archive)), archive)
        trees.append((archive, lt.bdecode(raw)[b'info'][b'file tree']))

    names = {item['path'].casefold() for item in selected}
    seen = set()
    for row in source['siblings']:
        path = row['rfilename']
        if path.casefold() in seen:
            raise ValueError(f'Duplicate file path in the Hub listing: {path}')
        seen.add(path.casefold())
        if (not re.fullmatch(r'[A-Za-z0-9_.-]+\.gguf', path) or not standalone_path(path)
                or path.startswith(('dflash-', 'dspark-')) or path.casefold() in names):
            continue
        size = row.get('size')
        lfs = row.get('lfs', {})
        if (type(size) is not int or size < LIMIT or lfs.get('size') != size
                or not re.fullmatch('[a-f0-9]{64}', lfs.get('sha256', ''))):
            raise ValueError(f'Invalid weight metadata for {path}')
        matches = []
        roots = set()
        for archive, tree in trees:
            leaf = tree.get(path.encode(), {}).get(b'')
            if leaf and leaf[b'length'] == size:
                matches.append(archive)
                roots.add(leaf[b'pieces root'].hex())
        if not matches:
            continue
        if len(roots) != 1:
            raise ValueError(f'Conflicting archive roots for {path}')
        yield {'path': path, 'bytes': size, 'sha256': lfs['sha256'],
               'piecesRoot': roots.pop(), 'swarms': matches}


def delivery_files(catalogue, announcements):
    pins = swarm_pins(catalogue, announcements)
    repos = [catalogue['demo'], *catalogue['entries']]
    for repo in repos:
        for file in repo.get('files', [repo]):
            pin = pins[file['sha256'], file['bytes'], file['path']]
            yield repo, {**file, **pin}
    for repo in repos:
        for file in other_variants(repo, pins):
            yield repo, file


def check(pair):
    _, file = pair
    return {**observe(pair), 'piecesRoot': file['piecesRoot'], 'swarms': file['swarms']}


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
    announcements = json.loads((DATA / 'nostrface.json').read_bytes())['entries']
    pairs = list(delivery_files(catalogue, announcements))
    with ThreadPoolExecutor(max_workers=3) as pool:
        rows = list(pool.map(check, pairs))
    print(f"{sum(row['available'] for row in rows)}/{len(rows)} range checks passed")
    args.output.write_text(json.dumps(rows, indent=2) + '\n', encoding='utf-8')
