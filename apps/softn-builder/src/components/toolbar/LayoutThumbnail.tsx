import type { StarterTemplate } from './NewProjectDialog';

/** A page layout, drawn small: what the New dialog and the start screen show of each. */
export function LayoutThumbnail({ template }: { template: StarterTemplate }) {
  return <span className="bl-starter-thumbnail" data-template={template} aria-hidden="true"><i /><i /><i /></span>;
}
