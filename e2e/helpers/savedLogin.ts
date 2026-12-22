/**
 * A Chromium with one made-up login saved for a site, as a person who signed in there and
 * pressed Save has. A browser saves none by script, so it is written into a fresh profile as
 * Chromium keeps them: a row of `Login Data`, its password under the profile's own key.
 */
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium, type BrowserContext } from '@playwright/test';

export const LOGIN = { user: 'saved-owner', password: 'made-up-secret-42' };

/** Everything as Playwright starts it but what keeps the password manager from filling fields. */
const options = {
  channel: 'chromium',
  headless: true,
  serviceWorkers: 'block' as const,
  viewport: { width: 1000, height: 700 },
  // The same key on every Linux, with no keyring to ask.
  args: ['--password-store=basic'],
  ignoreDefaultArgs: ['--enable-automation', '--disable-extensions', '--disable-component-extensions-with-background-pages'],
};

/** The password as this profile keeps it; null on a system whose keys are not to be had here (macOS). */
function sealed(profile: string): Uint8Array | null {
  if (process.platform === 'linux') {
    const cipher = crypto.createCipheriv('aes-128-cbc', crypto.pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1'), Buffer.alloc(16, ' '));
    return Buffer.concat([Buffer.from('v10'), cipher.update(LOGIN.password, 'utf8'), cipher.final()]);
  }
  if (process.platform !== 'win32') return null;
  // A key of the test's own, put under the account's as Chromium puts its own.
  const key = crypto.randomBytes(32);
  const protectedKey = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Convert]::FromBase64String('${key.toString('base64')}'), $null, 'CurrentUser'))`,
  ], { encoding: 'utf8' }).stdout.trim();
  const statePath = path.join(profile, 'Local State');
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8')) as { os_crypt?: Record<string, unknown> };
  state.os_crypt = { ...state.os_crypt, encrypted_key: Buffer.concat([Buffer.from('DPAPI'), Buffer.from(protectedKey, 'base64')]).toString('base64') };
  fs.writeFileSync(statePath, JSON.stringify(state));
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  return Buffer.concat([Buffer.from('v10'), nonce, cipher.update(LOGIN.password, 'utf8'), cipher.final(), cipher.getAuthTag()]);
}

/** Run `use` in a browser that holds LOGIN for `origin`; false where no such browser can be made here. */
export async function withSavedLogin(origin: string, use: (context: BrowserContext) => Promise<void>): Promise<boolean> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-saved-login-'));
  try {
    // Chromium makes the profile's database a moment after it starts.
    const first = await chromium.launchPersistentContext(profile, options);
    const file = path.join(profile, 'Default', 'Login Data');
    for (let i = 0; i < 100 && !fs.existsSync(file); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await first.close();
    const password = sealed(profile);
    if (!password) return false;
    const nothing = Buffer.alloc(0);
    const now = (BigInt(Date.now()) + 11_644_473_600_000n) * 1000n;
    const row: Record<string, string | number | bigint | Uint8Array> = {
      origin_url: `${origin}/sign-in`, action_url: `${origin}/sign-in`, signon_realm: `${origin}/`, submit_element: '',
      username_element: 'username', username_value: LOGIN.user, password_element: 'password', password_value: password,
      date_created: now, date_last_used: now, date_password_modified: now, date_received: 0, date_last_filled: 0,
      blacklisted_by_user: 0, scheme: 0, password_type: 0, times_used: 1, skip_zero_click: 0, generation_upload_status: 0,
      sharing_notification_displayed: 0, actor_login_approved: 0, form_data: nothing, possible_username_pairs: nothing,
      moving_blocked_for: nothing, keychain_identifier: nothing, display_name: '', icon_url: '', federation_url: '',
      sender_email: '', sender_name: '', sender_profile_image_url: '',
    };
    const database = new DatabaseSync(file);
    const columns = database.prepare('PRAGMA table_info(logins)').all().map((column) => String(column.name)).filter((name) => name in row);
    database.prepare(`INSERT INTO logins (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map((name) => row[name]));
    database.close();
    const context = await chromium.launchPersistentContext(profile, options);
    try {
      await use(context);
    } finally {
      await context.close();
    }
    return true;
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
