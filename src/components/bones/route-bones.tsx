import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { Topbar } from '../topbar/topbar';
import { Bones } from './bones';
import howHead from '../../bones/how-head.bones.json';
import modelPage from '../../bones/model-page.bones.json';
import modelsHead from '../../bones/models-head.bones.json';
import profileHead from '../../bones/profile-head.bones.json';
import releaseHead from '../../bones/release-head.bones.json';
import styles from './bones.module.css';

// While a page's code loads: the real top bar, then the bones captured from the top of that page.
// Each layout repeats the wrapper the page puts around its own captured head.
export function RouteBones() {
  const { pathname } = useLocation();
  switch (pathname) {
    case '/runs':
      return (
        <Page current='runs' padded>
          <p role='status'>Opening run reports…</p>
        </Page>
      );
    case '/models':
      return (
        <Page current='models' search={false}>
          <div className='wrap'>
            <Bones name='models-head' bones={modelsHead} label='Opening models…' loading />
          </div>
        </Page>
      );
    case '/model':
      return (
        <Page current='models' padded>
          <Bones name='model-page' bones={modelPage} label='Opening the model…' loading />
        </Page>
      );
    case '/release':
      return (
        <Page padded>
          <Bones name='release-head' bones={releaseHead} label='Opening the release…' loading />
        </Page>
      );
    case '/profile':
      return (
        <Page padded>
          <Bones name='profile-head' bones={profileHead} label='Opening the profile…' loading />
        </Page>
      );
    case '/how':
      return (
        <Page current='how'>
          <div className='wrap'>
            <Bones name='how-head' bones={howHead} label='Opening How it works…' loading />
          </div>
        </Page>
      );
    default:
      return (
        <p role='status' className='wrap'>
          Opening ModelSwarm…
        </p>
      );
  }
}

function Page({ current, search, padded, children }: Parameters<typeof Topbar>[0] & { padded?: boolean; children: ReactNode }) {
  return (
    <>
      <Topbar current={current} search={search} />
      <main id='main' className={padded ? `wrap ${styles.page}` : undefined}>
        {children}
      </main>
    </>
  );
}
