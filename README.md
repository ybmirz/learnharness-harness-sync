# Harness Sync (local plugin)

This plugin commits and pushes your LearnHarness learning data and your local plugins to private GitHub repos.

## Turn it on

Go to **Settings → Community plugins**, click **Refresh**, and enable **Harness Sync**.

## Use it

- **Sync to GitHub.** Click the sidebar button. It commits any changes and pushes them to GitHub, covering the learning data folder and every plugin folder that has its own `.git`.
- **Startup check.** When the app starts, the plugin checks GitHub. If another computer has pushed newer work, a warning appears.

## Moving to another computer

It is safe as long as only one computer is in use at a time:

1. Sync on computer A.
2. On computer B, close LearnHarness, run `git pull` in `~/.config/LearnHarness/data` and in each plugin folder you want, then open the app.

The plugin never pulls while the app is running, because the app doesn't reload files changed under it. If GitHub has newer commits, sync stops and tells you to pull first.

## What is never synced

The `.gitignore` in the data folder leaves these out:
- `settings.json`, which holds provider setup specific to this computer;
- `jobs/`;
- `plugins/`, because each local plugin has its own repo;
- backups, temporary files and `usage.jsonl`.

Credentials live outside the data folder (`~/.config/LearnHarness/auth.json` and `chatgpt-credentials.json`), so they are never included. The plugin uses your normal git login (`gh auth git-credential`) and stores no tokens.

## Build

Edit `src/`, run `node build.mjs`, then restart the app.
