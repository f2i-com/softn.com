import '../components/runtimes/runtimes.css';
import { DemoSection } from '../components/runtimes/DemoSection';
import { DEMO_GROUPS } from '../components/runtimes/demos';

/**
 * Files from other systems, running in the page: Flash, Excel, Access, .NET, Android and, early on,
 * iPhone. These were three sections of the front page, whose ids and query names they keep.
 */
export function RuntimesPage() {
  return (
    <main id="main">
      <header className="wrap runtimes-head">
        <h1>Open older and other formats</h1>
        <p>
          Flash games, Excel sheets, Access databases, and Windows and Android apps, running here in your browser in the same
          sandbox as every other app. Nothing to install.
        </p>
      </header>
      {DEMO_GROUPS.map((group) => <DemoSection key={group.id} group={group} />)}
    </main>
  );
}
