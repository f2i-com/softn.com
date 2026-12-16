<?php
declare(strict_types=1);

/** Only the management API reads these settings. Never import the file into
 * $_ENV, putenv(), the public config, the Vite build or a guest process. */
final class AgentConfig
{
    private static ?array $settings = null;

    private static function settings(): array
    {
        if (self::$settings !== null) return self::$settings;
        $path = getenv('SOFTN_AGENT_ENV_FILE');
        $explicit = is_string($path) && $path !== '';
        if (!$explicit) $path = Config::dataDir() . '/.env';
        $values = [];
        $names = ['SOFTN_AGENT_PASSWORD', 'SOFTN_AGENT_PASSWORD_HASH', 'SOFTN_AGENT_ORIGIN'];
        if ($explicit || file_exists($path)) {
            if (!is_file($path) || is_link($path) || !is_readable($path) || filesize($path) > 65536)
                throw new ApiError(503, 'Cannot read the agent configuration.');
            $lines = file($path, FILE_IGNORE_NEW_LINES);
            if ($lines === false) throw new ApiError(503, 'Cannot read the agent configuration.');
            foreach ($lines as $line) {
                if (!preg_match('/^\s*(?:export\s+)?(SOFTN_AGENT_[A-Z_]+)\s*=(.*)$/D', $line, $m)) continue;
                $name = $m[1];
                if (!in_array($name, $names, true)) continue;
                $value = trim($m[2]);
                if (isset($values[$name]) || str_contains($value, "\0")) throw new ApiError(503, 'Invalid agent configuration.');
                if ($value !== '' && ($value[0] === '"' || $value[0] === "'")) {
                    if (strlen($value) < 2 || !str_ends_with($value, $value[0])) throw new ApiError(503, 'Invalid quoted agent setting.');
                    $value = substr($value, 1, -1);
                }
                $values[$name] = $value;
            }
        }
        foreach ($names as $key) {
            $raw = getenv($key);
            if ($raw !== false) $values[$key] = $raw;
        }
        return self::$settings = $values;
    }

    public static function enabled(): bool
    {
        $config = self::settings();
        $password = $config['SOFTN_AGENT_PASSWORD'] ?? '';
        $hash = $config['SOFTN_AGENT_PASSWORD_HASH'] ?? '';
        if ($password !== '' && $hash !== '') throw new ApiError(503, 'Choose one agent password setting.');
        if ($hash !== '') return password_get_info($hash)['algoName'] === 'argon2id';
        return strlen($password) >= 16 && strlen($password) <= 512;
    }

    public static function verify(#[SensitiveParameter] string $password): bool
    {
        $config = self::settings();
        if (!self::enabled() || strlen($password) > 512 || $password === '') return false;
        if (($config['SOFTN_AGENT_PASSWORD_HASH'] ?? '') !== '') return password_verify($password, $config['SOFTN_AGENT_PASSWORD_HASH']);
        return hash_equals($config['SOFTN_AGENT_PASSWORD'], $password);
    }

    /** Public origin must be pinned by the operator, never inferred from
     * untrusted forwarding headers. Only PHP's loopback test server can opt out. */
    public static function origin(): string
    {
        $actual = Cors::requestOrigin();
        $configured = rtrim(self::settings()['SOFTN_AGENT_ORIGIN'] ?? '', '/');
        $local = PHP_SAPI === 'cli-server' && in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)
            && preg_match('#^http://(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]+)?$#D', $actual ?? '');
        if ($local && $configured === '') return $actual;
        if (!$actual || $actual !== $configured || (!$local && !str_starts_with($actual, 'https://')))
            throw new ApiError(403, 'Agent access requires the configured secure origin.');
        return $actual;
    }

    /** Bind persisted grants to the site and current master credential without
     * storing a password or a fast standalone password verifier in the journal. */
    public static function generation(): string
    {
        $config = self::settings();
        return hash_hmac('sha256', self::origin() . "\0" . ($config['SOFTN_AGENT_PASSWORD_HASH'] ?? '') . "\0" .
            ($config['SOFTN_AGENT_PASSWORD'] ?? ''), (string) Config::get('salt'));
    }
}
