import React from 'react';
import { useInstalled } from '../../lib/installed';
import { Icon } from './Icon';

/** "Works offline", once it is true. Drawn in a bar or a footer: it is a fact about the page, not a notice over it. */
export const WorksOffline: React.FC<{ className?: string }> = ({ className }) => {
  const offline = useInstalled((s) => s.offline);
  const news = useInstalled((s) => s.news);
  if (!offline && !news) return null;
  return (
    <span className={className} title="Agent opens and edits projects with no connection. A preview that needs more files downloads them the first time, while you are online.">
      <Icon name="check" size={13} />
      {news ?? 'Works offline'}
    </span>
  );
};
