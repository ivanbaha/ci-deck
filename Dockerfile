# syntax=docker/dockerfile:1

# Both stages pin the base by digest, as the workflows pin actions; Dependabot moves them.

# The output is architecture-independent, so this stage always runs natively.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b AS build

WORKDIR /app
COPY package.json ./
COPY scripts/ scripts/
COPY src/ src/
COPY web/ web/

RUN bun run build:web

# An empty root gets only what Bun needs, at today's Alpine fixes; alpine-release lets scanners see them.
FROM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b AS rootfs

RUN mkdir -p /rootfs/etc/apk \
    && cp -r /etc/apk/keys /etc/apk/repositories /rootfs/etc/apk/ \
    && apk add --root /rootfs --initdb --no-cache --no-scripts \
        musl libgcc libstdc++ ca-certificates-bundle alpine-release \
    && rm -rf /rootfs/var \
    && install -D -m 0755 /usr/local/bin/bun /rootfs/usr/local/bin/bun \
    && printf 'root:x:0:0:root:/root:/sbin/nologin\nbun:x:1000:1000::/home/bun:/sbin/nologin\n' > /rootfs/etc/passwd \
    && printf 'root:x:0:root\nbun:x:1000:bun\n' > /rootfs/etc/group \
    && install -d -m 1777 /rootfs/tmp \
    && install -d -o 1000 -g 1000 /rootfs/data

FROM scratch

LABEL org.opencontainers.image.source="https://github.com/ivanbaha/ci-deck"
LABEL org.opencontainers.image.description="Watch and control GitLab pipelines for many repos on one page"
LABEL org.opencontainers.image.licenses="Apache-2.0"

COPY --from=rootfs /rootfs/ /

ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 \
    CI_DECK_DB=/data/ci-deck.db

# Named volumes inherit the bun ownership /data has here; the entrypoint covers bind mounts.
VOLUME /data

WORKDIR /app
COPY package.json docker-entrypoint.ts ./
COPY src/ src/
COPY web/ web/
COPY --from=build /app/public/ public/

# No USER: the entrypoint hands /data over as root, then drops to bun.
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
    CMD ["/usr/local/bin/bun", "-e", "process.exit((await fetch('http://127.0.0.1:8787/api/state')).ok ? 0 : 1)"]

# 0.0.0.0 so a published port reaches the server; publish it on 127.0.0.1.
# A --bind passed after the image name overrides this one.
ENTRYPOINT ["/usr/local/bin/bun", "/app/docker-entrypoint.ts", "--bind", "0.0.0.0"]
