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
                  <a href='#/how#faq'>Common questions</a>
                </div>
              </div>
              <div className={styles.steps}>
                <article>
                  <h2>Pick your file</h2>
                  <p>
                    GGUF files work with apps such as LM Studio and llama.cpp. A smaller version usually needs less memory. A file’s size alone won’t tell you whether it
                    fits.
                  </p>
                </article>
                <article>
                  <h2>Check a real run</h2>
                  <p>
                    Read <a href='#/release#run-reports'>the Qwen reports</a> for the exact file. Compare memory, speed and settings. You can share failures too.
                  </p>
                </article>
                <article>
                  <h2>Choose a source</h2>
                  <p>Download a single file directly or open a torrent to get pieces from peers. If you’re allowed to share it, keep seeding to help the next person.</p>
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
          <h2>One conversation across mirrors</h2>
          <div>
            <p>
              Publishers sign releases with their own keys. A Bitsocial community can share a release and host replies. Sites following that thread can display the same
              conversation, even when they’re run by different people.
            </p>
            <p>
              Anyone can host a copy. A saved catalogue and its reports still open when a live hub is unreachable. New replies need a connection, and downloads need a
              seeder or a working mirror.
            </p>
            <a className='link-arrow' href='#/release#run-reports'>
              Open the Qwen discussion
            </a>
            <h3>Host your own copy</h3>
            <p>
              Extract the site archive and serve the folder on any static host or add it to IPFS. It includes the catalogue and saved reports. Model weights are separate.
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
