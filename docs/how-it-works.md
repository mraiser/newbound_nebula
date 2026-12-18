# How the Nebula app works

The Nebula app is the `nebula` library, served at `/nebula/`. Its commands are Rust in a hot-loaded FFI crate (`nebula/`), generated from the store in `data/nebula/`. They drive two programs from the Nebula release: `nebula-cert` signs certificates, and `nebula` runs the tunnel. Everything the app writes lives under `runtime/nebula/`. Members are other Newbound devices or phones. The page reaches other devices through `send_<cmd>(…, peer)`, which goes over the peer link (`peer.remote`). Newbound devices find each other through Newbound, not a public lighthouse: the app collects their addresses and writes them into Nebula's `static_host_map` with `punchy` on.

## Parts

| Control | What it is |
|---|---|
| `nebula.nebula` | The page and all 25 commands. Its `init` timer runs once, 4 s after boot |
| `nebula.network` | The **New network** dialog |
| `nebula.member` | The **Add member** dialog |
| `nebula.lighthouse` | The **Lighthouse** dialog |

The page also embeds `app:tokens`, `app:home` (the ⌂ button) and `peer.peer_select` (the **Select Peer** menu, and the peer pickers in the two dialogs). The QR encoder is `_ASSETS/vendor/qrcode.js` (MIT), loaded on demand.

### Commands

| Command | Does |
|---|---|
| `info` | Engine version, OS facts (`tun`, `platform`, `systemd`, `ufw`, `http_address`, `http_port`) and every network with its state and `connection.json` |
| `releases` | Lists Nebula releases from the GitHub API with `curl` (15 newest, 20 s limit). Drops drafts and keeps `.tar.gz` and `.zip` assets |
| `install_release(url, version)` | `curl` to `bin/download.tgz` (`.zip` for a zip), `tar -xzf` (`tar -xf` for a zip) into `bin/`, checks that the engine file is there, writes `bin/version.txt`. Answers `OK` or `ERROR: …` |
| `create_network(name, subnet, port)` | `nebula-cert ca -duration 87600h`, then signs this host (`X` → `1`, group `member`), then `save_config` |
| `save_config(servicename, config)` | Renders `config.yml` from the fields and writes `connection.json`. With `use_yaml`, writes the given YAML as `config.yml` as it is, and keeps the flag and the YAML in `connection.json`. A `firewall` or `blocklist` the caller leaves out is kept from the stored `connection.json` |
| `build_config(servicename)` | Rereads `connection.json` and renders again through `save_config` |
| `port_status(port)` | Binds UDP `0.0.0.0:<port>` to see if it's free: `{bound, why}` |
| `start(servicename)` | Spawns `bin/nebula -config <config.yml>` as a child process. See "Running a tunnel" |
| `stop(servicename)` | Kills the child |
| `set_boot(servicename, enabled)` | Adds or removes the name in `start=` of `runtime/nebula/botd.properties` |
| `init` | Starts every network in `start=` |
| `install_service`, `uninstall_service`, `start_service`, `stop_service`, `restart_service` | systemd, through `sudo` (legacy). Refuse when `/run/systemd/system` is missing |
| `add_member(servicename, peer, ipaddress, groups)` | Signs a cert for a peer into `members/<peer>/`, returns `ca_crt`, `host_crt`, `host_key` |
| `join_network(…)` | On the joining peer: writes the certs, `owner.txt` and a config, through `save_config` |
| `members(servicename)` | `members/*/info.json`, with display names from `security.users`, and `not_after`/`fingerprint` read from the cert when missing |
| `remove_member(servicename, peer)` | Blocklists the member's cert fingerprint, deletes its folder, applies the list here |
| `update_blocklist(servicename, blocklist)` | Replaces the blocklist and renders again. Called on members |
| `set_firewall(servicename, mode)` | `member` or empty. Called on members |
| `endpoints(servicename, observe)` | This host's outbound address with the network port, plus the address this host observed for peer `observe` |
| `update_hosts(servicename, hosts)` | Stores the mesh map (`hosts`) and renders again |
| `add_phone(servicename, device_name, groups, pubkey)` | Signs a phone and returns its join payload |

