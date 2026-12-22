import React, { useId, useState } from 'react';
import { getCategories, suggestCategory, type Category, type Subcategory } from '../../lib/api';
import { CategoriesNotice } from '../directory/Controls';
import type { CategoriesStatus } from './shared';

interface Choice {
  value: string;
  label: string;
}

/**
 * One choice of several, as chips where there is room to see them all and as
 * the browser's own list on a phone. publish.css shows one of the two. Nothing
 * here is `required`: the browser would refuse to send the form over whichever
 * of them is hidden, and could not say so.
 */
function Choices({ label, choices, value, onChoose, placeholder }: { label: string; choices: Choice[]; value: string; onChoose: (value: string) => void; placeholder?: string }): React.ReactElement {
  const name = useId();
  return (
    <>
      <label className="field publish-choice-list">
        <span className="field-label">{label}</span>
        <select value={value} onChange={(e) => onChoose(e.target.value)}>
          {placeholder && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {choices.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="publish-choice-chips">
        <legend className="field-label">{label}</legend>
        {choices.map((c) => (
          <label key={c.value} className={`pill ${value === c.value ? 'on' : ''}`}>
            <input type="radio" className="visually-hidden" name={name} value={c.value} checked={value === c.value} onChange={() => onChoose(c.value)} />
            {c.label}
          </label>
        ))}
      </fieldset>
    </>
  );
}

const named = (c: Category | Subcategory): string => `${c.name}${c.suggested ? ' (suggested)' : ''}`;

/**
 * Which category an app goes in, and which part of it. With `onCategories` a
 * visitor whose app fits none of them can suggest one and use it at once.
 */
export function CategoryPicker({
  label = 'Category',
  categories,
  onCategories,
  category,
  subcategory,
  onChange,
  categoriesError,
  onRetryCategories,
}: {
  label?: string;
  categories: Category[];
  onCategories?: (c: Category[]) => void;
  category: string;
  subcategory: string;
  onChange: (category: string, subcategory: string) => void;
} & CategoriesStatus): React.ReactElement {
  const [suggesting, setSuggesting] = useState(false);
  const [suggestAsSub, setSuggestAsSub] = useState(false);
  const [newCat, setNewCat] = useState({ name: '', description: '' });
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const selected = categories.find((c) => c.id === category) ?? null;
  const parts = selected?.subcategories ?? [];
  // The site's own first; the ones visitors suggested after them.
  const ordered = [...categories.filter((c) => !c.suggested), ...categories.filter((c) => c.suggested)];
  const nameOk = newCat.name.trim().length >= 2;

  const suggest = async () => {
    if (!onCategories || !nameOk) return;
    setSuggestError(null);
    const parentId = suggestAsSub && category ? category : undefined;
    try {
      const c = await suggestCategory(newCat.name, newCat.description, parentId);
      const subSlug = c.slug || c.id.split('/').pop() || c.id;
      let refreshed: Category[] = [];
      try {
        refreshed = await getCategories();
      } catch {
        /* the one just made is added to the list this page has */
      }
      if (refreshed.length > 0) onCategories(refreshed);
      else if (parentId) {
        const made = { id: c.id, slug: subSlug, parent: parentId, name: c.name, description: c.description, emoji: c.emoji, status: c.status, suggested: c.suggested, apps: c.apps };
        onCategories(categories.map((cat) => (cat.id === parentId ? { ...cat, subcategories: [...(cat.subcategories ?? []), made] } : cat)));
      } else onCategories(categories.some((x) => x.id === c.id) ? categories : [...categories, c]);
      if (parentId) onChange(parentId, subSlug);
      else onChange(c.id, '');
      setSuggesting(false);
      setSuggestAsSub(false);
      setNewCat({ name: '', description: '' });
    } catch (err) {
      setSuggestError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="publish-category">
      <CategoriesNotice error={categoriesError} onRetry={onRetryCategories} what="so there is none to choose yet" />
      <Choices
        label={label}
        choices={ordered.map((c) => ({ value: c.id, label: named(c) }))}
        value={category}
        onChoose={(id) => onChange(id, '')}
        placeholder="Choose one"
      />
      {parts.length > 0 && (
        <Choices
          label="Subcategory (optional)"
          choices={[{ value: '', label: 'None' }, ...parts.map((s) => ({ value: s.slug, label: named(s) }))]}
          value={subcategory}
          onChoose={(slug) => onChange(category, slug)}
        />
      )}
      {onCategories && (
        <button type="button" className="link-btn publish-suggest" aria-expanded={suggesting} onClick={() => setSuggesting((s) => !s)}>
          {suggesting ? 'Never mind' : 'None of these fit? Suggest a category'}
        </button>
      )}
      {suggesting && (
        <div
          className="suggest"
          onKeyDown={(e) => {
            // These fields are inside the publish form, and Enter in one of them would send that.
            if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement) || e.target.type !== 'text' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void suggest();
          }}
        >
          {selected && (
            <label className="check">
              <input type="checkbox" checked={suggestAsSub} onChange={(e) => setSuggestAsSub(e.target.checked)} />
              <span>Make it a subcategory of {selected.name}</span>
            </label>
          )}
          <label className="field">
            <span className="field-label">{suggestAsSub && selected ? 'New subcategory' : 'New category'}</span>
            <input type="text" value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} maxLength={32} placeholder={suggestAsSub ? 'Strategy' : 'Music toys'} />
          </label>
          <label className="field">
            <span className="field-label">What belongs in it</span>
            <input type="text" value={newCat.description} onChange={(e) => setNewCat({ ...newCat, description: e.target.value })} maxLength={120} placeholder="A line so others put the right apps here" />
          </label>
          <p className="muted">You can use it now. It is marked as suggested until the site owner approves it.</p>
          {suggestError && (
            <p className="form-error" role="alert">
              {suggestError}
            </p>
          )}
          <button type="button" className="cta" onClick={() => void suggest()} disabled={!nameOk}>
            Add it
          </button>
        </div>
      )}
    </div>
  );
}
