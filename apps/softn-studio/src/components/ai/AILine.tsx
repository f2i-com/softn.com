import React from 'react';
import { openSetupFor, useAIReadiness } from './AIStatusPill';

/** Which AI will do the building, in a line under the box, with the way to change it. */
export function AILine(): React.ReactElement {
  const readiness = useAIReadiness();
  const [text, action] =
    readiness.state === 'ready' ? [`The AI is ${readiness.name}, ${readiness.model}.`, 'Change']
    : readiness.state === 'no-model' ? [`${readiness.name} has no model chosen.`, 'Choose a model']
    : readiness.state === 'unselected' ? ['No AI is chosen.', 'Choose one']
    : ['No AI connected.', 'Connect'];
  return (
    <p className="softn-make-note">
      {text}{' '}
      <button type="button" onClick={() => openSetupFor(readiness)}>{action}</button>
    </p>
  );
}
