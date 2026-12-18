// Root only to hand /data to `bun`; drops in-process so the server stays PID 1 for `docker stop`.
import { chownSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

const BUN_UID = 1000;
const BUN_GID = 1000;

if (process.getuid?.() === 0) {
    const db = process.env.CI_DECK_DB ?? '/data/ci-deck.db';

    // Never recursive: whatever else is mounted beside the database is not ours.
    for (const path of [dirname(db), db, `${db}-wal`, `${db}-shm`]) {
        try {
            if (existsSync(path)) chownSync(path, BUN_UID, BUN_GID);
        } catch {
            // A mount that refuses is left for the server to report, as it cannot write there.
        }
    }

    if (!process.setgroups || !process.setgid || !process.setuid) {
        throw new Error('This Bun cannot drop privileges, and CI Deck will not run as root.');
    }
    process.setgroups([BUN_GID]);
    process.setgid(BUN_GID);
    process.setuid(BUN_UID);
    if (process.getuid() !== BUN_UID || process.geteuid?.() !== BUN_UID) {
        throw new Error('Dropping to the bun user did not take, and CI Deck will not run as root.');
    }
}

// Imported only now, so nothing of the app ever runs as root.
await import('./src/cli.ts');
