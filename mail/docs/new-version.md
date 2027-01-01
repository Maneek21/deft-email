# Making a new version of Email

For whoever makes a version. People get only what has a tag `mail-v` with three numbers behind it, like `mail-v0.2.0`. As soon as such a tag is at GitHub, the letter `u` finds it on every computer: **the tag is the moment it goes out**. What is merged into `main` reaches a computer that has Email only then. But a team can begin with `main`: the window of Deft that sets Email up shows a line that fetches it. So nothing goes into `main` that is not ready to go out.

The tags `v1.9.0-preview.…` and their releases belong to the earlier app in `app/` and `runtime/`. Leave them alone, and never give Email such a name.

## The number

It goes up each time and is never used twice. The last part goes up for repairs, the middle one for something new, or when the form of the data changes. Then an older version cannot read the data any more, and people who go back need a backup. The form changes when a step was added to one of the lists of migrations: `workspaceSteps` in `server/store/workspace.ts`, and `migrations` in the parts of the server.

## The steps

1. On a branch, in `mail`, write the new number into `package.json` and `package-lock.json`, with one command:

   ```sh
   npm version 0.2.0 --no-git-tag-version
   ```

   The program reads it from `package.json`: the window, the settings and what assistants see all take it from there.
2. In [README.md](../README.md) write the same number into the download, into both ways to install it for a team, and into the update. Also update the default image version in `mail/compose.release.yml`. `npx vitest run test/version.test.ts` names each place in `README.md` that still says something else.
3. If the form of the data changed, say so in the pull request, and in the words of the release: what stands in `mail/docs/releases/0.3.0.md`, with the number of the version, comes first on its page. Say there that the way back is a backup from before.
4. Merge it when all checks are green, also those for Windows, Mac and Linux under "own computer". Then do step 5 at once: until the tag is there, the guide names a version that nobody can fetch.
5. The page of the pull request names the commit that it was merged as. Write that one in place of `abc1234`: `main` can have gone on meanwhile. Look whether its number is the right one, and tag it:

   ```sh
   git fetch origin
   git show abc1234:mail/package.json | grep '"version"'
   git tag -a mail-v0.2.0 -m "Email 0.2.0" abc1234
   git push origin mail-v0.2.0
   ```

   Push this one tag by its name, and never `git push --tags`.
6. Pushing a `mail-vX.Y.Z` tag automatically triggers [`.github/workflows/mail-release.yml`](../../.github/workflows/mail-release.yml), which verifies the tag matches `mail/package.json`, builds and publishes the multi-arch GHCR image (`ghcr.io/maneek21/deft-email:X.Y.Z` and `X.Y`), smoke-tests container hardening and `/healthz`, and creates/updates the GitHub Release marked **Latest**.

## What to check then

- The download in README.md opens, and `mail/package.json` in it has the new number.
- On a computer with the version before: write a draft, type `u`. The window says the new number, the draft is there, and nobody has to sign in again.
- Type `u` once more. It says that this is the newest version.
- On a test server: the steps under "Update" in README.md, and then the way back.
- `.github/workflows/mail-release.yml` succeeded and `ghcr.io/maneek21/deft-email:<version>` pulls cleanly on `amd64`/`arm64`.
- Deft has a window that sets Email up, and shows lines to type on the server. They are in `Maneek21/Deft/packages/shared/src/address-apps.ts` (`EMAIL_VERSION`). Update it to match the new tag.

## Take one back

First of all stop others from getting it, by removing the tag:

```sh
git push origin :refs/tags/mail-v0.2.0 && git tag -d mail-v0.2.0
```

From then on `u` finds the version before it. Whoever has 0.2.0 already keeps it, because Email never takes a lower number. For them make 0.2.1:

- with the fault repaired, or
- with what 0.1.0 had, if that is quicker, but only when 0.2.0 did not change the form of the data. If it did, keep those steps and take out only the fault. Otherwise 0.2.1 cannot read what 0.2.0 has written.

Until 0.2.1 is there, the guide names a version that nobody can fetch. If that takes longer than an hour, set `package.json`, `package-lock.json` and README.md back to 0.1.0 together, as in steps 1 and 2. Nothing is tagged then, and the next number is 0.2.1 all the same. Never put the tag on another commit, and never use the number again: some computers have it already and will not fetch it a second time.
