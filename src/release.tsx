import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/oxanium/index.css';
import '@fontsource-variable/red-hat-mono/index.css';
import './index.css';
import { Topbar } from './components/topbar/topbar';
import { doc } from './data/content';
import { demoModel } from './data/demo-model';
import { Footer } from './sections/footer';
import { SplitDownload } from './components/split-download/split-download';
import { ArrowRightIcon, CheckIcon, FileIcon, KeyIcon } from './components/icons/icons';
import { formatBytes } from './data/catalogue';
import { SideBox } from './components/side-box/side-box';
import { ReleaseDiscussion } from './components/discussion/discussion';
import release from './data/demo-release.json';
import run from './data/qwen-llama-run.json';
import styles from './model-page.module.css';

const reportFile = { path: release.weights.path, sha256: release.weights.sha256, pieces_root: demoModel.piecesRoot, quantization: demoModel.quantization };

const pullCommand = `cli/.venv/bin/modelswarm pull '${release.release_uri}' \\
  --peer ${release.peer} --no-discovery`;

function CommandBlock({ command, label, copyLabel }: { command: string; label: string; copyLabel: string }) {
  const [copyStatus, setCopyStatus] = useState('');

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(command);
      setCopyStatus('Command copied.');
    } catch {
      setCopyStatus('Copy failed. Select the command to copy it manually.');
    }
  }

  return (
    <>
      <div className={styles.terminal}>
        <div className={styles.termBar}>
          <span>{label}</span>
          <button type='button' className='button button-small' onClick={() => void copyCommand()}>
            {copyLabel}
          </button>
        </div>
        <pre aria-label={label}>
          <code>{command}</code>
        </pre>
      </div>
      <p className={styles.copyStatus} role='status'>
        {copyStatus}
      </p>
    </>
  );
}

const hasMeasuredRun = release.release_cid === run.releaseCid && release.weights.sha256 === run.sha256;

