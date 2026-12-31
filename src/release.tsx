import { SectionLink } from './components/section-head/section-head';
import { useState } from 'react';
import { demoModel } from './data/demo-model';
import { Footer } from './sections/footer';
import { ModelSources } from './components/model-sources/model-sources';
import { isDesktop } from './lib/desktop';
import { BrowserRun } from './components/browser-run/browser-run';
import { RunSetup } from './components/run-setup/run-setup';
import pinned from './data/openface.json';
import { DesktopRun } from './components/desktop/desktop-run';
import { ArrowLeftIcon, CheckIcon, FileIcon, DownloadIcon } from './components/icons/icons';
import { demoEntry, formatBytes } from './data/catalogue';
import { ReleaseDiscussion } from './components/discussion/discussion';
import { Signer } from './components/person/person';
import { personFor } from './lib/people';
import { formatDay } from './lib/day';
import release from './data/demo-release.json';
import run from './data/qwen-llama-run.json';
import { Bones } from './components/bones/bones';
import releaseHead from './bones/release-head.bones.json';
import styles from './model-page.module.css';

const { demo } = pinned;
const gguf = { ...demo, https: demoModel.https, quantization: demoModel.quantization };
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
      <div className={styles.command}>
        <pre aria-label={label}>
          <code>{command}</code>
        </pre>
        <button type='button' className='button button-small' onClick={() => void copyCommand()}>
          {copyLabel}
        </button>
      </div>
      <p className={styles.copyStatus} role='status'>
        {copyStatus}
      </p>
    </>
  );
}

const publisher = personFor(release.publisher);
const hasMeasuredRun = release.release_cid === run.releaseCid && release.weights.sha256 === run.sha256;

export default function Release() {
  const desktop = isDesktop();
  return (
    <>
      <main className={`wrap ${styles.main}`} id='main'>
        <Bones name='release-head' bones={releaseHead} loading={false} label='Opening the release…'>
          <header className={styles.intro}>
            <a className={styles.back} href='#/models'>
              <ArrowLeftIcon size={14} />
              Models
            </a>
            <Signer {...publisher}>
              <span className='meta-verified'>
                <CheckIcon size={13} />
                Signed this copy
              </span>
            </Signer>
            <div className={styles.title}>
              <h1>{demoModel.title}</h1>
              <p>
                Made by <a href={demoModel.modelCard}>{demoModel.maker}</a>
              </p>
            </div>
            <p className={styles.description}>{demoModel.description}</p>
            <ul className='meta' aria-label='Details'>
              <li>
                {demoModel.format} · {demoModel.quantization}
              </li>
              <li>{demoModel.size}</li>
              <li>{demoModel.license}</li>
              <li>{release.version}</li>
            </ul>
            {!desktop && (
              <>
                <div id='download' className={styles.actions}>
                  <a className='button button-primary' href='#/release#try'>
                    Try in your browser
                  </a>
                  <a className='button' href={demoModel.https}>
                    <DownloadIcon size={16} />
                    Download GGUF <span className={styles.size}>{demoModel.size}</span>
                  </a>
                  <a className='button button-quiet' href={demoModel.torrent} download>
                    Torrent
                  </a>
                </div>
                <p className={styles.downloadHelp}>
                  Direct download from Hugging Face. The torrent needs a BitTorrent v2 client such as qBittorrent. <a href='#/release#run'>How to run it</a>
                </p>
              </>
            )}
          </header>
        </Bones>
        <nav className={styles.sections} aria-label='On this page'>
          <a href='#/release#discussion-title'>Conversation</a>
          <a href='#/release#run-reports'>Compare runs</a>
          {!desktop && (
            <>
              <a href='#/release#try'>Try it</a>
              <a href='#/release#run'>Run offline</a>
            </>
          )}
          <a href='#/release#files'>Files</a>
        </nav>
        <div className={styles.flow}>
          {desktop && (
            <RunSetup curated repo={demo.name} revision={demo.revision} file={gguf} files={[gguf]} page='#/release'>
              {(settings, onSample) => <DesktopRun settings={settings} onSample={onSample} />}
            </RunSetup>
          )}
          <ReleaseDiscussion
            publisher={release.publisher}
            releaseCid={release.release_cid}
            reportFile={reportFile}
            aside={
              <section id='publisher' className={styles.who} aria-labelledby='publisher-title'>
                <h2 id='publisher-title'>
                  <SectionLink target='publisher'>Who signed this copy?</SectionLink>
                </h2>
                <p>
                  <a href='#/profile'>{demoModel.publisher}</a> signed these exact files. {demoModel.maker} made the model and has not signed this copy.
                </p>
                <dl className={styles.identifiers}>
                  <div>
                    <dt>Signing key</dt>
                    <dd>
                      <code>{release.publisher}</code>
                    </dd>
                  </div>
                </dl>
                <p>
                  <a href={demoModel.modelCard}>Original {demoModel.maker} files</a>
                </p>
                <details className={styles.verification}>
                  <summary>Check the file</summary>
                  <dl className={styles.identifiers}>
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
                  {!desktop && (
                    <a href='./demo/qwen-signed-manifest.json' download>
                      File manifest
                    </a>
                  )}
                </details>
              </section>
            }
          />
          {!desktop && (
            <>
              <section className={styles.section} id='try' aria-labelledby='try-title'>
                <div className={styles.heading}>
                  <h2 id='try-title'>
                    <SectionLink target='try'>Try it in your browser</SectionLink>
                  </h2>
                  <p>Ask Qwen a short question. It runs in this tab and checks the file before it answers.</p>
                </div>
                <div className={styles.block}>
                  <BrowserRun />
                </div>
              </section>
              <section className={styles.section} id='run' aria-labelledby='run-title'>
                <h2 id='run-title'>
                  <SectionLink target='run'>Run it offline</SectionLink>
                </h2>
                <p>
                  Open the downloaded GGUF in a local app such as LM Studio. If you use <a href='https://github.com/ggml-org/llama.cpp'>llama.cpp</a>, open a terminal in
                  the download folder and run this command.
                </p>
                <CommandBlock command={run.command} label='llama.cpp command' copyLabel='Copy' />
                {hasMeasuredRun && (
                  <p className={styles.note}>
                    Tested on {formatDay(run.date)} with llama.cpp {run.build} and the network blocked.
                  </p>
                )}
                <RunSetup curated repo={demo.name} revision={demo.revision} file={gguf} files={[gguf]} page='#/release'>
                  {() => null}
                </RunSetup>
              </section>
            </>
          )}
          <div className={styles.more}>
            <section aria-labelledby='files'>
              <h2 id='files' className='label'>
                <SectionLink target='files'>Files</SectionLink>
              </h2>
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
              {!desktop && <ModelSources model={demoEntry} />}
            </section>
            <section id='sharing' aria-labelledby='sharing-title'>
              <h2 id='sharing-title' className='label'>
                <SectionLink target='sharing'>Keep it available</SectionLink>
              </h2>
              <p>Leave the torrent seeding to share verified pieces. Other peers can see your IP address.</p>
              {!desktop && (
                <p>
                  <a href={demoModel.torrent} download>
                    Get the torrent
                  </a>
                </p>
              )}
              <p>
                <a href={demoModel.licenseUrl}>Read the license</a>
              </p>
            </section>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
