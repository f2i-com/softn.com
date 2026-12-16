import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronRight, Gamepad2, LayoutGrid, Play, Search, SearchX } from 'lucide-react';
import { validateProject, type GameProject } from '@softn/game';
import { examples, findExamples, type GameExample } from './examples';
import { StudioDialog } from './StudioDialog';

interface ExampleProps {
  load: (example: GameExample) => void;
}

export function BrowseExamples({ open }: { open: () => void }) {
  return <button className="browse-examples" onClick={open}>
    <span className="sample-stack" aria-hidden="true">
      {examples.filter(item => item.name === 'Skybound' || item.name === 'Manta School')
        .map(item => <img key={item.name} src={item.preview} alt=""/>)}
    </span>
    <span>Examples<small>{examples.length} scenes</small></span>
    <ChevronRight/>
  </button>;
}

export function QuickExamples({ load, browse }: ExampleProps & { browse: (query: string) => void }) {
  const [search, setSearch] = useState('');
  const matches = findExamples(search);
  return <div className="quick-examples">
    <button className="browse-all" onClick={() => browse(search)}><LayoutGrid/>Browse examples<ArrowUpRight/></button>
    <label className="search">
      <Search size={15}/>
      <input type="search" placeholder="Find an example" aria-label="Find an example" value={search}
        onChange={e => setSearch(e.target.value)} onKeyDown={e => {
          if (e.key === 'Enter' && matches.length) {
            e.preventDefault();
            e.currentTarget.closest('.quick-examples')?.querySelector<HTMLButtonElement>('.sample-list button')?.click();
          }
        }}/>
    </label>
    <div className="sample-list">
      {matches.map(item => <button key={item.name} title={item.description} onClick={() => load(item)}>
        <Gamepad2/>Load {item.name}{item.name === 'Amber Run' && ' · XDB'}
      </button>)}
      {!matches.length && <p>No examples match your search.</p>}
    </div>
  </div>;
}

interface GalleryProps extends ExampleProps {
  initialSearch: string;
  cancel: () => void;
  playing: boolean;
  preview: (sample: GameProject) => void;
}

export function ExamplesPanel({ initialSearch, load, cancel, preview, playing }: GalleryProps) {
  const [search, setSearch] = useState(initialSearch);
  const input = useRef<HTMLInputElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const [starting, setStarting] = useState('');
  const [error, setError] = useState('');
  const previous = useRef<{ name: string; scroll: number }>();
  // Restore the same gallery page after play, even in a long filtered list.
  useLayoutEffect(() => {
    if (playing || !choices.current) return;
    const last = previous.current;
    if (last) {
      choices.current.scrollTop = last.scroll;
      const button = Array.from(choices.current.querySelectorAll<HTMLButtonElement>('.sample-play'))
        .find(el => el.dataset.name === last.name);
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest' });
    } else if (window.matchMedia('(pointer: fine)').matches) input.current?.focus();
  }, [playing]);
  const [category, setCategory] = useState('All');
  const matches = findExamples(search, category);
  async function playExample(item: GameExample) {
    const gallery = choices.current;
    if (!gallery || starting) return;
    setStarting(item.name);
    setError('');
    try {
      const project = validateProject(await item.load());
      // Closing the dialog or changing a filter cancels a pending preview.
      if (choices.current !== gallery) return;
      previous.current = { name: item.name, scroll: gallery.scrollTop };
      preview(project);
    } catch {
      if (choices.current === gallery) setError('Could not load ' + item.name + '. Try again.');
    } finally {
      setStarting('');
    }
  }
  if (playing) return null;
  return <StudioDialog title="Game examples" className="example-browser" cancel={cancel}>
    <div className="example-filters">
      <label className="search">
        <Search size={16}/><input type="search" value={search} placeholder="Search by name or feature"
          aria-label="Search examples" ref={input} onChange={e => setSearch(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter' && matches.length === 1) load(matches[0]);
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              choices.current?.querySelector('button')?.focus();
            }
          }}/>
      </label>
      <div role="group" aria-label="Filter examples">
        {['All', 'Gameplay', 'Worlds', 'Animation', 'Physics', 'Rendering'].map(name =>
          <button key={name} aria-pressed={category === name} onClick={() => setCategory(name)}>{name}</button>)}
      </div>
    </div>
    <div ref={choices} key={category + ':' + search} className="example-choices">
      {matches.map(item => <div key={item.name} className="sample-card">
        <button className="sample-open" aria-label={'Open ' + item.name} title="Open in the editor" onClick={() => load(item)}>
          <img src={item.preview} loading="lazy" width="512" height="288" alt=""/>
          <strong>{item.name}<ArrowUpRight/></strong>
          <span>{item.description}</span>
        </button>
        <button className="sample-play" data-name={item.name} aria-label={'Play ' + item.name} title="Play without changing your project"
          disabled={!!starting} onClick={() => void playExample(item)}><Play fill="currentColor"/></button>
      </div>)}
      {!matches.length && <div className="example-empty">
        <SearchX/><strong>No examples found</strong>
        <button onClick={() => { setCategory('All'); setSearch(''); input.current?.focus(); }}>Clear filters</button>
      </div>}
    </div>
    <div className="example-note">
      <span role="status">{error || (starting ? 'Starting ' + starting + '…' : matches.length + ' of ' + examples.length + ' scenes')}</span>
      <span>Play to try a scene. Open it to edit. Undo restores your project.</span>
    </div>
  </StudioDialog>;
}
