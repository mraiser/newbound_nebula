# Nebula in the kit-move suite

Nebula moves onto Newbound's shared UI kit in wave 2. Newbound's kit-move
suite (`tools/kitmove/` in mraiser/newbound) proves that the move loses
nothing. Newbound's repo never names this library, so the app's part of the
suite lives here:

- `kitmove.json`: the app's config: the root control and the three dialog
  controls it opens, the docs, the library and its crate, and the one
  command the contract step may call (`info`, which only reads).
- `nebula.mjs`: the browser tasks. They click through the real page in
  headless Chrome, on disposable sandboxes.
- `ledgers/`: what the page does today, taken from `origin/main` 393ccfe
  (with Newbound's master 06b22192) before any work on the move.
  - `nebula.json`: features (from `docs/guide.md`), code review, contracts.
  - `nebula.scan.json`: the code scan.
  - `nebula.md`: the readable view.
  - `nebula.baseline.json`: calls and screens.

## Nothing real is touched

Nebula manages a real network and a system service. The tasks never run
any of that:

- Every sandbox has its own `runtime/nebula`. The tasks write a fake engine
  there (`bin/version.txt`, and a `nebula-cert` script that only prints a
  certificate's dates from a file next to it) and fake network folders
  (`networks/<name>/` with `ca.crt`, `ca.key` or `owner.txt`,
  `connection.json`, `members/<id>/info.json`), including the three kinds
  of folder `info` can't read (mraiser/newbound_nebula#9).
- Commands that would download, start a tunnel, sign with a real
  `nebula-cert` or touch systemd are answered by the task
  (`t.intercept`), never run: `releases`, `install_release`,
  `create_network`, `start`, `stop`, the `*_service` commands,
  `add_member` and `add_phone`.
- The commands that only read or write files in the sandbox's own
  `runtime/nebula` run for real: `info`, `members`, `save_config`,
  `set_boot`, `remove_member`, `port_status`, `endpoints`, `update_hosts`,
  `update_blocklist`, `set_firewall` and, on the second device,
  `join_network`.
- Every run is inside its own network namespace (`unshare -rn`): nothing
  can reach this computer's network or a real Newbound.

## Run it

From a Newbound checkout with a release build:

1. Build the `nebula` dylib with the same flowlang as the host
   (`nebula/src/api.rs` is written by Newbound's builder and ignored here:
   take it from a checkout that has the library linked, or run
   `newbound rebuild` there):

   ```bash
   (cd <this repo>/nebula && cargo build --release --features=serde_support)
   ```

2. Run the suite:

   ```bash
   KITMOVE_APP_DIRS=<this folder> python3 tools/kitmove/kitmove.py run nebula
   KITMOVE_APP_DIRS=<this folder> python3 tools/kitmove/kitmove.py check nebula --before origin/master --app-before origin/main
   ```

`check` compares the app's `origin/main` (before) with this checkout
(after). Use `--app-before` and `--app-after` to pick other refs or folders.
