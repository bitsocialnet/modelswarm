import { useState } from 'react';
import { Topbar } from './components/topbar/topbar';
import { demoModel } from './data/demo-model';
import { Footer } from './sections/footer';
import { ModelSources } from './components/model-sources/model-sources';
import { isDesktop } from './lib/desktop';
import { BrowserRun } from './components/browser-run/browser-run';
import { DesktopRun } from './components/desktop/desktop-run';
import { ArrowRightIcon, CheckIcon, FileIcon, KeyIcon, DownloadIcon } from './components/icons/icons';
import { demoEntry, formatBytes } from './data/catalogue';
import { SideBox } from './components/side-box/side-box';
import { ReleaseDiscussion } from './components/discussion/discussion';
import release from './data/demo-release.json';
import run from './data/qwen-llama-run.json';
import { Bones } from './components/bones/bones';
import releaseHead from './bones/release-head.bones.json';
import styles from './model-page.module.css';

const reportFile = { path: release.weights.path, sha256: release.weights.sha256, pieces_root: demoModel.piecesRoot, quantization: demoModel.quantization };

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

export default function Release() {
  return (
    <>
      <Topbar current='release' />
      <main className={`wrap ${styles.main}`} id='main'>
        <Bones name='release-head' bones={releaseHead} loading={false} label='Opening the release…'>
          <header className={styles.intro}>
            <p className={styles.crumbs}>
              <a href='#/models'>Models</a>
              <span aria-hidden='true'>/</span>
              <a href='#/profile'>{demoModel.publisher}</a>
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

            <div id='download' className={styles.actions}>
              {!isDesktop() && (
                <a className='button button-primary' href='#/release#try'>
                  Try in browser <ArrowRightIcon size={14} />
                </a>
              )}
              {!isDesktop() && (
                <a className='button' href={demoModel.https}>
                  <DownloadIcon size={16} />
                  Download GGUF · {demoModel.size}
                </a>
              )}
              {!isDesktop() && (
                <a className='button' href={demoModel.torrent} download>
                  Download .torrent
                </a>
              )}
              <a className='link-arrow' href='#/release#run-reports'>
                Run reports <ArrowRightIcon size={14} />
              </a>
            </div>
            {!isDesktop() && (
              <p className={styles.downloadHelp}>
                Direct download from Hugging Face. The torrent needs a BitTorrent v2 client such as qBittorrent. <a href='#/release#run'>How to run it</a>
              </p>
            )}
          </header>
        </Bones>
        <div className={styles.layout}>
          <div className={styles.primary}>
            {isDesktop() ? (
              <DesktopRun />
            ) : (
              <div id='try'>
                <BrowserRun />
              </div>
            )}
            <ReleaseDiscussion publisher={release.publisher} releaseCid={release.release_cid} reportFile={reportFile} />
            {!isDesktop() && (
              <section className={styles.section} id='run'>
                <h2>Run offline</h2>
                <p>
                  Open the downloaded GGUF in a local app such as LM Studio. If you use <a href='https://github.com/ggml-org/llama.cpp'>llama.cpp</a>, open a terminal in
                  the download folder and run this command.
                </p>
                <CommandBlock command={run.command} label='llama.cpp' copyLabel='Copy command' />
                {hasMeasuredRun && (
                  <p>
                    On {run.date}, llama.cpp {run.build} answered with the network blocked. “{run.response}”
                  </p>
                )}
              </section>
            )}
            <section className={styles.section} aria-labelledby='files'>
              <h2 id='files'>Release files</h2>
              <ul className={styles.files}>
                {release.files.map((file) => (
                  <li key={file.path}>
                    <span className={styles.fileName}>
                      <FileIcon size={16} />
                      <a href={file.path === release.weights.path ? demoModel.https : demoModel.licenseUrl}>{file.path}</a>
                    </span>
                    <span>{formatBytes(file.size)}</span>
                  </li>
                ))}
              </ul>
              {!isDesktop() && <ModelSources model={demoEntry} />}
            </section>
          </div>
          <aside className={styles.side}>
            <SideBox id='publisher' title='Published by'>
              <a className='link-arrow' href='#/profile'>
                <KeyIcon size={13} /> {demoModel.publisher}
              </a>
              <p>
                The ModelSwarm project signed a copy of the original Qwen files. <a href={demoModel.modelCard}>View the source</a>
              </p>
              <details className={styles.verification}>
                <summary>Check file and publisher</summary>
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
                </dl>
                {!isDesktop() && (
                  <a href='./demo/qwen-signed-manifest.json' download>
                    File manifest
                  </a>
                )}
              </details>
            </SideBox>
            <SideBox id='sharing' title='Keep this model available'>
              <p>Leave the torrent seeding to share verified pieces. Other peers can see your IP address.</p>
              {!isDesktop() && (
                <p>
                  <a href={demoModel.torrent} download>
                    Get the torrent
                  </a>
                </p>
              )}
              <p>
                <a href={demoModel.licenseUrl}>Read the license</a>
              </p>
            </SideBox>
          </aside>
        </div>
      </main>
      <Footer />
    </>
  );
}
