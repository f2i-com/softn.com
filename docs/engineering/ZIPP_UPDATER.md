## Scheduled ZIPP runtime updates

The combined extended site includes an optional command-line updater. No HTTP endpoint installs software. The website continues using the packs pinned at build time until you opt in.

1. Deploy the extended site with its original `api/update-zipp.php`, `zipp-updates/config.json` and `zipp-updates/catalogue.json`. Keep the shipped public keys and configuration read-only for the web server. Install PHP CLI 8.1 or later with cURL, sodium, ZIP and a current CA store.
2. Run the job as a dedicated account with write access to `data/.zipp-updater/` and `zipp-updates/` on the same filesystem. Keep `data/` private. Disable script execution under `zipp-updates/` and serve its JSON with revalidation and no stale precompressed copies. The job requires outbound HTTPS access to GitHub and its release asset hosts.
3. From the site root run `php api/update-zipp.php --check`. It verifies the signed registry and reports new downloads without changing the public site. Run `php api/update-zipp.php --apply` to fetch and activate releases. Both commands exit nonzero for refused or failed updates. Reload the player to pick up changes.
4. Optionally schedule the apply command and monitor its exit status. A daily cron entry could be

```cron
17 4 * * * /usr/bin/php /var/www/softn/api/update-zipp.php --apply
```

Only runtimes in the deployed selection can be updated. The command checks the signed registry against the shipped release keys, sequence and licence policy. It verifies checksums, signed manifests and file inventories before switching the catalogue. A failed run keeps the previous catalogue active. Existing tabs can finish using the old versions. No editor, entitlement, application, database or build lock is upgraded by this command.

The browser verifies the signed registry and checks the selected update's manifest and adapter. Apps without an explicit version can fall back to the bundled pack if the update is unavailable and the signed catalogue has not revoked that pack. Apps requiring a specific version need that exact version. Offline sessions depend on what the device cached previously.

Preserve `data/.zipp-updater/accepted.json` across deployments to retain the highest accepted sequence. Deploy new site builds into a fresh directory and run the updater before switching traffic. Keep complete older versions while open clients may need them. If an update is rejected, inspect its error, correct any disk or network problem, then rerun the command. Changed licences, signing keys or adapter APIs require a reviewed site build. Never lower the sequence, replace a signed pack in place or delete state to bypass verification.