`update_hosts`, `update_blocklist`, `set_firewall` and `remove_member` restart a running supervised tunnel (`stop`, then `start`) so the change applies at once. `save_config` doesn't.

Commands that return an object put the verdict in `data.status` (`ok`/`err`) and `data.msg`. Commands that return a string answer `OK` or start with `ERROR`. The page's `outcome()` reads both.

## Installing the engine

1. **Check for updates** calls `releases` on the device. If that fails, the browser fetches `https://api.github.com/repos/slackhq/nebula/releases` itself, with a 10 s limit. If that fails too, the page shows the error and the **Install from URL** box.
2. Pre-releases are left out. The platform list is every asset named `nebula-<platform>.tar.gz` or `.zip`.
3. The preselected platform is `info.platform`: the device's build target (`x86_64` → `amd64`, `aarch64` → `arm64`, macOS → `darwin`, mips and ppc64 with their endianness). On 32-bit ARM it asks `uname -m`: `armv6*` → `arm-6` (Pi Zero, Pi 1), `armv5*` → `arm-5`, anything else → `arm-7`, so a 32-bit Raspberry Pi OS on a 64-bit Pi gets `arm-7`, not `arm64`. A device from before `info.platform` falls back to the installed file name in `version.txt`, then `tun.os` and `tun.arch`. A different choice warns, and installing it asks to confirm.
4. `install_release` downloads and unpacks. The page then rereads `info`: on Linux, if `tun.ready` is false, it says the new engine needs `setcap` again.

## Creating a network

1. The dialog proposes `nebula<N>` (the first free N), `192.168.<100+>.X/24` and the lowest port from 4242 that no network on this instance uses. It warns if another network has the port, or if `port_status` says it's bound.
2. The dialog checks the name (`[A-Za-z0-9_-]+`), that the subnet has `X` and `/`, and that the port is a number. `create_network` itself checks none of these.
3. `create_network` writes `ca.crt`, `ca.key`, `host.crt` and `host.key` into `networks/<name>/`, and a `connection.json` with `host=0.0.0.0`, `am_lighthouse=false`, `groups=member`, `firewall=member`.

The name is used as the folder name and as the tun device name (`tun.dev`).

## The config file

`save_config` renders one template:

- `pki`: the network folder's `ca.crt`, `host.crt`, `host.key`, plus `blocklist` (the fingerprint keys of `blocklist`, 32 or more hex digits).
- `static_host_map`: each lighthouse except this host (`private_ip` → `public_ip:port`), then each entry of `hosts` except this host.
- `lighthouse`: `am_lighthouse` from the field, `interval: 60`, `hosts` = the lighthouses' private IPs.
- `listen`: `host` and `port` from the fields.
- `punchy`: `punch: true`, `respond: true`.
- `tun`: `dev: <name>`, `mtu: 1300`, `tx_queue: 500`.
- `firewall`: outbound anything. Inbound ICMP and TCP only, from `groups: [member]` when `firewall=member`, else `host: any`.

A network made before the member firewall has no `firewall` key and keeps `host: any`. Its file renders the same as before.

## Running a tunnel

`start`:

1. Refuses if `bin/nebula` or the network's `config.yml` is missing.
2. Spawns the engine with stdout and stderr piped. Both are echoed to the Newbound log, and the last 4,000 characters are kept in `globals.nebulaservices.<name>.log`.
3. Waits 700 ms. If the process has already exited, it answers `err` with `details` (the log) and a `reason`:
   - `tun_permission`: the log mentions tun/utun/wintun/adapter and a permission error. The answer includes `tun`, the per-OS fix.
   - `port_in_use`: "address already in use".
   - `exited`: anything else.
4. Otherwise answers `ok` with the pid.

The child is kept in `NEBULA_CHILDREN` (in memory, keyed by name). `info` reports `supervised` from it, and `running` when supervised or the systemd unit is active.

