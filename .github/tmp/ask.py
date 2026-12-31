"""One-off: ask both wordings of the planet question on every processor library. Removed once it has reported."""
import glob, hashlib, json, math, os, platform, shutil, subprocess, tempfile, time, urllib.request
win = platform.system() == 'Windows'
def get(url, name, sha):
    urllib.request.urlretrieve(url, name)
    h = hashlib.sha256()
    with open(name, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''): h.update(b)
    assert h.hexdigest() == sha, name
base = 'https://github.com/ggml-org/llama.cpp/releases/download/b13171/'
pack, sha = (('llama-b13171-bin-win-vulkan-x64.zip', '71436f810fce3195ce5f90603184cc14da31f5401c60d1624ef8c723ff74a0cd') if win
             else ('llama-b13171-bin-ubuntu-vulkan-x64.tar.gz', '40233e459624654c2d05cc4e43df51c3072be4ac255e3d83e69380fe1a2708b0'))
get(base + pack, pack, sha)
model = 'qwen2.5-0.5b-instruct-q4_k_m.gguf'
get('https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/' + model, model, '74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db')
shutil.unpack_archive(pack, 'llama')
exe = '.exe' if win else ''
app = os.path.dirname(glob.glob('llama/**/llama-completion' + exe, recursive=True)[0])
model = os.path.abspath(model)
if win: print(platform.processor(), os.cpu_count())
else: print(subprocess.run("lscpu | grep 'Model name'; nproc; grep -o -w -E 'avx2|avx512[a-z_0-9]*|amx[a-z_0-9]*' /proc/cpuinfo | sort -u | tr '\\n' ' '", shell=True, capture_output=True, text=True).stdout, flush=True)
questions = {k: v for k, v in json.load(open('cli/src/modelswarm/test-prompts.json')).items() if k.startswith('planet')}
def ask(label, folder, *extra):
    env = {**os.environ, 'LD_LIBRARY_PATH': os.path.abspath(folder)}
    log = open('log.txt', 'w+', errors='replace')
    server = subprocess.Popen([os.path.join(folder, 'llama-server' + exe), '--offline', '-m', model, '-c', '2048', '--host', '127.0.0.1', '--port', '5211', *extra], stdout=log, stderr=log, env=env)
    try:
        for _ in range(80):
            if server.poll() is not None: break
            try:
                urllib.request.urlopen('http://127.0.0.1:5211/health', timeout=2); break
            except OSError: time.sleep(0.25)
        if server.poll() is not None:
            print(f'{label}: does not start here', flush=True); return
        for name, question in questions.items():
            text = f'<|im_start|>user\n{question}<|im_end|>\n<|im_start|>assistant\n'
            body = json.dumps({'prompt': text, 'temperature': 0, 'n_predict': 40, 'n_probs': 3}).encode()
            r = json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:5211/completion', body, {'Content-Type': 'application/json'}), timeout=60))
            top = [(x['token'], round(math.exp(x['logprob']) * 100, 1)) for x in r['completion_probabilities'][1]['top_logprobs']]
            print(f"{label} | {name} | {'RIGHT' if 'jupiter' in r['content'].lower() else 'WRONG'} | {r['content']!r} {top}", flush=True)
    finally:
        server.kill(); server.wait(); log.close()
ask('default', app)
for cache in ('q8_0', 'q4_0'): ask(cache + ' cache', app, '--cache-type-k', cache, '--cache-type-v', cache, '--flash-attn', 'on')
libs = sorted(glob.glob(os.path.join(app, '*ggml-cpu-*')))
for lib in libs:
    folder = tempfile.mkdtemp()
    shutil.copytree(app, folder, dirs_exist_ok=True, symlinks=True)
    for other in libs:
        if other != lib: os.unlink(os.path.join(folder, os.path.basename(other)))
    ask('only ' + os.path.basename(lib), folder)
