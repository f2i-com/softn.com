import { useEffect, useRef, useState } from 'react';
import { readDocumentTheme, resolveRuntimeBase, resolveWorkerUrl, useDemoPlayback } from './useDemoPlayback';
import examples from '../../../../../examples/offline-web-apps/catalog.json';
import { exampleLinks } from '../../lib/examples';
import { replaceQueryValue, useRoute } from '../../lib/router';
import { Arrow } from '../glyphs';

function StarterPreview({ file, name }: { file: string; name: string }) {
  const { stageRef, playing, setPlaying, handleRef, attach } = useDemoPlayback();
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'idle' | 'ready' | 'unavailable'>('idle');
  useEffect(() => {
    const el = host.current;
    if (!playing || !el) return;
    const controller = new AbortController();
    const { signal } = controller;
    const fail = () => { if (!signal.aborted) setStatus('unavailable'); };
    const mounted = import('@softn/container/mount').then(async ({ mountSoftNContainer }) => {
      if (signal.aborted) return;
      const container = await mountSoftNContainer(el, {
        source: '/examples/' + file + '.softn', appId: 'softn-starter-' + file,
        runtimeUrl: resolveRuntimeBase(), workerUrl: resolveWorkerUrl(), theme: readDocumentTheme(),
        signal, permissionMode: 'deny', persistStorage: false, onError: fail,
        onReady: () => { if (!signal.aborted) setStatus(previous => previous === 'unavailable' ? previous : 'ready'); },
      });
      if (!signal.aborted) attach(container);
      return container;
    }).catch(fail);
    return () => {
      controller.abort();
      handleRef.current = null;
      void mounted.then(container => container?.dispose()).catch(() => undefined);
    };
  }, [attach, file, handleRef, playing]);
  return (
    <div ref={stageRef} className="starter-preview" data-status={status}>
      <img src={'/examples/' + file + '.webp'} alt="" width="620" height="465" loading="lazy" decoding="async" />
      {playing && <div ref={host} className="starter-live" aria-label={name + ' preview'} role="region" />}
      {!playing && <button className="cta cta-small" type="button" onClick={() => setPlaying(true)}>Try it here</button>}
      {status === 'unavailable' && <p role="status">Live preview unavailable. Open the app in Runtime.</p>}
    </div>
  );
}

export function OfflineExamples() {
  const starter = useRoute().query.get('starter');
  const example = examples.find(item => item.id === starter) ?? examples[0];
  const bundle = `/examples/${example.file}.softn`;
  const links = exampleLinks(bundle, `/?starter=${example.id}#offline-examples`);

  return (
    <section className="band band-split starter-band" aria-labelledby="starter-heading">
      <div className="wrap" id="offline-examples">
        <div className="band-head">
          <p className="eyebrow">Editable starters</p>
          <h2 className="band-title" id="starter-heading">Try a web starter</h2>
          <p className="band-sub">Choose a working example and change its code in Agent or Builder. You can add a backend and SQLite as your app grows.</p>
          <fieldset className="starter-choices">
            <legend>Choose a framework</legend>
            {examples.map(item => (
              <label className="starter-choice" key={item.id}>
                <input type="radio" name="starter-framework" checked={item === example} onChange={() => replaceQueryValue('starter', item.id)} />
                <span>{item.framework}</span>
              </label>
            ))}
          </fieldset>
        </div>
        <div className="starter-picker">
          <article className="starter-detail" aria-labelledby="starter-name">
            <div className="starter-overview">
              <h3 id="starter-name" aria-live="polite">{example.name}</h3>
              <p>{example.description}</p>
              <code className="starter-source">{example.source}</code>
              <div className="starter-actions">
                <a className="cta cta-primary" href={links.studio} aria-label={`Open ${example.name} in Agent`}>Open in Agent <Arrow /></a>
                <a className="cta" href={links.builder} aria-label={`Open ${example.name} in Builder`}>Open in Builder <Arrow /></a>
              </div>
              <a className="starter-link" href={links.runtime} aria-label={'Run ' + example.name}>Open in Runtime <Arrow /></a>
              <a className="starter-link" href={bundle} download aria-label={`Download ${example.name}`}>Download app</a>
            </div>
            <StarterPreview key={example.file} file={example.file} name={example.name} />
          </article>
          <p className="starter-offline">To use it offline, run the app once and wait for <strong>Offline ready</strong> in your Runtime library.</p>
        </div>
      </div>
    </section>
  );
}
