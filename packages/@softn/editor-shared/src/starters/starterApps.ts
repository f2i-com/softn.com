import type { StarterApp, StarterFile } from '../webStarters';

const sources = import.meta.glob<string>('../../../../../examples/offline-web-apps/{vanilla,react,vue}/*', {
  query: '?raw', import: 'default', eager: true,
});

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** The files a person edits, with the manifest examples/offline-web-apps/build.mjs publishes the same app with. */
export function buildStarterApp(id: StarterApp['id'], name: string, description: string): StarterFile[] {
  const files = Object.entries(sources)
    .filter(([path]) => path.includes(`/${id}/`))
    .map(([path, content]) => ({ path: path.slice(path.lastIndexOf('/') + 1), content: content.replace(/\r\n/g, '\n') }));
  const page = files.find((file) => file.path === 'index.html')!;
  page.content = page.content.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(name)}</title>`);
  const paths = files.map((file) => file.path);
  const manifest = {
    engine: 2, name, description, version: '1.0.0', main: 'index.html', icon: 'icon.svg',
    files: {
      ui: ['index.html'],
      logic: paths.filter((path) => /\.(?:js|jsx|vue)$/.test(path)),
      assets: paths.filter((path) => /\.(?:css|svg)$/.test(path)),
    },
  };
  return [
    { path: 'manifest.json', content: JSON.stringify(manifest, null, 2) + '\n' },
    ...files,
    { path: 'permission.json', content: '{"permissions":{}}\n' },
  ];
}
