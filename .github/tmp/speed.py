"""One-off: why is an HTTPS download slow on Windows? Removed once it has reported."""
import os, platform, shutil, subprocess, sys, tempfile, time
import libtorrent as lt
from modelswarm.engine import MIB, _web_seed, session_settings
URL = 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf'
SECONDS = float(sys.argv[1]) if len(sys.argv) > 1 else 10
print(platform.platform(), lt.__version__, flush=True)

def curl():
    r = subprocess.run(['curl', '-sL', '--max-time', str(SECONDS), '-o', os.devnull, '-w', '%{size_download} %{time_total} %{time_connect}', URL], capture_output=True, text=True)
    size, total, connect = map(float, r.stdout.split())
    print(f'curl: {size / total / 1e6:.1f} MB/s, first connect {connect * 1000:.0f} ms', flush=True)

def measure(label, **extra):
    folder = tempfile.mkdtemp(dir='.')
    session = lt.session({**session_settings(False, 0), **extra, 'alert_mask': int(lt.alert.category_t.performance_warning | lt.alert.category_t.error_notification)})
    params = lt.add_torrent_params()
    params.ti = lt.torrent_info('public/demo/qwen2.5-0.5b-instruct-q4_k_m.gguf.torrent')
    params.save_path = folder
    params.url_seeds = [_web_seed(params.ti, URL)]
    params.flags = lt.torrent_flags.default_flags | lt.torrent_flags.override_trackers | lt.torrent_flags.override_web_seeds | lt.torrent_flags.disable_dht
    params.flags &= ~(lt.torrent_flags.paused | lt.torrent_flags.auto_managed)
    handle = session.add_torrent(params)
    first, notes, deadline = None, set(), time.monotonic() + SECONDS + 10
    while time.monotonic() < deadline:
        time.sleep(0.05)
        for a in session.pop_alerts(): notes.add(type(a).__name__ + ' ' + str(a.message())[-90:])
        s = handle.status()
        if first is None and s.total_payload_download: first = (time.monotonic(), s.total_payload_download)
        if first and (time.monotonic() - first[0] > SECONDS or s.is_seeding): break
    if first:
        spent = time.monotonic() - first[0]
        print(f'{label}: {(s.total_payload_download - first[1]) / spent / 1e6:.1f} MB/s', flush=True)
    else: print(f'{label}: nothing arrived', flush=True)
    for p in handle.get_peer_info()[:3]: print('   queue', p.download_queue_length, 'rtt', p.rtt, 'pending disk', p.pending_disk_bytes, 'receive buffer', p.receive_buffer_size, 'used', p.used_receive_buffer)
    for n in list(notes)[:4]: print('   ', n)
    del handle; session.pause(); del session
    shutil.rmtree(folder, ignore_errors=True)

curl()
runs = {
    'now': {},
    'receive buffer 1 MiB': dict(recv_socket_buffer_size=MIB),
    'receive buffer 4 MiB': dict(recv_socket_buffer_size=4 * MIB),
    '8 MiB requests': dict(urlseed_max_request_bytes=8 * MIB),
    '5 requests at once': dict(urlseed_pipeline_size=5),
    '5 requests of 16 MiB': dict(urlseed_pipeline_size=5, urlseed_max_request_bytes=16 * MIB),
    '5 requests of 16 MiB, receive buffer 4 MiB': dict(urlseed_pipeline_size=5, urlseed_max_request_bytes=16 * MIB, recv_socket_buffer_size=4 * MIB),
    'no memory-mapped files': dict(mmap_file_size_cutoff=2**30),
    'now, again': {},
}
for label in list(runs)[:int(sys.argv[2]) if len(sys.argv) > 2 else None]: measure(label, **runs[label])
