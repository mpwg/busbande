# SPDX-License-Identifier: AGPL-3.0-or-later

FROM --platform=$BUILDPLATFORM oven/bun:1.5.0-debian@sha256:5093ee12bc622d7a9bff71ead39a6f248e68d4161646ed6a208daa9464464709 AS bun
FROM --platform=$BUILDPLATFORM rust:1.100.1-trixie@sha256:d8efef4176c256ac3b3a94cb964ce570e37906df5a818b4e8a0993a886b5932f AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
COPY crates/ crates/
COPY scripts/ scripts/
COPY web/ web/
COPY art/ art/
ARG SOURCE_REVISION=main
ARG RELEASE_TAG
RUN bun run build

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
ARG SOURCE_REVISION
LABEL org.opencontainers.image.title="Busbande" \
      org.opencontainers.image.description="Ein offline-fähiges Buspuzzle als PWA" \
      org.opencontainers.image.source="https://github.com/mpwg/busbande" \
      org.opencontainers.image.revision="$SOURCE_REVISION" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"

COPY --from=build /app/dist/ /srv/busbande/
COPY Caddyfile /etc/caddy/Caddyfile
COPY LICENSE.md /usr/share/doc/busbande/LICENSE.md

ENV XDG_DATA_HOME=/tmp/data XDG_CONFIG_HOME=/tmp/config
USER 65534:65534
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
