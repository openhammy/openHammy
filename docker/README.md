# docker

How openHammy is packaged. To install it, follow [docs/install.md](../docs/install.md).

| File | What it is |
|---|---|
| `Dockerfile` | One multi-stage image: builds the web app and the server, then runs the server on port 8080 with the data in `/data`. Runs as a non-root user and checks `GET /api/health`. |
| `compose.yaml` | The app plus a Tailscale container that gives it an HTTPS address. Builds the image from this repository. Every line is commented. |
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

Release images on GHCR arrive with the release pipeline (Phase 5); until then the compose file
builds the image itself.
