/**
 * A failed query in a PHP app is an exception the app can catch, as in PHP, and says what went
 * wrong. In ZIPP v0.0.37 to v0.0.57 `catch (Exception)` let it through, and it ended the request.
 */
import { describe, expect, it } from 'vitest';
import { LocalBackendTransport } from '../src/local-backend-transport';

describe('a database error in PHP', () => {
  it('is caught by each class above it, says which kind it is, and leaves the request to go on', async () => {
    const transport = new LocalBackendTransport({
      appId: 'php-errors',
      storagePrefix: 'php-errors:',
      persistStorage: false,
      runtimeUrl: '/runtime/',
      isolation: 'inline',
      binaryFiles: {},
      backend: { runtime: 'php', entry: 'index.php', mode: 'ssr' },
      databases: [{ name: 'app', engine: 'sqlite', file: 'app.db', persist: false }],
      textFiles: {
        'index.php': `<?php
$db = new PDO('sqlite:app.db');
$db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
$db->exec('CREATE TABLE users (email TEXT UNIQUE)');
$add = $db->prepare('INSERT INTO users VALUES (?)');
$add->execute(['ada@example.com']);
$said = [];
try { $add->execute(['ada@example.com']); } catch (PDOException $e) { $said['PDOException'] = [$e->getCode(), $e->errorInfo[1]]; }
try { $add->execute(['ada@example.com']); } catch (RuntimeException $e) { $said['RuntimeException'] = get_class($e); }
try { $add->execute(['ada@example.com']); } catch (Exception $e) { $said['Exception'] = $e->getMessage(); }
try { $db->query('SELECT * FROM missing'); } catch (Throwable $e) { $said['Throwable'] = $e->getCode(); }
$add->execute(['grace@example.com']);
$said['users'] = (int) $db->query('SELECT count(*) FROM users')->fetchColumn();
echo json_encode($said);`,
      },
    } as never);
    try {
      await transport.ready;
      const response = await transport.fetch({ method: 'GET', path: '/index.php', query: '', headers: {} } as never);
      const body = new TextDecoder().decode(response.body as Uint8Array);
      expect(body).toMatch(/^\{/);
      expect(JSON.parse(body)).toEqual({
        PDOException: ['23000', 19],
        RuntimeException: 'PDOException',
        Exception: expect.stringContaining('UNIQUE constraint failed: users.email'),
        Throwable: 'HY000',
        users: 2,
      });
    } finally {
      transport.dispose();
    }
  });
});
