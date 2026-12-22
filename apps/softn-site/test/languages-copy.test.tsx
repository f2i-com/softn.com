/**
 * The front page says which languages an app can be written in, once, where a developer looks for it.
 * Python is highlighted as Python (a `#` is a comment there, and `#each`
 * everywhere else).
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ForDevelopers } from '../src/components/home/ForDevelopers';
import { highlight, languageOf } from '../src/lib/highlight';
import { runsLabel } from '../src/lib/format';

const text = (element: React.ReactElement) => renderToStaticMarkup(element).replace(/<[^>]+>/g, '').replace(/&#x27;|&rsquo;/g, '’');

it('names the languages a page and a backend can be written in', () => {
  const said = text(<ForDevelopers />);
  for (const language of ['HTML', 'React', 'Vue', 'PHP', 'JavaScript', 'TypeScript', 'Rust', 'Python', 'SQLite']) expect(said).toContain(language);
});

it('highlights Python as Python and SoftN markup as markup', () => {
  const classes = (source: string, lang?: 'python' | 'softn') =>
    highlight(source, lang).map((el) => [el.props.className as string, el.props.children as string]);
  expect(classes('# a comment\nx = 1', 'python')[0]).toEqual(['tok-com', '# a comment']);
  expect(classes('def train():\n    global loss', 'python').filter(([c]) => c === 'tok-mark').map(([, t]) => t)).toEqual(['def', 'global']);
  // The default rules keep `#each` a directive rather than a comment.
  expect(classes('#each (t in tasks)')[0]).toEqual(['tok-mark', '#each']);
  expect(languageOf('logic/main.py')).toBe('python');
  expect(languageOf('logic/main.logic')).toBe('softn');
});

it('agrees the noun with the run count', () => {
  expect(runsLabel(1)).toBe('1 run');
  expect(runsLabel(0)).toBe('0 runs');
  expect(runsLabel(12)).toBe('12 runs');
});
