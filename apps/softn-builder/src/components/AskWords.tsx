import React from 'react';
import type { AskPart } from '@softn/bundle-format/capabilities';

/** The words of a permission question, and the app's own (its name, a site it names) each set apart from them. */
export function AskWords({ parts }: { parts: readonly AskPart[] }): React.ReactElement {
  return <>{parts.map((part, i) => (typeof part === 'string' ? part : <bdi key={i}>{part.own}</bdi>))}</>;
}
