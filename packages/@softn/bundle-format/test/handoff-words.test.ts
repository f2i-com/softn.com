import { describe, expect, it } from 'vitest';
import { describeHandoffFailure } from '../src/handoff';

describe('what the receiving page says when a copy did not arrive', () => {
  it('names no page it cannot know the copy came from, and says what to do', () => {
    for (const to of ['studio', 'builder', 'publish', 'runtime'] as const) {
      for (const reason of ['no-id', 'unknown', 'expired', 'wrong-destination', 'corrupt', 'storage'] as const) {
        const words = describeHandoffFailure(reason, to);
        expect(words).toMatch(/^This (copy|browser) .+\. Open it again from the page you came from, or (open its \.softn file|choose the file) here\.$/);
        expect(words).not.toMatch(/game|Agent|Builder/i);
      }
    }
  });
});
