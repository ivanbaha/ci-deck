import { describe, expect, it } from 'bun:test';
import { PlaintextProvider, Secrets } from '../src/config/secrets.ts';
import { ConfigureError, Runtime } from '../src/core/runtime.ts';
import { WatchStore } from '../src/store/watch-store.ts';

const HOST = 'https://gitlab.example.com/';

function runtimeWithStoredToken() {
    const watchStore = WatchStore.memory();
    watchStore.saveCredential(HOST, { kind: 'plaintext', ref: 'glpat-stored' }, 'me');
    watchStore.setActiveBaseUrl(HOST);

    const secrets = new Secrets(new PlaintextProvider(), new PlaintextProvider());
    return new Runtime({ watchStore, secrets, layers: { inline: {}, file: {} } });
}

const ENV_TOKEN = 'glpat-from-the-environment';

function runtimeWithEnvToken(options: { envBaseUrl?: string; savedBaseUrl?: string } = {}) {
    const watchStore = WatchStore.memory();
    if (options.savedBaseUrl) watchStore.setActiveBaseUrl(options.savedBaseUrl);

    const inline: Record<string, string> = { GITLAB_PAT: ENV_TOKEN };
    if (options.envBaseUrl) inline.GITLAB_BASE_URL = options.envBaseUrl;

    const secrets = new Secrets(new PlaintextProvider(), new PlaintextProvider());
    return new Runtime({ watchStore, secrets, layers: { inline, file: {} } });
}

/** A GitLab stand-in that records which token reached it. */
function fakeGitLab() {
    const seen: (string | null)[] = [];
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch(request) {
            seen.push(request.headers.get('authorization'));
            return Response.json({ id: 1, username: 'me' });
        },
    });
    return { url: `http://127.0.0.1:${server.port}/`, seen, stop: () => server.stop(true) };
}

describe('Runtime.configure', () => {
    /**
     * Verifying credentials means sending the token to whatever URL arrives, so a
     * request that changes only the host must not be able to reuse the saved one.
     * This has to fail before any request goes out.
     */
    it('refuses to send a stored token to a different instance', async () => {
        const runtime = runtimeWithStoredToken();

        const attempt = runtime.configure({ baseUrl: 'https://attacker.example/' });

        await expect(attempt).rejects.toBeInstanceOf(ConfigureError);
        await expect(attempt).rejects.toThrow(/only ever sent to https:\/\/gitlab\.example\.com\//);
    });

    it('names the instance the token would have to belong to', async () => {
        const runtime = runtimeWithStoredToken();

        await expect(runtime.configure({ baseUrl: 'https://attacker.example/' }))
            .rejects.toThrow(/https:\/\/attacker\.example\//);
    });

    it('still rejects a URL that is not usable at all', async () => {
        const runtime = runtimeWithStoredToken();

        await expect(runtime.configure({ baseUrl: 'https://gitlab.example.com/g/p/-/pipelines' }))
            .rejects.toThrow(/project page/);
    });
});

/**
 * Testing sends the token exactly where saving would, so it has to refuse in
 * exactly the same places. A check that could be pointed anywhere would be a way
 * around the rule above rather than a convenience.
 */
describe('Runtime.test', () => {
    it('refuses to send a stored token to a different instance', async () => {
        const runtime = runtimeWithStoredToken();

        const attempt = runtime.test({ baseUrl: 'https://attacker.example/' });

        await expect(attempt).rejects.toBeInstanceOf(ConfigureError);
        await expect(attempt).rejects.toThrow(/only ever sent to https:\/\/gitlab\.example\.com\//);
    });

    it('rejects a URL that is not an instance root', async () => {
        const runtime = runtimeWithStoredToken();

        await expect(runtime.test({ baseUrl: 'https://gitlab.example.com/g/p/-/pipelines' }))
            .rejects.toThrow(/project page/);
    });

    it('asks for a token when there is none to fall back on', async () => {
        const runtime = new Runtime({
            watchStore: WatchStore.memory(),
            secrets: new Secrets(new PlaintextProvider(), new PlaintextProvider()),
            layers: { inline: {}, file: {} },
        });

        await expect(runtime.test({ baseUrl: HOST })).rejects.toThrow(/access token is required/);
    });

    it('lets a stored token be replaced together with its host', async () => {
        const gitlab = fakeGitLab();
        try {
            const runtime = runtimeWithStoredToken();

            await expect(runtime.test({ baseUrl: gitlab.url, token: 'glpat-other-instance' }))
                .resolves.toMatchObject({ username: 'me' });
            expect(gitlab.seen).toEqual(['Bearer glpat-other-instance']);
        } finally {
            gitlab.stop();
        }
    });
});

// The API cannot replace the environment's token, so re-pointing it would make the next start send it there.
describe('a token from the environment', () => {
    it('is not sent to a host a request names', async () => {
        const runtime = runtimeWithEnvToken({ savedBaseUrl: HOST });
        const pinned = /environment is only ever sent to https:\/\/gitlab\.example\.com\//;

        await expect(runtime.test({ baseUrl: 'https://attacker.example/' })).rejects.toThrow(pinned);
        await expect(runtime.configure({ baseUrl: 'https://attacker.example/' })).rejects.toThrow(pinned);
    });

    it('cannot be re-paired by a request that brings a token of its own', async () => {
        const runtime = runtimeWithEnvToken({ savedBaseUrl: HOST });

        await expect(runtime.configure({ baseUrl: 'https://attacker.example/', token: 'glpat-attacker' }))
            .rejects.toThrow(/GITLAB_PAT/);
    });

    it('leaves a GitLab URL from the environment alone', async () => {
        const runtime = runtimeWithEnvToken({ envBaseUrl: HOST });

        await expect(runtime.configure({ baseUrl: 'https://attacker.example/' })).rejects.toThrow(/GITLAB_BASE_URL/);
    });

    it('can still be given its first host', async () => {
        const gitlab = fakeGitLab();
        try {
            const runtime = runtimeWithEnvToken();

            await expect(runtime.test({ baseUrl: gitlab.url })).resolves.toMatchObject({ username: 'me' });
            expect(gitlab.seen).toEqual([`Bearer ${ENV_TOKEN}`]);
        } finally {
            gitlab.stop();
        }
    });
});