When the engine exits by itself after running at least 5 s, and `stop` didn't end it, `start` fires `app NOTIFY` with kind `nebula.stopped` (title "*name* stopped", level `error`, link `../nebula/index.html`). The kind is declared in `_ASSETS/alerts.json` and is off by default.

`info.tun` says what this OS needs before the engine can create its device:

| OS | `ready` when | Fix shown |
|---|---|---|
| Linux | Newbound runs as root, or `getcap` shows `cap_net_admin` on the engine | `sudo setcap cap_net_admin=+ep <engine>` |
| macOS | Newbound runs as root (`id -u`) | `sudo <engine> -config <config.yml>`, run in Terminal |
| Windows | `net session` succeeds (elevated) | Text only: run Newbound as administrator, keep `wintun.dll` next to `nebula.exe` |
| Other | Newbound runs as root | `sudo <engine> -config <config.yml>` |

**Start at boot** writes `start=` in `runtime/nebula/botd.properties`, keeping every other line. The `init` timer runs 4 s after boot and calls `start` for each name in `start=`.

The systemd path renders `_ASSETS/service.txt` (`ExecStart=<root>/bin/nebula -config <root>/networks/<name>/config.yml`, `Restart=on-failure`), then `sudo mv` to `/etc/systemd/system/<name>.service`, `daemon-reload` and `enable`. The page shows those controls only when `info.systemd` is true. Each command reads the exit status, not stderr.

## Adding a Newbound member

The page does this in steps, from the owner's page:

0. `info` on the peer: when the peer already has a network of that name that isn't this one (its own, or one from another owner), the page stops there and signs nothing.
1. `add_member` on the owner: signs `members/<peer>/host.crt` and `host.key` with the CA. On a `firewall=member` network it adds `member` to the groups. On a failed signing it removes the folder. It writes `info.json` (`ip_address`, `groups`) and returns the CA cert, the member cert and the member key.
2. `join_network` on the peer (`send_join_network(…, target)`): writes `ca.crt`, `host.crt`, `host.key`, `owner.txt` (the owner's peer id) and a config with the lighthouses from the page. It refuses, and changes nothing, when `networks/<name>/` holds a `ca.key` (reason `name_taken_own`: the peer owns a network of that name) or a different `ca.crt` (reason `name_taken`). The same network again (the same `ca.crt`) is fine.
3. `members` again, then `syncMesh(quiet)`.

The member key passes through the owner's browser page on its way to the peer. The page proposes the lowest host number from 2 that no member, lighthouse or this host uses. `add_member` doesn't check the address.

## The mesh

`syncMesh` builds one map, overlay IP → list of `ip:port`, without a lighthouse:

1. `endpoints(name, "")` on the owner: the owner's outbound address. It's found by connecting a UDP socket to `8.8.8.8:80`, which sends nothing.
2. For each Newbound member (phones are skipped):
   - `endpoints(name, member)` on the owner: the address the owner's peer layer recorded for that member (its user record's `address`), with the network port.
   - `endpoints(name, owner)` on the member: the member's outbound address, and the address it recorded for the owner.
