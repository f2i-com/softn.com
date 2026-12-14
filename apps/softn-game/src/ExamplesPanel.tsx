import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronRight, Gamepad2, LayoutGrid, Search, SearchX } from 'lucide-react';
import { examples, findExamples, type GameExample } from './examples';
import { StudioDialog } from './StudioDialog';

interface ExampleProps {
  load: (example: GameExample) => void;
}

export function BrowseExamples({ open }: { open: () => void }) {
  return <button className="browse-examples" onClick={open}>
    <span className="sample-stack" aria-hidden="true">
      {[examples[4], examples[2]].map(item => <img key={item.name} src={item.preview} alt=""/>)}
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

export function ExamplesPanel({ initialSearch, load, cancel }: ExampleProps & { initialSearch: string; cancel: () => void }) {
  const [search, setSearch] = useState(initialSearch);
  const input = useRef<HTMLInputElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  // Wait for showModal() before focusing. Leave the on-screen keyboard closed on touch devices.
  useLayoutEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) input.current?.focus();
  }, []);
  const [category, setCategory] = useState('All');
  const matches = findExamples(search, category);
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
      {matches.map(item => <button key={item.name} aria-label={'Open ' + item.name} onClick={() => load(item)}>
        <img src={item.preview} loading="lazy" width="512" height="288" alt=""/>
        <strong>{item.name}<ArrowUpRight/></strong>
        <span>{item.description}</span>
      </button>)}
      {!matches.length && <div className="example-empty">
        <SearchX/><strong>No examples found</strong>
        <button onClick={() => { setCategory('All'); setSearch(''); input.current?.focus(); }}>Clear filters</button>
      </div>}
    </div>
    <div className="example-note"><span role="status">{matches.length} of {examples.length} scenes</span>
      <span>Open a scene to edit or play. Undo brings your current project back.</span></div>
  </StudioDialog>;
}
