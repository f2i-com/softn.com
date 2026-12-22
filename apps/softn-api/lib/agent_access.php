<?php
declare(strict_types=1);
require_once __DIR__ . '/agent_checkpoints.php';

/**
 * Temporary grants are a separate credential domain. Nothing here changes
 * Config::isAdmin, publisher keys, Git authentication or storage policy.
 * Lock order is always grant journal, then catalogue, then app storage.
 */
final class AgentAccess
{
    private const SCOPES = ['read', 'draft', 'create', 'publish', 'listing', 'unpublish'];
    private const IDLE = 900;
    private const MAX_SESSIONS = 16;

    public static function enabled(): bool { return AgentConfig::enabled(); }
    public static function origin(): string { return AgentConfig::origin(); }

    public static function directory(): string
    {
        $dir = Config::dataDir() . '/agent-access';
        if (is_link($dir) || (!is_dir($dir) && !@mkdir($dir, 0700) && !is_dir($dir)))
            throw new ApiError(503, 'Agent storage is unavailable.');
        return $dir;
    }

    private static function secret(): string
    {
        return rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
    }

    private static function challenge(string $verifier): string
    {
        return rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');
    }

    /** Expiry is checked server-side even when the agent has no open tab. */
    private static function expired(array $session): bool
    {
        return min($session['expires'], $session['last'] + self::IDLE) <= time();
    }

    public static function checkLive(array $session): void
    {
        if (self::expired($session)) throw new ApiError(401, 'Agent access expired.');
    }

    public static function retire(array &$state, string $id): void
    {
        if (!isset($state['sessions'][$id])) throw new ApiError(404, 'Unknown session.');
        $session = $state['sessions'][$id];
        self::record($session, 'session', self::expired($session) ? 'expired' : 'revoked');
        $state['recent'][] = ['ended' => time(), 'id' => $id, 'client' => $session['client'],
            'transport' => $session['transport'], 'activity' => $session['activity']];
        $state['recent'] = array_slice($state['recent'], -10);
        unset($state['sessions'][$id]);
        AgentApps::cleanup($id);
    }

