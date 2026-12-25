# AGENTS.md

## What this is

A Bun/TypeScript pipeline that builds an events page once a week for Rio Maior, Portugal.
[README.md](README.md) describes it.

## Working here

- `bun install`, then `bun test` (offline; the pipeline's tests run against a fake
  `claude`) and `bunx tsc --noEmit`. Both must pass before a change lands.
- Never run the collector in a loop, and keep to each site's robots.txt and
  per-host delay. A site that refuses is recorded as failed, after the retry
  through the fallback proxy (a timeout there gets up to three attempts) where
  `FALLBACK_PROXY_URL` is set (CI only), and after the one second pass at the end
  of the run for an error that may pass (never a 403 or a 429).
- The residential proxy is a fallback only: never the first try, never for a path
  a site's robots.txt disallows, never a reason to add a source. Its URL is a
  secret that only the collect step may see: never write it, or the proxy's host,
  user or password, into a file, a log, a test or an error message.
- The corpus of saved pages (collected sources, `work/`, any run output) is
  private. It is never committed; keep it under the ignored folders.

## Project knowledge

Durable knowledge about this project (architecture boundaries, the rationale
behind its rules, decisions) lives in an OKF knowledge bundle at [.wiki/](.wiki/).
**Start at [.wiki/index.md](.wiki/index.md)** and drill down; don't read the whole
bundle.

Wiki updates land in the same commit as the change, never as a follow-up, and
that includes re-pinning a page whose text still holds: run `okf.py pin <page>`
after the change's last edit to the page's sources, and check with `okf.py
stale`. `okf.py` is not in this repository: it ships with the `llm-wiki` skill
(`~/.claude/skills/llm-wiki/scripts/okf.py`, with a `requirements.txt` beside it),
and the bundle is `.wiki`, so pass `--bundle .wiki`. See
[the convention](.wiki/conventions/a-change-and-its-wiki-are-one-commit.md).
