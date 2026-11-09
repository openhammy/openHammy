# Making a release

For the people who publish openHammy. A release is a tag. Pushing the tag builds the image and
publishes it; nothing else does.

## What a tag does

Pushing a tag of the form `vMAJOR.MINOR.PATCH` (for example `v1.2.3`) starts
[`.github/workflows/release.yml`](../.github/workflows/release.yml), which:

1. checks that the tagged commit is on `main`;
2. builds `docker/Dockerfile` for **linux/amd64 and linux/arm64** and stamps the version into the image
   (`openhammy --version`, and the image labels);
3. pushes it to `ghcr.io/openhammy/openhammy` as `:1.2.3`, and as `:1` and `:latest` **if this is the newest
   release** (`:1` if it is the newest 1.x). A fix to an old line, such as 1.0.9 after 1.2.0, only gets
   its own number, so it cannot pull everyone back;
4. creates the GitHub release with the **message of the tag** as its notes. It does nothing if the release
   exists already, so a run can be repeated.

Tags with a suffix (`v1.2.3-rc.1`) do not match and start nothing.

## Cut one

1. Be on an up-to-date `main` whose CI is green.
2. In `CHANGELOG.md`, add the release's section (`## vX.Y.Z (YYYY-MM-DD)`), written for the people who run
   it, including anything they must do by hand and whether the compose files changed (see
   [update.md](update.md#when-the-compose-file-changes)). Merge it through a pull request.
3. Make an **annotated** tag whose message is the release notes (a lightweight tag would use the commit
   message instead), and push only that tag:

   ```sh
   git switch main && git pull
   git tag -a v1.2.3 -F release-notes.md
   git push origin v1.2.3
   ```

4. Watch the run in Actions. It takes about ten minutes.
5. Check it, from a computer that has not built the image:

   ```sh
   docker pull ghcr.io/openhammy/openhammy:1.2.3
   docker run --rm ghcr.io/openhammy/openhammy:1.2.3 openhammy --version     # 1.2.3
   docker buildx imagetools inspect ghcr.io/openhammy/openhammy:1.2.3         # linux/amd64 and linux/arm64
   ```

If the image step fails, fix the cause on `main`, delete the tag (`git push origin :refs/tags/v1.2.3`,
`git tag -d v1.2.3`) and tag again. If only the last step failed, re-run the workflow from the Actions page.
A tag that already produced a published image is not reused for a different build: make the next number.

## The first release

- **Make it `v1.0.0`.** The compose file runs `ghcr.io/openhammy/openhammy:1`, and that tag exists only
  once a 1.x release does.
- **Make the package public.** The first push creates the GHCR package private. Open it under the
  organisation's Packages, then Package settings › Change visibility › Public. Until then, nobody else can
  pull it. Also confirm that the package is linked to this repository, so the release workflow's token may
  write to it on later releases.
- **Take out the "until the first release" notes** that tell people to build from source:
  the status box at the top of [README.md](../README.md) and the note in its Quick start, and the matching
  note in [install.md](install.md). `compose.build.yaml` stays, for people who want to build.

## Keeping the pipeline healthy

Every pull request builds the image for amd64 and, under emulation, for arm64 (`ci.yml`), so a change that
breaks one architecture is found before release day. Dependabot keeps the actions, which are pinned to
commit hashes, and the base image digest up to date.
