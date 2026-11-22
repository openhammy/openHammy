# docker

How openHammy is packaged. To install it, follow [docs/install.md](../docs/install.md).

| File | What it is |
|---|---|
| `Dockerfile` | One multi-stage image: builds the web app and the server, then runs the server on port 8080 with the data in `/data`. Runs as a non-root user and checks `GET /api/health`. |
| `start.sh` | Starts the containers (`docker compose up -d`), waits until openHammy answers, and prints the address and a QR code of it. Explains the usual faults. `./start.sh --build` builds the image from this repository. `./start.sh --quiet` hides Docker's progress and prints only the address (and what needs doing), for scripts and agents. `./start.sh --tailscale` says how Tailscale on this computer could serve openHammy. Says so when the clone is behind its remote (`git pull` updates these files; `docker compose pull` only the image). |
| `compose.yaml` | The app plus a Tailscale container that gives it an HTTPS address. Pulls the release image from GHCR. Every line is commented. |
| `compose.local.yaml` | The app alone, on this computer only: one container, no Tailscale container, no helper. Use it instead of `compose.yaml` by putting `COMPOSE_FILE=compose.local.yaml` in `.env`; see [docs/install.md](../docs/install.md#only-openhammy-no-tailscale-container). |
| `compose.build.yaml` | Add it to `compose.yaml` (or `compose.local.yaml`) to build the image from this repository instead of pulling it. |
| `compose.tls.yaml` | The app alone, serving HTTPS from a certificate of your own (`TLS_CERT`, `TLS_KEY`), with no Tailscale. Use it instead of `compose.yaml`; see [docs/https.md](../docs/https.md). |
| `serve.json` | Tells the Tailscale container to serve HTTPS on port 443 and pass requests to the app on port 8080. |
| `.env.example` | The settings, starting with the Tailscale key. Copy it to `.env`. |

Build the image on its own, from the repository root:

```sh
docker build -f docker/Dockerfile -t openhammy .
```

For amd64 and arm64 together (a Raspberry Pi, a NAS, a Mac or a PC), with `buildx`:

```sh
docker buildx build --platform linux/amd64,linux/arm64 -f docker/Dockerfile -t openhammy .
```

Only the last stage of the Dockerfile is built for each architecture; installing, building the web
app and bundling the server run once, on the machine that builds, because their output is the same on
every architecture.

Release images are built by the release workflow when a version tag is pushed, and published as
`ghcr.io/openhammy/openhammy:X.Y.Z`, `:X` and `:latest` ([docs/release.md](../docs/release.md)).