function Release() {
  return (
    <>
      <a className='skip' href='#main'>
        Skip to content
      </a>
      <Topbar />
      <main className={`wrap ${styles.main}`} id='main'>
        <header className={styles.intro}>
          <p className={styles.crumbs}>
            <a href='./catalogue.html'>Models</a>
            <span aria-hidden='true'>/</span>
            <a href='./profile.html'>{demoModel.publisher}</a>
          </p>
          <h1>{demoModel.title}</h1>
          <p className={styles.description}>{demoModel.description}</p>
          <ul className={styles.chips} aria-label='Details'>
            <li className='chip chip-verified'>
              <CheckIcon size={13} />
              Signed release
            </li>
            <li className='chip'>
              {demoModel.format} · {demoModel.quantization}
            </li>
            <li className='chip'>{demoModel.size}</li>
            <li className='chip'>{demoModel.license}</li>
            <li className='chip'>{release.version}</li>
          </ul>
          <div className={styles.actions}>
            <SplitDownload />
            <a className='button' href={demoModel.https}>
              Download over HTTPS
            </a>
          </div>
          <p className={styles.downloadHelp}>
            Open the .torrent in a BitTorrent v2 client such as qBittorrent with libtorrent 2.x. <a href={demoModel.modelCard}>Upstream model card</a>
            {hasMeasuredRun && (
              <>
                {' '}
                · <a href='#run'>Run with llama.cpp</a>
              </>
            )}
          </p>
        </header>

        <div className={styles.layout}>
          <div className={styles.primary}>
            <section className={styles.section} aria-labelledby='files'>
              <h2 id='files'>Files</h2>
              <ul className={styles.files}>
                {release.files.map((file) => (
                  <li key={file.path}>
                    <span className={styles.fileName}>
                      <FileIcon size={14} />
                      {file.path}
                    </span>
                    <span>{formatBytes(file.size)}</span>
                  </li>
                ))}
              </ul>
            </section>

            {hasMeasuredRun && (
              <section className={styles.section} aria-labelledby='run'>
                <h2 id='run'>Run with llama.cpp</h2>
                <p>
                  Install <a href={`https://github.com/ggml-org/llama.cpp/releases/tag/${run.build}`}>llama.cpp {run.build}</a> and put <code>llama-completion</code> on
                  your PATH. Open a terminal in the folder containing the downloaded GGUF, or in the <code>snapshot</code> directory printed by ModelSwarm. You can now
                  disconnect from the network.
                </p>
                <CommandBlock command={run.command} label='Offline inference command' copyLabel='Copy run command' />
                <h3 id='run-report'>Offline run report</h3>
                <p>
                  On <time dateTime={run.date}>{run.date}</time>, the public BitTorrent peer supplied this GGUF. We checked its SHA-256 against the publisher’s signed
                  manifest. macOS blocked all network access for llama.cpp during inference.
                </p>
                <blockquote aria-label="Qwen’s answer">{run.response}</blockquote>
                <dl className={styles.facts}>
                  <div>
                    <dt>Hardware</dt>
                    <dd>{run.hardware}</dd>
                  </div>
                  <div>
                    <dt>Runtime</dt>
                    <dd>
                      llama.cpp {run.build} · {run.os}
                    </dd>
                  </div>
                  <div>
                    <dt>Generation speed</dt>
                    <dd>
                      {run.generationTokensPerSecond} tokens/s ({run.generationSteps} decode steps in {run.generationMs} ms)
                    </dd>
                  </div>
                  <div>
                    <dt>Peak resident memory</dt>
                    <dd>{Math.round(run.maxResidentBytes / 1024 ** 2)} MiB</dd>
                  </div>
                </dl>
              </section>
            )}

            <section className={styles.section} aria-labelledby='download'>
              <h2 id='download'>Verify and download with the CLI</h2>
              <p>
                Set up the CLI, Node bridge and your own reader node using the{' '}
                <a href={doc('cli/demo/README.md#pull-from-the-public-seeder')}>signed demo instructions</a>. From the ModelSwarm repository root, run this command using
                that node's RPC connection. The CLI verifies the signed announcement and prints the local snapshot path.
              </p>
              <CommandBlock command={pullCommand} label='Signed release pull command' copyLabel='Copy pull command' />
              <p>
                On a slower connection, add <code>--timeout 900</code>. Rerun the pull to resume from the saved checkpoint.
              </p>
              <p>
                Want to try the CLI without a reader node? <a href={doc('README.md#getting-started')}>Use the HTTP quickstart</a>.
              </p>
            </section>
            <ReleaseDiscussion publisher={release.publisher} releaseCid={release.release_cid} reportFile={reportFile} />
          </div>

          <div className={styles.side}>
            <aside className={styles.publisher} aria-labelledby='publisher'>
              <h2 id='publisher'>
                <KeyIcon size={15} />
                Publisher
              </h2>
              <p>The {demoModel.publisher} signed this release of Qwen’s original files.</p>
              <dl className={styles.identifiers}>
                <div>
                  <dt>Signing key</dt>
                  <dd>
                    <code>{release.publisher}</code>
                  </dd>
                </div>
                <div>
                  <dt>Release CID</dt>
                  <dd>
                    <code>{release.release_cid}</code>
                  </dd>
                </div>
                <div>
                  <dt>Version</dt>
                  <dd>
                    <code>{release.version}</code>
                  </dd>
                </div>
                <div>
                  <dt>BitTorrent v2 infohash</dt>
                  <dd>
                    <code>{release.weights.infohash_v2}</code>
                  </dd>
                </div>
                <div>
                  <dt>GGUF SHA-256</dt>
                  <dd>
                    <code>{release.weights.sha256}</code>
                  </dd>
                </div>
                <div>
                  <dt>License</dt>
                  <dd>
                    <a href={demoModel.licenseUrl}>{demoModel.license}</a>
                  </dd>
                </div>
              </dl>
              <div className={styles.publisherLinks}>
                <a className='link-arrow' href='./profile.html'>
                  Publisher profile
                  <ArrowRightIcon size={14} />
                </a>
                <a className='link-arrow' href='./demo/qwen-signed-manifest.json'>
                  View release manifest
                  <ArrowRightIcon size={14} />
                </a>
              </div>
            </aside>
            <SideBox id='reports-title' title='Run reports'>
              <p>Read or publish signed reports for this Q4_K_M GGUF through a hub that has shared this release. Each report identifies the file by both hashes.</p>
              <a href='#run-reports'>View run reports and connection status</a>
            </SideBox>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Release />
  </StrictMode>,
);
