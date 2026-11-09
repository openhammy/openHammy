# Update openHammy

You update openHammy by pulling the new image and starting it again. Your data stays in its folder.

```sh
cd openHammy/docker
docker compose pull
docker compose up -d
```

`docker compose pull` downloads the newest release of the image, and also the newest Tailscale
container. `docker compose up -d` replaces the running containers with the new ones. It takes a few
seconds, and nobody can use openHammy while it restarts. A ride in progress on a phone keeps going,
and is saved to the server when it answers again.

To see which version is running:

```sh
docker compose exec openhammy openhammy --version
```

openHammy never updates itself. The new version is announced in
[Releases](https://github.com/openhammy/openHammy/releases).

## Before you update

1. **Read what changed.** Each release on the
   [Releases page](https://github.com/openhammy/openHammy/releases) says what is new and whether
   anything needs doing by hand. The same text is collected in the [CHANGELOG](../CHANGELOG.md).
2. **Copy your data**, if the release is a big one or you want to be safe. The steps are under
   [Back up your data](install.md#back-up-your-data).

When the server starts on a new release, it brings the database up to date by itself. Before it changes
a database that already holds data, it keeps a copy in the `backups` folder inside your data folder
(`openhammy-before-...sqlite`).

## Which release you follow

The compose file runs `ghcr.io/openhammy/openhammy:1`: the newest release whose number starts with 1.
`pull` therefore brings every 1.x update and stops before 2.0, which may ask you to do something first.

You can follow something else by setting `OPENHAMMY_VERSION` in `docker/.env`, then running
`docker compose up -d`:

| Value | You get |
|---|---|
| `1` (the default) | The newest 1.x release. A new major version (2.0) is never taken on its own. |
| `1.2.3` | Exactly that release, and nothing else until you change the line. |
| `latest` | The newest release of any version, including a new major one. |

## Go back to the release before

If a release does not work for you, put the old one back:

1. Stop openHammy: `docker compose stop`.
2. In `docker/.env`, set `OPENHAMMY_VERSION` to the number you ran before (for example `1.2.2`).
3. If you copied your data before updating, put that copy back (see
   [Back up your data](install.md#back-up-your-data)).
4. `docker compose up -d`.

Step 3 matters when the update changed the database. A release knows how to move a database forward,
not how to move it back, and an older release may not open a database that a newer one has already
changed. The copy in `backups/` that the update made on its way is such a copy.

Then tell us what went wrong, in
[Discussions › Q&A](https://github.com/openhammy/openHammy/discussions/categories/q-a) or as a
[bug report](https://github.com/openhammy/openHammy/issues/new/choose).

## When the compose file changes

The files in the `docker` folder (`compose.yaml`, `serve.json`) come with the repository, not with the
image. A release that needs a change in them says so in its notes. Then, before `docker compose up -d`:

```sh
cd openHammy
git pull
cd docker
```

Your `.env` and your data folder are not in the repository, so `git pull` leaves them alone.

## Build it yourself instead

To run the code of the repository, not a release (a change that is not released yet, or a computer that
cannot reach GitHub's container registry), add `compose.build.yaml` to every command:

```sh
git pull
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

The first build takes a few minutes. Update the same way: `git pull`, then the same command.

## If Tailscale is already on this computer

If you run the image yourself with `docker run` (see
[If Tailscale is already on this computer](install.md#if-tailscale-is-already-on-this-computer)), pull it
and create the container again with the same command as before:

```sh
docker pull ghcr.io/openhammy/openhammy:1
docker rm -f openhammy
# ...then the same "docker run" command you used to start it.
```

## The Tailscale container

`docker compose pull` also updates `tailscale/tailscale:stable`, Tailscale's own image. It follows
Tailscale's release line that gets security fixes, and it keeps its identity in your data folder, so it
signs back in by itself.
