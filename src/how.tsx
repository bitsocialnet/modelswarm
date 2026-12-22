import { SectionLink } from './components/section-head/section-head';
import { Topbar } from './components/topbar/topbar';
import { Assembly } from './sections/assembly';
import { Compare } from './sections/compare';
import { Faq } from './sections/faq';
import { Footer } from './sections/footer';
import { Proofs } from './sections/proofs';
import { Swarm } from './sections/swarm';
import { Thesis } from './sections/thesis';
import { Bones } from './components/bones/bones';
import howHead from './bones/how-head.bones.json';
import styles from './how.module.css';

export default function How() {
  return (
    <>
      <Topbar current='how' />
      <main id='main'>
        <div className='wrap'>
          <Bones name='how-head' bones={howHead} loading={false} label='Opening How it works…'>
            <div className={styles.intro}>
              <div className={styles.copy}>
                <h1>How ModelSwarm works</h1>
                <p>Find the file you want, compare real results and keep a copy you can run offline.</p>
                <div className={styles.links}>
                  <a className='button button-primary' href='#/models'>
                    Explore models
                  </a>
                  <a href='#/how#compare'>Compare projects</a>
                  <a href='#/how#faq'>Common questions</a>
                </div>
              </div>
              <div className={styles.steps}>
                <article>
                  <h2>Pick your file</h2>
                  <p>
                    Use <a href='#/runs?view=fit'>Find a fit</a> to choose a GGUF for your memory and context length. Or paste a public Hugging Face model URL into
                    search.
                  </p>
                </article>
                <article>
                  <h2>Check a real run</h2>
                  <p>
                    <a href='#/runs'>Compare runs</a> on the same machine and prompt. Check the answer as well as speed and peak memory. Use the same settings to try it
                    yourself.
                  </p>
                </article>
                <article>
                  <h2>Choose a source</h2>
                  <p>
                    Download one file directly or open a torrent. On supported files, the Mac app and CLI can use peers alongside HTTPS. Peers can see your IP address.
                  </p>
                </article>
              </div>
            </div>
          </Bones>
        </div>
        <Swarm />
        <Proofs />
        <Assembly />
        <Thesis />
        <Compare />
        <section id='mirrors' className={`wrap ${styles.mirrors}`}>
          <header>
            <SectionLink target='mirrors' label>
              Mirrors
            </SectionLink>
            <h2>Change sites. Keep the conversation.</h2>
          </header>
          <div>
            <p>
              Open the Qwen release on two independent mirrors and you can follow the same Bitsocial thread. The community node and peers with copies can serve the
              replies. As more people read the thread, those who seed it can help carry the traffic.
            </p>
            <p>
              Each mirror includes a snapshot of the thread. You can read it while the community is offline. New posts need a reachable community node, and new downloads
              need a seeder or a working file host.
            </p>
            <a className='link-arrow' href='#/release#run-reports'>
              Open the Qwen discussion
            </a>
            <h3>Host your own copy</h3>
            <p>
              Extract the site archive and serve the folder locally, on a static host or through IPFS. Search runs in your browser without a ModelSwarm server. The
              archive includes the catalogue and saved reports. Model weights are separate.
            </p>
            <p>
              <a href='https://modelswarm.org/modelswarm.zip'>Download site (.zip)</a> · <a href='https://modelswarm.org/modelswarm.zip.sha256'>SHA-256</a>
            </p>
          </div>
        </section>
        <Faq />
      </main>
      <Footer />
    </>
  );
}
