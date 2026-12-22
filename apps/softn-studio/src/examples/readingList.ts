import type { ExampleProject } from './index';
import { APP_ICON_PATH, appIconSvg } from '../lib/studioProject';
import picture from './readingList.webp';

/** The colour of the app's icon, its heading and its first book. */
export const SHELF_COLOUR = '#7a3b2e';

/** The books both versions start with, as the .xdb file holds them. */
export const BOOKS = JSON.stringify(
  {
    collection: 'books',
    records: [
      { id: 'book-1', title: 'The Left Hand of Darkness', author: 'Ursula K. Le Guin', status: 'reading', colour: SHELF_COLOUR },
      { id: 'book-2', title: 'Piranesi', author: 'Susanna Clarke', status: 'next', colour: '#2f5d62' },
      { id: 'book-3', title: 'The Summer Book', author: 'Tove Jansson', status: 'next', colour: '#b7791f' },
      { id: 'book-4', title: 'The Remains of the Day', author: 'Kazuo Ishiguro', status: 'next', colour: '#3d4f7c' },
      { id: 'book-5', title: 'A Month in the Country', author: 'J. L. Carr', status: 'finished', colour: '#4f6b3a' },
    ],
  },
  null,
  2,
);

/** How a book is drawn: a spine in its colour, the title over the author, and what can be done with it. */
export const SHELF_STYLE = `<style>
  .shelf { list-style: none; margin: 0; padding: 0; }
  .shelf li { display: flex; align-items: center; gap: 1rem; padding: .75rem 0; border-top: 1px solid #e4ddd0; }
  .spine { flex: none; width: .5rem; height: 2.75rem; border-radius: 2px; background: #8a8f98; }
  .about { flex: 1; min-width: 0; }
  .about strong { display: block; font-size: 1.0625rem; line-height: 1.35; }
  .about span, .note { color: #6b6257; font-size: .9375rem; }
  .note { margin: 0; }
</style>`;

/**
 * The example a first visit can open: a small app that is finished, one
 * collection and two pages. Every file is written out here rather than
 * generated, so what a novice opens is exactly what is reviewed, and it does
 * not change when the scaffold does. Its shapes are the scaffold's:
 * `index.html` naming its code with `<script src="main.js">` and importing
 * `pages/<slug>.html`, the same `<data>` binding, the same flat record form in
 * the .xdb. Those are the shapes the runtime is known to open, and what a new
 * project in Agent looks like.
 */
export const READING_LIST: ExampleProject = {
  id: 'reading-list',
  name: 'Reading list (example)',
  card: { name: 'Reading list', kind: 'Books to read', tag: 'JavaScript', picture },
  description: 'Keep the books you want to read, and move each one along when you finish it.',
  files: [
    {
      path: 'manifest.json',
      content: JSON.stringify(
        {
          name: 'Reading list',
          version: '1.0.0',
          description: 'Keep the books you want to read, and move each one along when you finish it.',
          main: 'index.html',
          icon: APP_ICON_PATH,
          target: 'web',
          files: {
            ui: ['index.html', 'pages/home.html', 'pages/finished.html'],
            logic: ['main.js'],
            xdb: ['xdb/books.xdb'],
            assets: [APP_ICON_PATH],
          },
          config: { theme: { mode: 'light' } },
          pages: [
            { id: 'home-page', name: 'Home', path: 'pages/home.html', route: '/' },
            { id: 'finished-page', name: 'Finished', path: 'pages/finished.html', route: '/finished' },
          ],
        },
        null,
        2,
      ),
    },
    {
      // Nothing declared: the app gets no capability until this says otherwise.
      path: 'permission.json',
      content: JSON.stringify({ permissions: {} }, null, 2),
    },
    {
      // The app's icon, in the heading's colour: without one the bundle carries a warning.
      path: APP_ICON_PATH,
      content: appIconSvg(SHELF_COLOUR),
    },
    {
      path: 'index.html',
      content: `<import HomePage from="./pages/home.html" />
<import FinishedPage from="./pages/finished.html" />

<data>
  <collection name="books" as="books" />
</data>

<script src="main.js"></script>

<App theme="light">
  <Container size="sm">
    <Stack direction="vertical" gap="lg" padding="xl">
      <Stack direction="horizontal" gap="sm" align="center" wrap>
        <Heading level={1} style:color="${SHELF_COLOUR}">Reading list</Heading>
        <Spacer />
        #each (item in pages) key={item.id}
          <Button variant={page === item.id ? "secondary" : "ghost"} size="sm" @click={() => go(item.id)}>{item.label}</Button>
        #end
      </Stack>
      #if (page === "home")
        <HomePage />
      #end
      #if (page === "finished")
        <FinishedPage />
      #end
    </Stack>
  </Container>
</App>

${SHELF_STYLE}
`,
    },
    {
      path: 'pages/home.html',
      content: `<Stack direction="vertical" gap="md">
  <Heading level={2}>To read</Heading>
  <Stack direction="horizontal" gap="sm" wrap>
    <Input :bind={title} placeholder="Title" aria-label="Title" />
    <Input :bind={author} placeholder="Author" aria-label="Author" />
    <Button style:background="${SHELF_COLOUR}" @click={() => addBook()}>Add</Button>
  </Stack>
  <ul class="shelf">
    #each (item in books.filter(book => book.data.status !== "finished")) key={item.id}
      <li>
        <span class="spine" style:background-color={item.data.colour}></span>
        <div class="about">
          <strong>{item.data.title}</strong>
          <span>{item.data.author}</span>
        </div>
        <Button variant="secondary" size="sm" @click={() => move(item.id, "finished")}>Finished</Button>
      </li>
    #empty
      <EmptyState title="Nothing left to read" description="Add the next book above." />
    #end
  </ul>
</Stack>
`,
    },
    {
      path: 'pages/finished.html',
      content: `<Stack direction="vertical" gap="md">
  <Heading level={2}>Finished</Heading>
  <ul class="shelf">
    #each (item in books.filter(book => book.data.status === "finished")) key={item.id}
      <li>
        <span class="spine" style:background-color={item.data.colour}></span>
        <div class="about">
          <strong>{item.data.title}</strong>
          <span>{item.data.author}</span>
        </div>
        <Button variant="secondary" size="sm" @click={() => move(item.id, "next")}>Read again</Button>
      </li>
    #empty
      <EmptyState title="No books finished yet" description="Press Finished beside a book and it moves here." />
    #end
  </ul>
</Stack>
`,
    },
    {
      path: 'main.js',
      content: `// Which page is showing, and what the buttons do. The books are kept in the books
// collection, which starts with what is in xdb/books.xdb.
let pages = [{ id: "home", label: "To read" }, { id: "finished", label: "Finished" }]
let page = "home"
let title = ""
let author = ""

function go(id) {
  page = id
}

function addBook() {
  if (!title.trim()) return
  db.create("books", { title: title.trim(), author: author.trim(), status: "next" })
  title = ""
  author = ""
}

function move(id, status) {
  db.update(id, { status: status })
}
`,
    },
    { path: 'xdb/books.xdb', content: BOOKS },
  ],
};
