import type { ExampleProject } from './index';
import { APP_ICON_PATH, appIconSvg } from '../lib/studioProject';
import { BOOKS, SHELF_COLOUR, SHELF_STYLE } from './readingList';
import picture from './readingList.webp';

/**
 * The reading list again, with its logic in Python.
 *
 * The same shell, pages and collection as READING_LIST, so the two can be
 * compared file by file: what changes is only what a Python app changes.
 * Python logic has no `db`, so the books here are read and not written, and
 * what the app works out is a goal for the year. Its logic is two `.py` files,
 * `index.html` naming `main.py` with `<script src>`, never inline, since
 * Python's indentation is the program, and each is a module named after its
 * file, so `main.py` reaches the helper with `from shelf import plural`. The
 * helper is listed first in the manifest's logic group, which is the order the
 * runtime loads helpers in. It is also the fixture Agent's tests use for
 * everything a Python project touches: import, preview, validation and export.
 */
export const READING_LIST_PYTHON: ExampleProject = {
  id: 'reading-list-python',
  name: 'Reading list in Python (example)',
  card: { name: 'Reading list', kind: 'Books to read', tag: 'Python', picture },
  description: 'See the books you want to read, and set a goal for the year.',
  files: [
    {
      path: 'manifest.json',
      content: JSON.stringify(
        {
          name: 'Reading list (Python)',
          version: '1.0.0',
          description: 'See the books you want to read, and set a goal for the year.',
          main: 'index.html',
          icon: APP_ICON_PATH,
          target: 'web',
          files: {
            ui: ['index.html', 'pages/home.html', 'pages/finished.html'],
            logic: ['shelf.py', 'main.py'],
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

<script src="main.py"></script>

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
  <Stack direction="horizontal" gap="md" align="center" wrap>
    <Text>{goal_label()}</Text>
    <Button variant="secondary" size="sm" @click={() => raise_goal()}>One more</Button>
  </Stack>
  <ul class="shelf">
    #each (item in books.filter(book => book.data.status !== "finished")) key={item.id}
      <li>
        <span class="spine" style:background-color={item.data.colour}></span>
        <div class="about">
          <strong>{item.data.title}</strong>
          <span>{item.data.author}</span>
        </div>
      </li>
    #empty
      <EmptyState title="Nothing left to read" description="The books are in xdb/books.xdb." />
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
      </li>
    #empty
      <EmptyState title="No books finished yet" description="A book whose status is finished is listed here." />
    #end
  </ul>
</Stack>
`,
    },
    {
      path: 'shelf.py',
      content: `# A helper module. Its name is its file name: main.py imports it as \`shelf\`.


def plural(count, word):
    if count == 1:
        return "1 " + word
    return str(count) + " " + word + "s"
`,
    },
    {
      path: 'main.py',
      content: `# Which page is showing, and the goal for the year. Every top-level name is
# state the pages read, and every def is a function they can call.
from shelf import plural

pages = [{"id": "home", "label": "To read"}, {"id": "finished", "label": "Finished"}]
page = "home"
goal = 12


def go(page_id):
    # Assigning a module-level name needs \`global\`; without it Python
    # would make a local and the page would never change.
    global page
    page = page_id


def raise_goal():
    global goal
    goal = goal + 1


def goal_label():
    return "Goal: " + plural(goal, "book") + " this year"
`,
    },
    { path: 'xdb/books.xdb', content: BOOKS },
  ],
};
