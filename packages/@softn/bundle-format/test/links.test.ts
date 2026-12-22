import { describe, expect, it } from 'vitest';
import { appSlug, cleanIdea, ideaFromHash, ideaUrl, MAX_IDEA_LENGTH, remixFrom, withRemix } from '../src/links';

describe('an idea in a link', () => {
  it('arrives as it was typed, and stays out of what a server is sent', () => {
    const text = 'A booking page & a list:\nbikes + jobs, 100% “done” #1?';
    const url = new URL(ideaUrl('/studio/', { text, kind: 'game' }), 'https://site.test');
    expect(url.pathname + url.search).toBe('/studio/');
    expect(ideaFromHash(url.hash)).toEqual({ text, kind: 'game' });
    expect(ideaFromHash(new URL(ideaUrl('http://localhost:1422', { text: 'x', kind: 'app' })).hash)).toEqual({ text: 'x', kind: 'app' });
  });

  it('is text and nothing else, however it was written', () => {
    expect(ideaFromHash('')).toBeNull();
    expect(ideaFromHash('#idea=%20%0A%20')).toBeNull();
    expect(ideaFromHash('#top')).toBeNull();
    expect(ideaFromHash('#idea=a&kind=root')).toEqual({ text: 'a', kind: 'app' });
    expect(cleanIdea('a\u202eb\u0000c\u200bd\r\ne')).toBe('a b c d\ne');
    expect(cleanIdea('y'.repeat(MAX_IDEA_LENGTH + 5))).toHaveLength(MAX_IDEA_LENGTH);
  });
});

describe('the app a copy comes from', () => {
  it('is added to an address that has a query, a fragment or neither', () => {
    expect(withRemix('/studio/?open=/api/apps/desk/bundle.softn', 'desk')).toBe('/studio/?open=/api/apps/desk/bundle.softn&remix=desk');
    expect(withRemix('/game/#x', 'desk')).toBe('/game/?remix=desk#x');
    expect(remixFrom('?open=x&remix=desk')).toBe('desk');
  });

  it('is a directory name or it is not there', () => {
    for (const bad of ['', '-a', 'A', 'a/b', '../a', 'a b', 'a\n', 'x'.repeat(65), null, 7]) expect(appSlug(bad)).toBeNull();
    expect(remixFrom('?remix=../api')).toBeNull();
    expect(withRemix('/studio/', 'a&open=http://evil.test')).toBe('/studio/');
  });
});