3. `update_hosts(name, map)` on every member and on the owner. `save_config` writes the map into `static_host_map`.
4. `pushPolicy`: `update_blocklist` (when the list isn't empty) and `set_firewall` (when the network has a mode) on every member.
   On one member they run one after the other, because both rewrite its `connection.json` and `config.yml`. Members run at the same time.

Failures are collected per peer and shown in one message. Every answer counts, even one whose handling throws, so **Sync mesh** always comes back. A member that doesn't answer takes the peer network about 40 s per step to give up on: after 5 s the status strip names who the sync is waiting for, and after 3 minutes (a dropped page connection never answers) it stops waiting and says so. After **Add member** the strip keeps "syncing the mesh…" until the sync ends, then shows the result.

## Phones

`add_phone` (owner only) has two modes, named as in the enrollment contract: Mode A, where Newbound makes the phone's key, and Mode B2, where the phone makes its own key and sends only the public key.

1. Checks the name (1 to 64 characters) and, in B2 mode, the public key: a PEM `NEBULA X25519 PUBLIC KEY` holding 32 bytes. `pubkey_fingerprint` is SHA-256 of those 32 bytes, lowercase hex.
2. Collects lighthouses with a public address: this host when `am_lighthouse` and `public_address` are set (the network port is added when missing), and each lighthouse entry with a `public_ip`. With none, it refuses with `reason: no_lighthouse`.
3. Picks the first free address from `.2` to `.254`, skipping this host, the lighthouses and every member. The subnet must be in the `…X/<prefix>` form.
4. Groups are `member,phone` plus extras (`[A-Za-z0-9_-]`).
5. Signs in a temporary folder `.add-phone-<id>` inside the network folder (mode 0700 on Unix), reads the key, and deletes the folder. B2 signs the phone's public key with `-in-pub`, so no private key is made.
6. Records `members/phone-<slug>-<hex>/` with `host.crt` and `info.json` (`kind: phone`, `mode: a` or `b2`, name, IP, groups, `added`, `not_after`, `fingerprint`).
7. Returns the payload: `v: 1`, `kind` (`join` or `cert`), `network`, `ca_fingerprint`, `owner {name, peer_id}`, `newbound_url` (`http://<this host's overlay IP>:<http_port>`), `lighthouses`, `static_hosts` (from `hosts`), `created`, `device_name`, `ip`, `groups`, `ca`, `cert`, then `key` (A) or `pubkey_fingerprint` (B2), and `expires` = `created` + 600.

The page encodes the payload as JSON → raw DEFLATE (`CompressionStream('deflate-raw')`) → base64url without padding → `newbound://<kind>?v=1&d=…`, and draws the QR at error level L. Over 1,800 characters, the file and link buttons move above the QR. In Mode A, the payload lives only in the page's `PHONE` variable. When the countdown ends or the dialog closes, the page drops it.

**Download for Mobile Nebula** writes a Nebula YAML with the PEMs inline, the lighthouses and static hosts, `listen.port: 0`, `punchy` on, and inbound ICMP only.

## Removing a member

1. `remove_member` reads the fingerprint from `info.json`, or from the cert with `nebula-cert print -json`. It adds `{name, removed}` under that fingerprint in `connection.json`'s `blocklist`, deletes the member folder, and calls `update_blocklist` on itself.
2. The page sends `update_blocklist` and `set_firewall` to every other Newbound member.

With no fingerprint, the member is removed but not blocked, and the message says so. A network in raw YAML mode gets the list recorded and a message to add it by hand.

## Managing another device

**Select Peer** sets `S.peer`. Every `send_*` call then goes to that peer, and its answers fill the page. If `info` fails on a peer, the page shows **Install on this peer**, which calls on the peer:

1. `dev/install_lib` with `uuid` = this device: the peer downloads the `nebula` package from this device and activates it.
2. `app/settings`: reads the peer's `apps` and adds `nebula`.

Then it shows **Reboot device**, which calls the peer's `peer/reboot` after you confirm.

## Data

All paths are under `runtime/nebula/` in the Newbound folder, unless they say otherwise.

| What | Where |
|---|---|
| Engine | `bin/nebula`, `bin/nebula-cert` (`nebula.exe`, `nebula-cert.exe` on Windows), `bin/version.txt` (`version`, `binary`) |
| Network CA | `networks/<name>/ca.crt`; `ca.key` only on the owner |
| This host's cert | `networks/<name>/host.crt`, `host.key` |
| Owner of a joined network | `networks/<name>/owner.txt` (the owner's peer id). With `ca.key` present, `info` reports the owner as `local` |
| Settings, mesh map, blocklist | `networks/<name>/connection.json` |
| Config the engine reads | `networks/<name>/config.yml` |
| Newbound members (owner only) | `networks/<name>/members/<peer id>/host.crt`, `host.key`, `info.json` |
| Phones (owner only) | `networks/<name>/members/phone-…/host.crt`, `info.json` (no key) |
| Start at boot | `botd.properties`, `start=<name>,<name>` |
| Running tunnels and their logs | Memory only (`NEBULA_CHILDREN`, `globals.nebulaservices`) |
| systemd unit | `/etc/systemd/system/<name>.service` |
| Alert kind | `data/nebula/_ASSETS/alerts.json` |

`runtime/nebula/bin/`, `networks/` and `botd.properties` are in `.gitignore`, so keys are never committed.

## Over the network

- **To GitHub**: `releases` and the browser fallback read `api.github.com`. `install_release` downloads the URL you pick or paste. Nothing else goes to the internet.
- **Over the peer link**: `join_network`, `endpoints`, `update_hosts`, `update_blocklist`, `set_firewall`, and every command when another peer is selected. These carry the CA cert, the member's cert and key, the mesh map and the blocklist.
- **Through your browser**: the owner returns a member's key and a phone's join payload to the page. The page sends the member key on to the peer, and shows the phone payload as a QR.
- **Nebula's own traffic**: UDP on the network port, directly between members, encrypted by Nebula. Newbound isn't in that path.
- `endpoints` opens a UDP socket toward `8.8.8.8` only to read the local address. No packet is sent.

## Security

- The library's readers are `["anonymous"]`, so the page loads. Every command has empty readers: admins only. On another peer, the commands run under the groups that peer gives your device, so you need `admin` there.
- The CA key stays on the owner. `add_member` and `add_phone` read it from the network folder and never return it.
- Phone keys are never written outside the temporary folder, which is deleted right after signing. Newbound member keys are kept on the owner in `members/<peer id>/host.key`.
- Removing a member blocklists its certificate. It doesn't revoke it: a new CA is the only full removal.
- The page sets every name, address and log from other devices as text, not HTML.
- The systemd commands run `sudo` from the Newbound process. Nothing can type a password for it, so they need `sudo` without a password, or Newbound running as root.

## Settings

Per network, in `connection.json`:

| Key | Default | Changes |
|---|---|---|
| `host` | `0.0.0.0` | `listen.host` |
| `port` | proposed, from 4242 | `listen.port`, and the port in the mesh map and the ufw hint |
| `subnet` | proposed, `192.168.100.X/24` | Address proposals. The cert holds the real address |
| `ip_address` | `.1` on the owner | Which `static_host_map` entry is this host, and the address in a phone's `newbound_url`. The cert holds the real address |
| `groups` | `member` (owner) | Stored only. The cert holds the real groups |
| `am_lighthouse` | `false` | `lighthouse.am_lighthouse`, and whether this host counts as a phone lighthouse |
| `public_address` | empty | This host's address for phones (needs `am_lighthouse`) |
| `lighthouses` | `{}` | Peer id → `{private_ip, public_ip, port}` |
| `hosts` | none | The mesh map from `update_hosts` |
| `firewall` | `member` on new networks | `member` = inbound from group `member` only. Empty = `host: any` |
| `blocklist` | none | Fingerprint → `{name, removed}`, rendered as `pki.blocklist` |
| `use_yaml`, `yaml` | `false` | Write `yaml` as `config.yml` as it is |

App-wide: `start=` in `runtime/nebula/botd.properties` (empty by default), and the Alerts kind `nebula.stopped` (off by default).

## Limits and edge cases

- With `use_yaml` on, `config.yml` is the raw YAML as it is. `update_hosts`, `update_blocklist` and `set_firewall` still store their values in `connection.json`, but they reach `config.yml` only after the switch is off again.
- A device holds one network per name, and every device proposes `nebula1`. A peer that already has a different network of that name can't be added; the owner creates a network with another name. No command renames a network.
- No command deletes a network or leaves one. No command renews a certificate. New CAs last 10 years. Member certs end with the CA (`nebula-cert`'s default).
- The **Service** fields `ip_address`, `subnet` and `groups` don't re-sign the host cert.
- `save_config` means to skip lighthouses when it adds the mesh map, but it checks the overlay IP against the `lighthouses` keys, which are peer ids. So a lighthouse that is also a synced member gets two `static_host_map` entries for the same IP.
- Inbound rules allow ICMP and TCP only.
- `add_member` takes any address; only the page proposes a free one. Its lighthouses, subnet and port come from the page's working copy, saved or not. **Add a phone** asks to save first.
- `create_network` doesn't check the name, subnet or port. Only the dialog does.
- Supervised tunnels are tracked in this process only. `newbound exec` or `newbound mcp` sees no running tunnels.
- **Install on this peer** always says to reboot once, even when `install_lib` hot-loaded the crate.
- Newbound members get no `added` date, so **Added** shows a dash for them.
- **Invite over home Wi-Fi** is a disabled button. The design and the open questions are in [INVITES.md](INVITES.md).

## Feature checks

Setup for every check unless it says otherwise: two disposable Newbound instances, A and B, connected as peers, signed in as admin, with the Nebula app on both and an engine installed on A. Never run these against a live instance. Automated checks are in `docs/qa/qa_commands.py` (Q), run as `python3 -I docs/qa/qa_commands.py <instance> <port>` against one scratch instance. It also checks that all 25 commands refuse without a login.

| ID | Steps | Expected | Test |
|---|---|---|---|
| `NEB-01` | Open the app with and without an engine; press **Refresh** | Version and file name, or "not installed" | *none* |
| `NEB-02` | Press **Check for updates**; repeat with the device offline | Releases listed, no pre-releases; offline, the browser's list | *none* |
| `NEB-03` | Press **Check for updates**, on a PC and on a 32-bit Raspberry Pi OS; choose another **platform**; press **Install** | **platform** starts on this device's build (`linux-arm-7` on 32-bit Pi OS, `linux-arm-6` on a Pi Zero); warning; a confirm before installing | Unit `platform_tests` |
| `NEB-04` | Install a release; on Windows, then **Run now** and **Add a phone** | `bin/nebula`, `bin/nebula-cert`, `version.txt` (`.exe` on Windows); the panel shows it; Windows finds the engine. A release without the engine says so | Unit `engine_file_names` |
| `NEB-05` | Paste a release URL; press **Install from URL** | Installed as "custom (…)" | *none* |
| `NEB-06` | Open the app with no engine | **New network** is off with a hint | *none* |
| `NEB-07` | Create a network; run it | Row with **owner**; dot lit while running | *none* |
| `NEB-08` | Create two networks with the dialog's values | Names `nebula1`, `nebula2`; ports 4242, 4243; subnets .100, .101 | *none* |
| `NEB-09` | Hold UDP 4250 with another program; type 4250 | "already in use on this machine" | Q `port_status: a bound port reads bound` |
| `NEB-10` | Create `t-qa` | CA ~10 years; host cert group `member`; inbound `groups: [member]`; `nebula -test` passes | Q `create_network: …` (5 checks) |
| `NEB-11` | Open a network whose CA ends in 10 days | Expiry line and a banner; red once expired | *none* |
| `NEB-12` | **Run now**, then **Stop** | "tunnel running (supervised)", then not running | Q `start: runs`, `info: t-qa running (supervised)`, `stop: stops it` |
| `NEB-13` | On Linux, remove `cap_net_admin` from the engine; **Run now** | One sentence; the fix with **Copy**; the log under **Details** | Q `start: tun permission failure explained` (runs when the permission is missing) |
| `NEB-14` | Open **Service** on each OS | The OS's hint and fix | Q `info: tun block has os/arch/how` |
| `NEB-15` | On Linux, reinstall the engine | Status asks for `setcap` again | *none* |
| `NEB-16` | Turn on **Start at boot**; restart Newbound | `start=` has the name; the network runs about 4 s after boot | *none* |
| `NEB-17` | On a systemd host with passwordless `sudo`, use the three controls | Unit installed, started, restarted; switches follow `info` | *none* |
| `NEB-18` | Turn the alert on; kill the engine process after 5 s | Alert "*name* stopped"; none after **Stop** | *none* |
| `NEB-19` | Edit **port**; press Esc; then Ctrl+S | **unsaved changes**; Esc asks; Ctrl+S saves | *none* |
| `NEB-20` | Add, edit, remove a lighthouse; save | `config.yml` `static_host_map` and `lighthouse.hosts` follow | *none* |
| `NEB-21` | Turn on **this host is a lighthouse** | **public address (for phones)** appears | *none* |
| `NEB-22` | Turn on raw YAML, write YAML, save; reload; **Sync mesh** | `config.yml` is that YAML; the switch is still on; the YAML survives the sync | Q `save_config: use_yaml …`, `update_hosts: the raw YAML stays …` (3 checks) |
| `NEB-23` | On Linux with ufw on, open **Service** | Both rules, each with **Copy** | *none* |
| `NEB-24` | Set `http_address=127.0.0.1`; open **Service** | The loopback note; the ufw web rule hidden | Q `info: http_address reported` |
| `NEB-25` | On A, **Add member** B | B has `networks/<name>/` with `owner.txt`; mesh synced | *none* |
| `NEB-26` | Disconnect every peer; open **Members** | **Add member** off; the note links to Peers | *none* |
| `NEB-27` | Add a member with groups `family` | Its groups are `member,family` | Q `add_member: member group added on member-firewall network` |
| `NEB-28` | Press **Sync mesh** with B a member; again with B frozen (`kill -STOP`) | B's and A's `config.yml` list each other in `static_host_map`; frozen: "waiting for B…" after 5 s, then "Mesh synced with problems" and the button back | *none* |
| `NEB-29` | Add a phone and B; open **Members** | Both rows with kind, address, groups, dates | Q `members: both phones listed with added/not_after/fingerprint` |
| `NEB-30` | **remove** a member; confirm | Folder gone; fingerprint in `pki.blocklist` on A and B; listed as removed | Q `remove_member: …` (5 checks), `update_blocklist: refuses a non-fingerprint` |
| `NEB-31` | **Add a phone** with a lighthouse set | Blurred QR, **Show code**, countdown; gone after 10 min or on close | Q `Mode A: …` (8 checks) |
| `NEB-32` | Press the three buttons | `.nbjoin` with the link; link copied; YAML that `nebula -test` accepts | *none* |
| `NEB-33` | Paste a key from `nebula-cert keygen`; **Sign the key** | Code without `key`; cert holds that key; **Copy certificate**, **Copy CA** | Q `B2: …` (4 checks) |
| `NEB-34` | **Add a phone** with no lighthouse | Refused; button to **Lighthouses** or **Service** | Q `add_phone: no lighthouse -> refused with reason no_lighthouse` |
| `NEB-35` | Edit a field; **Add a phone** | "Save your changes first" with **Save configuration** | *none* |
| `NEB-36` | Open **Add a phone** | **Invite over home Wi-Fi** disabled with the reason | *none* |
| `NEB-37` | Choose B in **Select Peer** | B's engine and networks; the crumb names B | *none* |
| `NEB-38` | Choose a peer without the app; **Install on this peer** | Installed and activated; **Reboot device** appears | *none* |
| `NEB-39` | On B, open the joined network | No **Members** tab; the joined note | *none* |
| `NEB-40` | Create `nebula2` on A and on B; on A, **Add member** B to `nebula2` | Refused in words before signing; B's `nebula2` files unchanged; no member on A. `join_network` called directly refuses too | Q `join_network: refuses …` (3 checks) |
| `NEB-41` | On A's members-only network, **remove** a member; change **port**; **Save configuration**; **Sync mesh** | `config.yml` on A and B keeps `groups: [member]` and the fingerprint in `pki.blocklist` | Q `save_config: a save without …` (2 checks), `save_config: raw YAML on and off again keeps both`, `save_config: a caller that sends firewall and blocklist still wins` |

Q covers the commands. The page and the dialogs have no automated test.