    /** Transactions are process-safe on the same local filesystem as the catalogue.
     * No network I/O or partial request bodies inside the lock. */
    public static function locked(callable $work): mixed
    {
        $dir = self::directory();
        $lock = fopen($dir . '/grants.lock', 'c');
        if (!$lock || !flock($lock, LOCK_EX)) throw new ApiError(503, 'Cannot lock agent grants.');
        try {
            $path = $dir . '/grants.json';
            $old = Catalog::readJson($path);
            $generation = self::enabled() ? AgentConfig::generation() : 'disabled';
            $state = $old;
            if (($state['generation'] ?? null) !== $generation) {
                foreach ($state['sessions'] ?? [] as $s) AgentApps::cleanup($s['id']);
                $state = ['generation' => $generation, 'owners' => [], 'pairs' => [], 'sessions' => [], 'oauth' => []];
            }
            $state['recent'] = array_values(array_filter($state['recent'] ?? [],
                static fn($entry) => $entry['ended'] > time() - 7 * 86400));
            foreach (['owners', 'pairs'] as $collection)
                foreach ($state[$collection] as $key => $item)
                    if ($item['expires'] <= time()) unset($state[$collection][$key]);
            foreach ($state['sessions'] as $session) {
                if (self::expired($session)) self::retire($state, $session['id']);
            }
            // Persist expiration independently of the requested operation. An
            // already-expired token fails below and must still release its draft.
            if ($state !== $old) Catalog::writeJson($path, $state);
            $before = $state;
            $result = $work($state);
            if ($state !== $before) Catalog::writeJson($path, $state);
            return $result;
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    /** Addresses counted at once, in attempts.json and in the MCP server's rates. */
    private const MAX_COUNTED = 2048;

    /**
     * Take one entry out of a full table that strangers' requests write to: the
     * oldest of the network that holds the most, so a flood pushes out its own
     * and the owner's entry is the last to go. Refusing at the limit instead
     * shut the owner out, and dropping the oldest of all would drop the
     * owner's. False when `$keep` holds on to every one.
     */
    public static function makeRoom(array &$table, ?callable $keep = null): bool
    {
        $held = [];
        foreach ($table as $key => $entry) if (!$keep || !$keep($entry)) $held[$entry['network'] ?? ''][] = $key;
        $most = [];
        foreach ($held as $keys) if (count($keys) > count($most)) $most = $keys;
        if ($most === []) return false;
        unset($table[$most[0]]);
        return true;
    }

    /**
     * Count a request of this kind from its address, and from its network, which
     * may make ten times as many: an address is cheap to change inside one.
     * Null when it may go on, otherwise the seconds until it may. One that is
     * refused is not counted: the network's share would then be used up by one
     * address, and its neighbours refused with it.
     */
    public static function count(array &$table, Request $req, string $purpose, int $maximum, int $period): ?int
    {
        $now = time();
        $network = Config::networkKey($req->ip);
        $shared = 0;
        $until = $now + $period;
        foreach ($table as $id => $entry) {
            // One written before entries had names says none, and is let go.
            if (($entry['expires'] ?? 0) <= $now) { unset($table[$id]); continue; }
            if (($entry['network'] ?? '') !== $network || !str_starts_with((string) $id, "$purpose:")) continue;
            $shared += $entry['count'];
            $until = min($until, $entry['expires']);
        }
        if ($shared >= 10 * $maximum) return $until - $now;
        $key = "$purpose:" . Config::limitKey($req->ip);
        if (!isset($table[$key]) && count($table) >= self::MAX_COUNTED) self::makeRoom($table);
        $table[$key] ??= ['expires' => $now + $period, 'count' => 0, 'network' => $network];
        if ($table[$key]['count'] >= $maximum) return $table[$key]['expires'] - $now;
        $table[$key]['count']++;
        return null;
    }

    /** Count before the costly password check. A separate short-lived file
     * means unauthenticated login probes never parse source diffs. */
    private static function limit(Request $req, string $purpose, int $maximum, int $period): void
    {
        $file = self::directory() . '/attempts.json';
        $lock = fopen($file . '.lock', 'c');
        if (!$lock || !flock($lock, LOCK_EX)) throw new ApiError(503, 'Cannot check access limit.');
        try {
            $values = Catalog::readJson($file);
            $wait = self::count($values, $req, $purpose, $maximum, $period);
            if ($wait !== null) throw new ApiError(429, 'Try again later.', ['retryAfter' => $wait]);
            Catalog::writeJson($file, $values);
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    public static function authenticate(Request $req, #[SensitiveParameter] string $password): void
    {
        self::limit($req, 'password', 10, 300);
        if (!AgentConfig::verify($password)) throw new ApiError(401, 'Invalid credentials.');
    }

    public static function apps(): array
    {
        $apps = [];
        foreach (Catalog::all() as $slug => $row) {
            if (!AgentApps::eligible($row)) continue;
            $apps[] = ['slug' => (string) $slug, 'name' => $row['name'], 'hidden' => (bool) $row['hidden']];
        }
        return $apps;
    }

    private const STUDIO_CLIENTS = [
        'studio' => 'Game Studio',
        'studio-game' => 'Game Studio with custom code and optional local backend',
        'studio-app' => 'App Studio with custom code and optional local backend',
    ];

    public static function studioGrant(array $session): bool
    {
        return isset(self::STUDIO_CLIENTS[$session['purpose'] ?? '']);
    }

    public static function projectGrant(array $session): bool
    {
        return self::studioGrant($session) && $session['purpose'] !== 'studio';
    }

    private static function grant(array $input, ?string $purpose = null): array
    {
        $scopes = $input['scopes'] ?? null;
        $apps = $input['apps'] ?? null;
        $minutes = $input['minutes'] ?? null;
        $autonomous = $input['autonomous'] ?? false;
        if (!is_bool($autonomous) || !in_array($minutes, [15, 60, 240], true)
            || !is_array($scopes) || !array_is_list($scopes) || !$scopes || count($scopes) > count(self::SCOPES))
            throw new ApiError(400, 'Invalid session permissions or duration.');
        foreach ($scopes as $scope) if (!in_array($scope, self::SCOPES, true)) throw new ApiError(400, 'Unknown agent scope.');
        if (array_intersect($scopes, ['draft', 'listing', 'unpublish'])) $scopes[] = 'read';
        $scopes = array_values(array_unique($scopes));
        if ($apps !== '*') {
            if (!is_array($apps) || !array_is_list($apps) || count($apps) > 128 || (!$apps && !in_array('create', $scopes, true)))
                throw new ApiError(400, 'Select apps for this session.');
            $rows = Catalog::all();
            foreach ($apps as $slug) {
                if (!is_string($slug) || !isset($rows[$slug]) || !AgentApps::eligible($rows[$slug]))
                    throw new ApiError(400, 'Select an existing local app by its exact slug.');
            }
            $apps = array_values(array_unique($apps));
        }
        $selection = compact('apps', 'scopes', 'minutes', 'autonomous');
        if ($purpose !== null) {
            if (!isset(self::STUDIO_CLIENTS[$purpose])) throw new ApiError(400, 'Unknown pairing purpose.');
            if ($apps !== [] || $minutes !== 15 || $autonomous || count($scopes) !== 2 || array_diff(['create', 'publish'], $scopes))
                throw new ApiError(400, 'Studio requires a 15-minute grant for one new project with owner review.');
            $selection['purpose'] = $purpose;
        }
        return $selection;
    }

    /** Called only inside locked(), after proof of possession. */
    public static function issue(array &$state, string $client, array $grant, string $transport, string $binding = '', string $oauthClientId = ''): array
    {
        if (count($state['sessions']) >= self::MAX_SESSIONS) throw new ApiError(429, 'End another session before starting a new one.');
        if (($grant['purpose'] ?? null) === 'checkpoint' && $transport === 'webmcp' && isset($grant['project'])) {
            $selection = ['purpose'=>'checkpoint', 'project'=>$grant['project'], 'apps'=>[], 'scopes'=>[],
                'minutes'=>60, 'autonomous'=>false];
        } else {
            $selection = self::grant($grant, $grant['purpose'] ?? null);
        }
        $token = self::secret();
        $id = bin2hex(random_bytes(16));
        $session = $selection + [
            'id' => $id, 'client' => mb_substr($client, 0, 100), 'oauthClientId' => $oauthClientId, 'transport' => $transport,
            'binding' => $binding, 'hash' => hash('sha256', $token), 'last' => time(),
            'expires' => time() + $selection['minutes'] * 60,
            'pending' => [], 'approved' => [], 'activity' => [], 'requests' => [], 'drafts' => [],
        ];
        $state['sessions'][$id] = $session;
        return ['token' => $token, 'session' => self::view($session)];
    }

    private static function view(array $session, bool $owner = false): array
    {
        $view = array_intersect_key($session, array_flip(['id', 'client', 'purpose', 'oauthClientId', 'transport', 'expires', 'apps', 'scopes', 'autonomous', 'activity']));
        if (isset($session['project'])) $view['project'] = $session['project'];
        $view['idleExpires'] = min($session['expires'], $session['last'] + self::IDLE);
        $view['pending'] = $owner ? array_values($session['pending']) : [];
        return $view;
    }

    private static function identify(array $state, #[SensitiveParameter] string $token, string $transport, string $binding): string
    {
        if (strlen($token) === 43) {
            $hash = hash('sha256', $token);
            foreach ($state['sessions'] as $s) {
                if (hash_equals($s['hash'], $hash) && $s['transport'] === $transport && $s['binding'] === $binding) {
                    self::checkLive($s);
                    return $s['id'];
                }
            }
        }
        throw new ApiError(401, 'Temporary access is missing, revoked or expired.');
    }

    private static function descriptors(array $session): array
    {
        $tools = [];
        foreach (AgentApps::tools($session) as $name => $tool) {
            if (!in_array($tool['scope'], $session['scopes'], true)) continue;
            unset($tool['scope']);
            $tools[] = ['name' => $name] + $tool;
        }
        return $tools;
    }

    public static function tools(#[SensitiveParameter] string $token, string $transport, string $binding = ''): array
    {
        return self::locked(static function (array &$state) use ($token, $transport, $binding) {
            $id = self::identify($state, $token, $transport, $binding);
            return self::descriptors($state['sessions'][$id]);
        });
    }

    private static function record(array &$session, string $name, string $status, ?string $slug = null, ?int $version = null): void
    {
        // Only record a version verified by the catalogue or the approved
        // proposal. Never copy client-supplied versions from a failed call.
        $event = ['time' => time(), 'name' => $name, 'status' => $status, 'slug' => $slug];
        if ($version !== null) $event['version'] = $version;
        $session['activity'][] = $event;
        $session['activity'] = array_slice($session['activity'], -50);
    }

    public static function call(#[SensitiveParameter] string $token, string $transport, string $binding, string $name, array $arguments, string $requestId): array
    {
        if (!preg_match('/^[A-Za-z0-9_.:-]{1,128}$/D', $requestId)) throw new ApiError(400, 'Invalid request ID.');
        $result = self::locked(static function (array &$state) use ($token, $transport, $binding, $name, $arguments, $requestId) {
            $id = self::identify($state, $token, $transport, $binding);
            $session = &$state['sessions'][$id];
            $scope = AgentApps::tools($session)[$name]['scope'] ?? null;
            if (!$scope || !in_array($scope, $session['scopes'], true)) throw new ApiError(403, 'That operation was not granted.');
            $writing = $scope !== 'read' && $name !== 'review_changes';
            $encoded = json_encode([$name, $arguments], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            if (strlen($encoded) > 262144) throw new ApiError(413, 'Tool input too large.');
            if (str_contains($encoded, $token)) throw new ApiError(400, 'Credentials cannot be tool arguments.');
            $fingerprint = hash('sha256', $encoded);
            $key = hash('sha256', $requestId);
            if (($session['window'][0] ?? 0) <= time()) $session['window'] = [time() + 60, 0];
            if (++$session['window'][1] > 120) throw new ApiError(429, 'Agent call limit reached.');
            $existing = $session['requests'][$key] ?? null;
            if ($existing) {
                if ($existing['hash'] !== $fingerprint) throw new ApiError(409, 'Request ID already used for different arguments.');
                if (isset($existing['result'])) return $existing['result'] + ['replayed' => true];
                // Pending proposals bind the request ID too. The owner can
                // approve it between delivery attempts. Always revalidate the
                // draft and its base before applying an approved retry.
                $digest = $existing['proposal'];
                if (!isset($session['pending'][$digest]) && !in_array($digest, $session['approved'], true))
                    throw new ApiError(409, 'The proposal was declined or replaced.');
            }
            if (!$existing && count($session['requests']) >= 256 && $writing) throw new ApiError(429, 'Session mutation limit reached.');
            $slug = $arguments['slug'] ?? null;
            if (!is_string($slug) || !preg_match('/^[a-z0-9-]{1,64}$/D', $slug)) $slug = null;
            try {
                $data = AgentApps::call($name, $arguments, $session, $token);
            } catch (ApiError $error) {
                self::record($session, $name, 'refused', $slug);
                return $error;
            }
            $session['last'] = time();
            $pending = !empty($data['approvalRequired']);
            self::record($session, $name, $pending ? 'pending' : 'completed', $slug, $data['version'] ?? null);
            if ($pending) {
                $session['requests'][$key] = ['hash' => $fingerprint, 'proposal' => $data['digest']];
            } elseif ($writing) {
                $entry = ['hash' => $fingerprint];
                // Store small receipts only. Never copy source or diffs into the retry log.
                $receipt = array_intersect_key($data, array_flip(['slug', 'version', 'digest', 'revision', 'hidden', 'published', 'sha256', 'url']));
                if (isset($data['app']['slug'])) $receipt['app'] = array_intersect_key($data['app'], array_flip(['slug', 'version', 'hidden']));
                $entry['result'] = $receipt;
                $session['requests'][$key] = $entry;
            }
            return $data;
        });
        if ($result instanceof ApiError) throw $result;
        return $result;
    }

    /** The one binary upload in this protocol. It only stages a private
     * draft. A separate publish_version claim binds the owner's review. */
    private static function studio(Request $req): array
    {
        if ($req->contentType() !== 'multipart/form-data') throw new ApiError(400, 'Use a multipart Studio submission.');
        $req->admitForm();
        if (array_keys($_FILES) !== ['bundle'] || !is_string($_FILES['bundle']['name'] ?? null))
            throw new ApiError(400, 'Supply one Studio bundle.');
        $file = $req->bundleFile();
        if (!$file || filesize($file) > Limits::PROJECT_BUNDLE) throw new ApiError(413, 'Submit a project of at most 12 MiB.');
        $token = $req->header('x-softn-session') ?? '';
        $result = self::locked(static function (array &$state) use ($token, $file) {
            $id = self::identify($state, $token, 'webmcp', '');
            $session = &$state['sessions'][$id];
            if (!self::studioGrant($session)) throw new ApiError(403, 'Pair Studio before submitting a project.');
            if (!self::projectGrant($session) && filesize($file) > Limits::STUDIO_BUNDLE)
                throw new ApiError(413, 'Submit a game of at most 2 MiB.');
            $session['uploads'] = ($session['uploads'] ?? 0) + 1;
            if ($session['uploads'] > 16) throw new ApiError(429, 'Studio upload limit reached.');
            $operation = $session['purpose'] === 'studio-app' ? 'stage_app' : 'stage_game';
            try {
                $receipt = AgentApps::stageStudio($file, $_POST, $session, $token);
            } catch (ApiError $error) {
                self::record($session, $operation, 'refused');
                return $error;
            }
            self::record($session, $operation, 'completed', $receipt['slug'], 0);
            $session['last'] = time();
            return $receipt;
        });
        if ($result instanceof ApiError) throw $result;
        return $result;
    }

    private static function projectSession(array $state, #[SensitiveParameter] string $token): string
    {
        $id = self::identify($state, $token, 'webmcp', '');
        if (($state['sessions'][$id]['purpose'] ?? null) !== 'checkpoint')
            throw new ApiError(403, 'Pair with a private project first.');
        return $id;
    }

    private static function checkpoint(Request $req): array
    {
        // Reject unpaired clients before decoding project data. Check again under
        // the journal lock so revocation during an upload takes effect immediately.
        $token = $req->header('x-softn-session') ?? '';
        self::locked(static fn(array $state) => self::projectSession($state, $token));
        self::limit($req, 'checkpoints', 90, 60);
        $body = $req->json();
        return self::locked(static function (array &$state) use ($token, $body) {
            $id = self::projectSession($state, $token);
            $session = &$state['sessions'][$id];
            $result = AgentCheckpoints::run($session['project'], $body, $token);
            $session['last'] = time();
            $session['project']['latest'] = $result['latest'];
            self::record($session, 'checkpoint_' . $body['op'], 'completed');
            return $result;
        });
    }

    private static function browser(Request $req): array|Response
    {
        if ($req->method !== 'POST' || $req->query) throw new ApiError(400, 'Use a POST without a query string.');
        if ($req->header('origin') !== self::origin() || !in_array($req->header('sec-fetch-site'), [null, 'same-origin'], true))
            throw new ApiError(403, 'Use the owner or agent page on this site.');
        $action = substr($req->path, strlen('/admin/agent/'));
        if ($action === 'studio') return self::studio($req);
        if ($req->contentType() !== 'application/json') throw new ApiError(400, 'Use a JSON POST.');
        if ($action === 'checkpoint') return self::checkpoint($req);
        $body = $req->json();
        if ($action === 'login') {
            self::authenticate($req, is_string($body['password'] ?? null) ? $body['password'] : '');
            return self::locked(static function (array &$state) {
                if (count($state['owners']) >= 16) array_shift($state['owners']);
                $token = self::secret();
                $expires = time() + 900;
                $state['owners'][hash('sha256', $token)] = ['expires' => $expires];
                return compact('token', 'expires');
            });
        }
        if ($action === 'pair') {
            self::limit($req, 'pair', 20, 120);
            $purpose = $body['purpose'] ?? null;
            $mode = $body['mode'] ?? null;
            if ($purpose === 'checkpoint') {
                if (!is_string($mode) || !isset(self::STUDIO_CLIENTS[$mode])) throw new ApiError(400, 'Choose a valid project type.');
            } elseif ($mode !== null || ($purpose !== null && (!is_string($purpose) || !self::studioGrant($body)))) {
                throw new ApiError(400, 'Unknown pairing purpose.');
            }
            $challenge = $body['challenge'] ?? '';
            if (!is_string($challenge) || !preg_match('/^[A-Za-z0-9_-]{43}$/D', $challenge))
                throw new ApiError(400, 'Invalid pairing challenge.');
            $network = Config::networkKey($req->ip);
            return self::locked(static function (array &$state) use ($challenge, $purpose, $mode, $network) {
                // One the owner has granted stays until its browser claims it.
                if (count($state['pairs']) >= 64 && !self::makeRoom($state['pairs'], static fn(array $pair): bool => isset($pair['grant'])))
                    throw new ApiError(429, 'Too many pairing requests.');
                $id = bin2hex(random_bytes(16));
                do { $code = strtoupper(bin2hex(random_bytes(4))); }
                while (in_array($code, array_column($state['pairs'], 'code'), true));
                $expires = time() + 120;
                $pair = compact('id', 'code', 'expires');
                if ($purpose !== null) $pair['purpose'] = $purpose;
                $client = (self::STUDIO_CLIENTS[$purpose ?? ''] ?? 'WebMCP') . ' · ' . $code;
                if ($purpose === 'checkpoint') {
                    $pair['mode'] = $mode;
                    $client = 'Private checkpoints · ' . self::STUDIO_CLIENTS[$mode] . ' · ' . $code;
                }
                $state['pairs'][$id] = $pair + compact('challenge', 'client', 'network');
                return $pair;
            });
        }
        $id = is_string($body['id'] ?? null) ? $body['id'] : '';
        if ($action === 'claim') {
            $verifier = $body['verifier'] ?? null;
            if (!is_string($verifier) || !preg_match('/^[a-zA-Z0-9._~-]{43,128}$/D', $verifier)) throw new ApiError(400, 'Invalid verifier.');
            return self::locked(static function (array &$state) use ($id, $verifier) {
                $pair = $state['pairs'][$id] ?? null;
                if (!$pair || !hash_equals($pair['challenge'], self::challenge($verifier))) throw new ApiError(403, 'Invalid or expired pairing request.');
                if (!isset($pair['grant'])) return ['waiting' => true];
                $grant = self::issue($state, $pair['client'], $pair['grant'], 'webmcp');
                unset($state['pairs'][$id]);
                if (($pair['purpose'] ?? null) === 'studio-app') $grant['categories'] = array_column(Categories::all(), 'id');
                return $grant + ['tools' => self::descriptors($grant['session'])];
            });
        }
        $token = $req->header('x-softn-session') ?? '';
        if ($action === 'call') {
            $name = $body['name'] ?? null;
            $args = $body['arguments'] ?? null;
            $requestId = $body['requestId'] ?? null;
            if (!is_string($name) || !is_array($args) || !is_string($requestId))
                throw new ApiError(400, 'Provide a tool name, arguments and request ID.');
            return ['result' => self::call($token, 'webmcp', '', $name, $args, $requestId)];
        }
        if ($action === 'stop' || $action === 'status') {
            return self::locked(static function (array &$state) use ($token, $action) {
                $id = self::identify($state, $token, 'webmcp', '');
                if ($action === 'stop') {
                    self::retire($state, $id);
                    return [];
                }
                $s = $state['sessions'][$id];
                return ['session' => self::view($s), 'tools' => self::descriptors($s)];
            });
        }
        $owner = hash('sha256', $req->header('x-softn-owner') ?? '');
        return self::locked(static function (array &$state) use ($action, $body, $id, $owner) {
            if (!isset($state['owners'][$owner])) throw new ApiError(401, 'Sign in as the site owner.');
            switch ($action) {
                case 'manage':
                    $requests = [];
                    foreach ($state['pairs'] as $pair) {
                        $requests[] = array_intersect_key($pair, array_flip(['id', 'code', 'client', 'purpose', 'mode', 'expires'])) + ['granted' => isset($pair['grant'])];
                    }
                    return ['requests' => $requests, 'apps' => self::apps(), 'projects' => AgentCheckpoints::projects(), 'recent' => array_reverse($state['recent']),
                        'sessions' => array_values(array_map(static fn($s) => self::view($s, true), $state['sessions']))];
                case 'grant':
                    $pair = $state['pairs'][$id] ?? null;
                    if (!$pair || !is_string($body['code'] ?? null) || !hash_equals($pair['code'], $body['code']))
                        throw new ApiError(400, 'Check the pairing code and try again.');
                    if (isset($pair['grant'])) throw new ApiError(409, 'This request already has a grant.');
                    if (($pair['purpose'] ?? null) === 'checkpoint') {
                        if (($body['purpose'] ?? null) !== 'checkpoint' || ($body['mode'] ?? null) !== $pair['mode']
                            || array_diff(array_keys($body), ['id','code','purpose','mode','projectId','projectName']))
                            throw new ApiError(400, 'Select one private project of the requested type.');
                        $project = AgentCheckpoints::grant($body, $pair['mode']);
                        $state['pairs'][$id]['grant'] = ['purpose'=>'checkpoint', 'project'=>$project];
                        return [];
                    }
                    // A console predating custom-code grants must never authorise one silently.
                    if ((self::projectGrant($pair) || isset($body['purpose'])) && ($body['purpose'] ?? null) !== ($pair['purpose'] ?? null))
                        throw new ApiError(400, 'Check the requested Studio project type before granting access.');
                    $state['pairs'][$id]['grant'] = self::grant($body, $pair['purpose'] ?? null);
                    return [];
                case 'download':
                case 'reject':
                case 'approve':
                    $digest = $body['digest'] ?? null;
                    if (!is_string($digest) || !isset($state['sessions'][$id]['pending'][$digest]))
                        throw new ApiError(409, 'The proposal is no longer pending.');
                    $session = &$state['sessions'][$id];
                    $proposal = $session['pending'][$digest];
                    if ($action === 'download') {
                        $file = AgentApps::download($session, $digest);
                        return Response::file($file, 'application/octet-stream', [
                            'Content-Disposition' => 'attachment; filename="draft.softn"',
                            'Content-Security-Policy' => "default-src 'none'; sandbox",
                            'Cache-Control' => 'private, no-store',
                        ]);
                    }
                    $status = $action === 'approve' ? 'approved' : 'rejected';
                    if (count($session[$status] ?? []) >= 256) throw new ApiError(429, 'Start a new session to review more changes.');
                    $session[$status][] = $digest;
                    unset($session['pending'][$digest]);
                    if ($action === 'reject') unset($session['proposals'][$proposal['slug']][$digest]);
                    self::record($session, $proposal['operation'], $status, $proposal['slug'], $proposal['version']);
                    return [];
                case 'revoke':
                    if (isset($state['pairs'][$id])) unset($state['pairs'][$id]);
                    else self::retire($state, $id);
                    return [];
                case 'logout':
                    unset($state['owners'][$owner]);
                    return [];
                default: throw new ApiError(404, 'Unknown owner operation.');
            }
        });
    }

    public static function handle(Request $req): Response
    {
        header('X-Frame-Options: DENY');
        header('Referrer-Policy: no-referrer');
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store');
        if ($req->path === '/agent') {
            if (!in_array($req->method, ['GET', 'HEAD'], true)) throw new ApiError(405, 'Use GET.');
            $path = dirname(__DIR__, 2) . '/index.html';
            if (!is_file($path)) throw new ApiError(404, 'Build the directory site first.');
            // This page boots only the management UI. Block all inline script,
            // third-party requests, frames and embeddings, including same-origin.
            $html = (string) file_get_contents($path);
            $html = preg_replace('~<script\b(?![^>]*\ssrc\s*=)[^>]*>.*?</script\s*>~is', '', $html);
            $html = preg_replace('~<!--softn:ssr-->.*?<!--/softn:ssr-->~s', '', $html);
            return Response::html($html, 200, [
                'Content-Security-Policy' => "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
                'X-Robots-Tag' => 'noindex',
            ]);
        }
        if (!self::enabled()) {
            // Once disabled, restoring an old environment file must not
            // resurrect observed grants, pending browser pairs or OAuth codes.
            if (is_file(Config::dataDir() . '/agent-access/grants.json'))
                self::locked(static fn(array &$state) => null);
            throw new ApiError(404, 'Temporary agent access is disabled.');
        }
        $origin = self::origin();
        if ($req->header('origin') !== null && $req->header('origin') !== $origin)
            throw new ApiError(403, 'Origin refused.');
        if (str_starts_with($req->path, '/admin/agent/')) {
            $result = self::browser($req);
            return $result instanceof Response ? $result : Response::json(['ok' => true] + $result);
        }
        require_once __DIR__ . '/agent_mcp.php';
        return AgentMcp::handle($req);
    }
}
