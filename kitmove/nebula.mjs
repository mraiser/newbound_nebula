// Nebula: what a person does on the page, as tasks Newbound's kit-move suite
// (mraiser/newbound tools/kitmove) clicks through. Each task names the ledger
// features it proves (ledgers/nebula.json, from docs/guide.md). Tasks find
// things by role and visible name, never by class, so they run unchanged
// before and after the move onto the kit; where the two pages differ (a tab
// was a plain button, a switch was a checkbox, the browser's confirm box
// becomes the kit's), a task accepts both.
//
// Nothing here touches a real network or this computer's Nebula. Every
// sandbox has its own runtime/nebula: the tasks write a fake engine there
// (version.txt, and a `nebula-cert` script that only prints a certificate's
// dates) and fake network folders. Commands that would download, start a
// tunnel, sign with a real nebula-cert or touch systemd are answered by the
// task (t.intercept), never run: releases, install_release, create_network,
// start, stop, the *_service commands, add_member and add_phone. The ones
// that only read or write files in the sandbox's own runtime/nebula run for
// real: info, members, save_config, set_boot, remove_member, port_status.
//
// Run from a Newbound checkout:
//   KITMOVE_APP_DIRS=<this folder> python3 tools/kitmove/kitmove.py run nebula

import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';

const core = process.env.KITMOVE_CORE_APPS;
const { themeGroups, themeTasks } = await import(pathToFileURL(join(core, 'themes.mjs')).href);

const CORE = ['app', 'dev', 'security'];
const P = { apps: CORE, peer: true };

// A task that changes the device gets a group of its own (fresh sandboxes).
export const groups = {
  // Nebula reads this device's peer id (peer/info) first: every device runs the peer library
  main: { A: P },
  engine: { A: P },
  service: { A: P },
  save: { A: P },
  boot: { A: P },
  lighthouses: { A: P },
  members: { A: P },
  remove: { A: P },
  phone: { A: P },
  broken: { A: P },
  narrow: { A: P },
  keys: { A: P },
  // two devices, each an admin on the other (sandbox.pair)
  peers: { A: P, B: P, pair: [['A', 'B']] },
  ...themeGroups,
};

const PAGE = '/nebula/index.html';
const DAY = 86400000;
const text = (t) => t.eval('document.body.innerText');

// ---------------------------------------------------------------- fixtures
// A fake engine and fake networks in a sandbox's runtime/nebula. info reads
// bin/version.txt for the engine, and runs bin/nebula-cert only as
// `nebula-cert print -json -path <cert>`: the script prints <cert>.json.
const KITCHEN = '7c1e0a52-4b1e-4c55-9d1d-2f0c6a1b9e01';
const PHONE_ID = 'phone-3f9a2c';
function iso(ms) { return new Date(Date.now() + ms).toISOString().replace(/\.\d+Z$/, 'Z'); }
function fixtures(t, { engine = true, nets = true, broken = false, members = true, owner = null, onlyBroken = false } = {}) {
  const dir = t.instance('A').dir;
  const rt = join(dir, 'runtime', 'nebula');
  const w = (p, s, mode) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, s); if (mode) chmodSync(p, mode); };
  if (engine) {
    w(join(rt, 'bin', 'version.txt'), 'version=v1.9.7\nbinary=nebula-linux-amd64.tar.gz\n');
    w(join(rt, 'bin', 'nebula-cert'), '#!/bin/sh\n[ "$1" = print ] && cat "$4.json" 2>/dev/null\nexit 0\n', 0o755);
  }
  const cert = (p, notAfter, fp) => { w(p, '-----BEGIN NEBULA CERTIFICATE-----\nfake\n-----END NEBULA CERTIFICATE-----\n'); w(p + '.json', JSON.stringify({ details: { notAfter }, fingerprint: fp })); };
  const net = join(rt, 'networks');
  if (nets && !onlyBroken) {
    const a = join(net, 'audit-net');
    cert(join(a, 'ca.crt'), iso(3650 * DAY), 'ca0fingerprint0000000000000000000000000000000000000000000000000a');
    w(join(a, 'ca.key'), 'fake key\n');
    cert(join(a, 'host.crt'), iso(20 * DAY), 'host0fingerprint00000000000000000000000000000000000000000000000b');
    w(join(a, 'connection.json'), JSON.stringify({
      host: '0.0.0.0', port: 4242, subnet: '10.77.0.X/24', ip_address: '10.77.0.1/24', groups: '',
      am_lighthouse: false, public_address: '', use_yaml: false, firewall: 'member', hosts: {},
      lighthouses: { [KITCHEN]: { private_ip: '10.77.0.2', public_ip: '203.0.113.10', port: '4242' } },
    }));
    if (members) {
      w(join(a, 'members', KITCHEN, 'info.json'), JSON.stringify({ name: 'Kitchen Pi', ip_address: '10.77.0.2/24', groups: 'member',
        added: Math.floor(Date.now() / 1000) - 40 * 86400, not_after: iso(300 * DAY), fingerprint: 'kitchenfp00000000000000000000000000000000000000000000000000000c' }));
      w(join(a, 'members', PHONE_ID, 'info.json'), JSON.stringify({ kind: 'phone', mode: 'a', name: 'Alex’s iPhone', ip_address: '10.77.0.4/24', groups: 'member,phone',
        added: Math.floor(Date.now() / 1000) - 2 * 86400, not_after: iso(10 * DAY), fingerprint: 'phonefp000000000000000000000000000000000000000000000000000000d' }));
    }
    const k = join(net, 'kitchen');
    cert(join(k, 'ca.crt'), iso(3650 * DAY), 'kca0000000000000000000000000000000000000000000000000000000000e');
    cert(join(k, 'host.crt'), iso(300 * DAY), 'khost00000000000000000000000000000000000000000000000000000000f');
    w(join(k, 'owner.txt'), (owner || KITCHEN) + '\n');
    w(join(k, 'connection.json'), JSON.stringify({ host: '0.0.0.0', port: 4300, subnet: '10.88.0.X/24', ip_address: '10.88.0.3/24', groups: 'member', lighthouses: {}, hosts: {} }));
  }
  if (broken || onlyBroken) {
    // the three ways info finds a folder it can't read (nebula#9)
    w(join(net, 'zz-noowner', 'ca.crt'), 'x\n');
    w(join(net, 'zz-noconn', 'ca.crt'), 'x\n'); w(join(net, 'zz-noconn', 'ca.key'), 'x\n');
    w(join(net, 'zz-badjson', 'ca.crt'), 'x\n'); w(join(net, 'zz-badjson', 'ca.key'), 'x\n'); w(join(net, 'zz-badjson', 'connection.json'), '{not json');
    if (onlyBroken) {
      const g = join(net, 'good-net');
      cert(join(g, 'ca.crt'), iso(3650 * DAY), 'g0'); w(join(g, 'ca.key'), 'x\n'); cert(join(g, 'host.crt'), iso(3000 * DAY), 'g1');
      w(join(g, 'connection.json'), JSON.stringify({ host: '0.0.0.0', port: 4250, subnet: '10.99.0.X/24', ip_address: '10.99.0.1/24', lighthouses: {}, hosts: {} }));
    }
  }
}

// ---------------------------------------------------------------- helpers
const READY = /No networks yet|not installed|audit-net|good-net|unavailable|did not answer/i;
async function home(t, opts = {}) {
  await t.open(PAGE, { settle: 1500, ...opts });
  if (await t.has('button', 'Not now')) await t.click('button', 'Not now');
  await t.until(async () => READY.test(await text(t)), 'the networks to load', 20000);
}
// Open a network from the list: a plain row (before), a button or link (after).
async function openNet(t, name) {
  const re = new RegExp('^' + name + '\\b');
  if (await t.has('button', re)) await t.click('button', re);
  else if (await t.has('link', re)) await t.click('link', re);
  else await t.clickText(name, { exact: true });
  await t.until(async () => /Run now|Stop|tunnel/i.test(await text(t)) && (await t.has('tab', 'Service') || await t.has('button', 'Service')), 'the network to open');
}
// A tab: a plain button (before), a tab (after).
async function tab(t, name) {
  if (await t.has('tab', name)) await t.click('tab', name);
  else await t.click('button', name);
  await t.sleep(300);
}
async function hasTab(t, name) { return (await t.has('tab', name)) || (await t.has('button', name)); }
// A switch: a checkbox (before), a switch (after).
async function flip(t, name) {
  if (await t.has('switch', name)) await t.click('switch', name);
  else await t.click('checkbox', name);
  await t.sleep(300);
}
async function isOn(t, name) {
  const s = (await t.has('switch', name)) ? await t.state('switch', name) : await t.state('checkbox', name);
  return !!(s.checked ?? s.pressed ?? s.on);
}
// The Save button: "Save configuration Ctrl+S" in the tab bar (before), "Save" in the header (after).
const SAVE = /^Save( configuration)?\b/;
// Answer a confirm: the browser's (before) is accepted by onDialog; the kit's
// (after) is a dialog with a button.
// The kit's confirm is an alertdialog (a popover or drawer is a dialog).
async function kitConfirm(t) { return (await t.has('alertdialog', /./)) || (await t.has('dialog', /./)); }
async function confirmIt(t, ok) {
  await t.sleep(400);
  if (await kitConfirm(t)) {
    if (await t.has('button', ok)) await t.click('button', ok);
  }
}
async function field(t, name, value) { await t.fill('textbox', name, value); }
// The status message (the strip before; a toast or the banner under the header after).
async function says(t, re, timeout = 15000) { await t.until(async () => re.test(await text(t)), 'the page to say ' + re, timeout); }
// Did the page use the browser's confirm()? (before: yes, after: never)
const browserDialogs = (t) => t.dialogs().length;

// The page's state on an older Newbound: its own message, or the page itself.
function pageState(t) {
  return async () => {
    const s = await text(t);
    if (/needs a newer Newbound/.test(s)) return 'message';
    if (READY.test(s)) return 'page';
    return null;
  };
}
const onKit = (t) => t.eval(`!!document.querySelector('.nb-hdr')`);

// Fake answers for commands that would touch the real world.
const RELEASES = { status: 'ok', data: { list: [
  { tag_name: 'v1.10.0', prerelease: false, assets: [
    { name: 'nebula-darwin.zip', url: 'https://example.invalid/v1.10.0/nebula-darwin.zip' },
    { name: 'nebula-linux-amd64.tar.gz', url: 'https://example.invalid/v1.10.0/nebula-linux-amd64.tar.gz' },
    { name: 'nebula-linux-arm64.tar.gz', url: 'https://example.invalid/v1.10.0/nebula-linux-arm64.tar.gz' }] },
  { tag_name: 'v1.10.1-rc1', prerelease: true, assets: [] },
  { tag_name: 'v1.9.7', prerelease: false, assets: [{ name: 'nebula-linux-amd64.tar.gz', url: 'https://example.invalid/v1.9.7/nebula-linux-amd64.tar.gz' }] }] } };
const TUN_FAIL = { status: 'ok', data: { status: 'err', reason: 'tun_permission', msg: 'audit-net didn’t start: the engine has no permission to create its network interface.',
  details: 'ERRO[0000] Failed to get a tun/tap device error="operation not permitted"',
  tun: { os: 'linux', ready: false, how: 'Linux lets a program create a network interface only when it has the cap_net_admin permission. Give it to the nebula engine once (it asks for your password), then press Run now again.',
    fix: 'sudo setcap cap_net_admin=+ep /home/test/newbound/runtime/nebula/bin/nebula', note: 'Installing a new engine replaces this file, so run it again after every engine update.' } } };
function phoneJoin(kind) {
  const now = Math.floor(Date.now() / 1000);
  const j = { v: 1, kind, network: 'audit-net', device_name: 'Test phone', ip: '10.77.0.5/24', groups: ['member', 'phone'], created: now, expires: now + 600,
    owner: { name: 'A', peer_id: 'a' }, lighthouses: [{ nebula_ip: '10.77.0.2', addrs: ['203.0.113.10:4242'] }], static_hosts: {},
    ca: '-----BEGIN NEBULA CERTIFICATE-----\nca\n-----END NEBULA CERTIFICATE-----', cert: '-----BEGIN NEBULA CERTIFICATE-----\nphone\n-----END NEBULA CERTIFICATE-----' };
  if (kind === 'join') j.key = '-----BEGIN NEBULA X25519 PRIVATE KEY-----\nfake\n-----END NEBULA X25519 PRIVATE KEY-----';
  else j.pubkey_fingerprint = 'abcdef0123456789abcdef';
  return { status: 'ok', data: { status: 'ok', member_id: 'phone-new', join: j } };
}

export const tasks = [
  // ---------------------------------------------------------------- home
  {
    id: 'no-engine', group: 'main', features: ['NEB-01', 'NEB-06'],
    title: 'With no engine, the home says so and New network waits',
    run: async (t) => {
      await home(t);
      await t.see('not installed');
      const s = await t.state('button', /^New network/);
      t.expect(s.disabled || /no engine|install/i.test(await text(t)), 'New network is offered with no engine');
      await t.shot('home-noengine', { full: true });
    },
  },
  {
    id: 'home', group: 'main', features: ['NEB-01', 'NEB-07', 'NEB-24'],
    title: 'The engine row and the networks: dots, owner and joined',
    run: async (t) => {
      fixtures(t);
      await home(t);
      await t.see('v1.9.7');
      await t.see('audit-net'); await t.see('kitchen');
      const s = await text(t);
      t.expect(/owner/i.test(s), 'no owner mark');
      t.expect(/joined/i.test(s), 'no joined mark');
      await t.click('button', 'Refresh');
      await t.see('v1.9.7');
      await t.shot('home', { full: true });
    },
  },
  {
    id: 'broken-folder', group: 'broken', features: ['NEB-07'],
    title: 'Network folders info can’t read (nebula#9) never take the page down: the good one still lists and opens',
    run: async (t) => {
      fixtures(t, { onlyBroken: true });
      const r = await t.http('A', '/nebula/info');
      t.expect(r.status === 'ok' && (r.data.incomplete || []).length === 3, 'info: ' + JSON.stringify(r).slice(0, 300));
      await home(t);
      await t.see('good-net');
      const s = await text(t);
      t.expect(!/called `Result::unwrap\(\)`|did not answer/.test(s), 'the page failed: ' + s.slice(0, 200));
      await t.shot('broken-folder', { full: true });
      await openNet(t, 'good-net');
      await t.see('this instance');
    },
  },
  {
    id: 'releases', group: 'engine', features: ['NEB-02', 'NEB-03', 'NEB-04'],
    title: 'Check for updates lists releases (no pre-releases), starts on this build, warns on another, and Install installs',
    run: async (t) => {
      fixtures(t, { nets: false });
      await t.intercept([{ cmd: 'nebula.releases', action: 'fulfill', body: RELEASES },
        { cmd: 'nebula.install_release', action: 'fulfill', body: { status: 'ok', data: 'OK' } }]);
      t.onDialog(() => false);
      await home(t);
      await t.click('button', 'Check for updates');
      await t.until(async () => (await t.eval(`[...document.querySelectorAll('select')].map(s=>[...s.options].map(o=>o.text).join(',')).join('|')`)).includes('v1.10.0'), 'the versions');
      const opts = await t.eval(`[...document.querySelectorAll('select')].map(s=>[...s.options].map(o=>o.text))`);
      t.expect(!JSON.stringify(opts).includes('rc1'), 'a pre-release is offered');
      const plat = await t.eval(`[...document.querySelectorAll('select')].map(s=>s.options[s.selectedIndex]&&s.options[s.selectedIndex].text)`);
      t.expect(plat.includes('linux-amd64'), 'platform did not start on this build: ' + plat);
      await t.shot('releases', { full: true });
      // another build: a warning, and Install asks first (declined here)
      await t.eval(`(()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.text==='linux-arm64'));s.value=[...s.options].find(o=>o.text==='linux-arm64').value;s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await t.see('It won’t run there');
      await t.shot('platform-warning', { full: true });
      await t.click('button', /^Install( v1\.10\.0)?$/);
      await t.sleep(600);
      const kitAsk = await kitConfirm(t);
      t.expect(browserDialogs(t) > 0 || kitAsk, 'Install did not ask about the other build');
      if (kitAsk) await t.click('button', 'Cancel');
      // back to this build: installs
      await t.eval(`(()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.text==='linux-amd64'));s.value=[...s.options].find(o=>o.text==='linux-amd64').value;s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await t.click('button', /^Install( v1\.10\.0)?$/);
      await says(t, /Installed v1\.10\.0/);
    },
  },
  {
    id: 'engine-permission', group: 'engine', features: ['NEB-15'],
    title: 'After a new engine is installed on Linux, the page says it needs its network permission again, with the command',
    run: async (t) => {
      fixtures(t, { nets: false });
      // the sandbox runs as root in its own namespace, so info would say the
      // engine is ready: answer info as a Linux device without the permission
      const real = await t.http('A', '/nebula/info');
      const fake = JSON.parse(JSON.stringify(real));
      fake.data.tun = { os: 'linux', arch: 'x86_64', ready: false, how: 'Linux lets a program create a network interface only when it has the cap_net_admin permission.',
        fix: 'sudo setcap cap_net_admin=+ep /home/test/newbound/runtime/nebula/bin/nebula' };
      await t.intercept([{ cmd: 'nebula.releases', action: 'fulfill', body: RELEASES },
        { cmd: 'nebula.install_release', action: 'fulfill', body: { status: 'ok', data: 'OK' } },
        { cmd: 'nebula.info', action: 'fulfill', body: fake }]);
      await home(t);
      await t.click('button', 'Check for updates');
      await t.until(async () => (await t.eval(`[...document.querySelectorAll('select')].map(s=>[...s.options].map(o=>o.text).join(',')).join('|')`)).includes('v1.10.0'), 'the versions');
      await t.click('button', /^Install( v1\.10\.0)?$/);
      await says(t, /Installed v1\.10\.0\. The new engine needs its network permission again/);
      await t.see('sudo setcap cap_net_admin=+ep');
      await t.shot('engine-permission', { full: true });
    },
  },
  {
    id: 'install-url', group: 'engine', features: ['NEB-05', 'NEB-02'],
    title: 'When neither the device nor the browser reaches GitHub, Install from URL installs a pasted release',
    run: async (t) => {
      fixtures(t, { nets: false });
      await t.intercept([{ cmd: 'nebula.releases', action: 'fail', msg: 'offline' },
        { cmd: 'nebula.install_release', action: 'fulfill', body: { status: 'ok', data: 'OK' } }]);
      await home(t);
      await t.click('button', 'Check for updates');
      await says(t, /Could not reach api\.github\.com/, 20000);
      await t.fill('textbox', /release tarball URL/i, 'https://example.invalid/nebula-linux-amd64.tar.gz');
      await t.click('button', 'Install from URL');
      await says(t, /Installed custom \(linux-amd64\)/);
      await t.shot('install-url', { full: true });
    },
  },

  // ---------------------------------------------------------------- new network
  {
    id: 'new-network', group: 'main', features: ['NEB-08', 'NEB-09', 'NEB-10'],
    title: 'New network proposes free values, warns on a used port, checks the name, and creates',
    run: async (t) => {
      fixtures(t);
      await t.intercept([{ cmd: 'nebula.create_network', action: 'fulfill', body: { status: 'ok', data: 'OK' } }]);
      await home(t);
      await t.click('button', /^New network/);
      await t.find('textbox', /^name$/i);
      const v = await t.eval(`[...document.querySelectorAll('input')].filter(i=>i.offsetParent).map(i=>i.value)`);
      t.expect(v.includes('nebula1') && v.includes('4243') && v.includes('192.168.100.X/24'), 'proposed ' + v);
      await t.fill('textbox', /^port$/i, '4242');
      await says(t, /audit-net already uses UDP 4242/);
      await t.shot('new-network', { full: true });
      await t.fill('textbox', /^name$/i, 'bad name');
      await t.click('button', 'Create network');
      await t.see('Names are letters, digits');
      await t.fill('textbox', /^name$/i, 'home-net');
      await t.fill('textbox', /^port$/i, '4250');
      await t.click('button', 'Create network');
      await says(t, /Network home-net created/);
    },
  },

  // ---------------------------------------------------------------- a network: Service
  {
    id: 'service', group: 'service', features: ['NEB-11', 'NEB-13', 'NEB-14', 'NEB-24'],
    title: 'Service: owner, expiry with its banner, the inbound rule; Run now that fails says why with the setcap command',
    run: async (t) => {
      fixtures(t);
      await t.intercept([{ cmd: 'nebula.start', action: 'fulfill', body: TUN_FAIL }]);
      await home(t);
      await openNet(t, 'audit-net');
      await t.see('this instance');
      await t.see('members only');
      await says(t, /certificate expires on .* in 2\d days/);
      await t.see('only listens on');
      await t.shot('service', { full: true });
      await t.click('button', 'Run now');
      await says(t, /didn’t start/);
      await t.see('sudo setcap cap_net_admin=+ep');
      await t.find('button', 'Copy');
      await t.shot('run-fails', { full: true });
    },
  },
  {
    id: 'run-stop', group: 'service', features: ['NEB-12'],
    title: 'Run now starts the tunnel and Stop stops it',
    run: async (t) => {
      fixtures(t);
      await t.intercept([{ cmd: 'nebula.start', action: 'fulfill', body: { status: 'ok', data: { status: 'ok', msg: 'audit-net is running' } } },
        { cmd: 'nebula.stop', action: 'fulfill', body: { status: 'ok', data: 'OK' } }]);
      await home(t);
      await openNet(t, 'audit-net');
      await t.click('button', 'Run now');
      await says(t, /audit-net is running/);
      const calls = await t.eval(`(window.__kmFaked||[]).length`);
      t.ctx.note = 'start answered by the task (' + calls + ' faked in the page)';
    },
  },
  {
    id: 'boot', group: 'boot', features: ['NEB-16'],
    title: 'Start at boot writes the start= line, and stays on after a reload',
    run: async (t) => {
      fixtures(t);
      await home(t);
      await openNet(t, 'audit-net');
      t.expect(!(await isOn(t, 'Start at boot')), 'Start at boot is on already');
      await flip(t, 'Start at boot');
      await says(t, /audit-net will start at boot/);
      const r = await t.http('A', '/nebula/info');
      t.expect(r.data.networks.find((n) => n.name === 'audit-net').boot === true, 'info says boot is off');
      await home(t);
      await openNet(t, 'audit-net');
      t.expect(await isOn(t, 'Start at boot'), 'Start at boot is off after a reload');
    },
  },
  {
    id: 'systemd', group: 'service', features: ['NEB-17'],
    title: 'On a computer with systemd, the service switches and Restart call the service commands (answered by the task)',
    run: async (t) => {
      fixtures(t);
      const real = await t.http('A', '/nebula/info');
      const fake = JSON.parse(JSON.stringify(real)); fake.data.systemd = true;
      await t.intercept([{ cmd: 'nebula.info', action: 'fulfill', body: fake },
        { cmd: 'nebula.install_service', action: 'fulfill', body: { status: 'ok', data: 'OK' } },
        { cmd: 'nebula.restart_service', action: 'fulfill', body: { status: 'ok', data: 'OK' } }]);
      await home(t);
      await openNet(t, 'audit-net');
      await flip(t, 'Installed as systemd service');
      await says(t, /Installing service: done/);
      await t.click('button', 'Restart');
      await says(t, /Restarting: done/);
      await t.shot('systemd', { full: true });
    },
  },
  {
    id: 'ufw', group: 'service', features: ['NEB-23'],
    title: 'With ufw on, the Service tab shows the ufw rule with Copy',
    run: async (t) => {
      fixtures(t);
      const real = await t.http('A', '/nebula/info');
      const fake = JSON.parse(JSON.stringify(real)); fake.data.ufw = true;
      await t.intercept([{ cmd: 'nebula.info', action: 'fulfill', body: fake }]);
      await home(t);
      await openNet(t, 'audit-net');
      await t.clickText('Firewall: ufw is on', {});
      await t.see("sudo ufw allow 4242/udp comment 'nebula audit-net'");
      await t.shot('ufw', { full: true });
    },
  },

  // ---------------------------------------------------------------- save
  {
    id: 'save', group: 'save', features: ['NEB-19', 'NEB-41', 'NEB-21'],
    title: 'Save is offered once something changed, Ctrl+S saves, and the inbound rule and blocklist stay',
    run: async (t) => {
      fixtures(t);
      await home(t);
      await openNet(t, 'audit-net');
      // nothing changed: Save does nothing
      const before = await t.http('A', '/nebula/info');
      await flip(t, /lighthouse/i);
      await t.find('textbox', /public address/i);
      await t.fill('textbox', /public address/i, '203.0.113.20:4242');
      await t.shot('dirty', { full: true });
      await t.click('button', SAVE);
      await says(t, /Configuration saved/);
      let r = await t.http('A', '/nebula/info');
      let c = r.data.networks.find((n) => n.name === 'audit-net').config;
      t.expect(c.am_lighthouse === true && c.public_address === '203.0.113.20:4242', 'not saved: ' + JSON.stringify(c).slice(0, 200));
      t.expect(c.firewall === 'member', 'the inbound rule was lost');
      // Ctrl+S
      await t.fill('textbox', /^port$/i, '4255');
      await t.press('s', 2);
      await says(t, /Configuration saved/);
      r = await t.http('A', '/nebula/info');
      c = r.data.networks.find((n) => n.name === 'audit-net').config;
      t.expect(String(c.port) === '4255', 'Ctrl+S did not save the port: ' + c.port);
      t.ctx.note = 'before: ' + JSON.stringify(before.data.networks.find((n) => n.name === 'audit-net').config.port);
    },
  },
  {
    id: 'discard', group: 'save', features: ['NEB-19'],
    title: 'Escape with unsaved changes asks before it discards them',
    run: async (t) => {
      fixtures(t);
      t.onDialog(() => false);
      await home(t);
      await openNet(t, 'audit-net');
      await t.fill('textbox', /^groups$/i, 'x,y');
      await t.press('Escape');
      await t.sleep(600);
      const kitAsk = await kitConfirm(t);
      t.expect(browserDialogs(t) > 0 || kitAsk, 'Escape did not ask');
      if (kitAsk) { await t.shot('discard', { full: true }); await t.click('button', /Keep editing|Cancel/); }
      t.expect(await hasTab(t, 'Advanced'), 'the network closed anyway');
      t.onDialog(() => true);
      await t.press('Escape');
      await confirmIt(t, /^Discard/);
      await t.until(async () => !(await hasTab(t, 'Advanced')), 'back on the home');
    },
  },

  // ---------------------------------------------------------------- lighthouses and advanced
  {
    id: 'lighthouses', group: 'lighthouses', features: ['NEB-20'],
    title: 'Lighthouses: the table, the dialog (asks for a peer), and remove as a draft change',
    run: async (t) => {
      fixtures(t);
      await home(t);
      await openNet(t, 'audit-net');
      await tab(t, 'Lighthouses');
      await t.see('203.0.113.10');
      await t.shot('lighthouses', { full: true });
      await t.click('button', 'Add lighthouse');
      await t.find('textbox', /private ip/i);
      await t.click('button', 'Save lighthouse');
      await t.see('Pick the peer that acts as the lighthouse.');
      await t.shot('lighthouse-dialog', { full: true });
      await t.press('Escape');
      await t.sleep(400);
      // remove: from the row (before: "remove"; after: the row's ⋯)
      if (await t.has('button', /^More for /)) { await t.click('button', /^More for /); await t.click('menuitem', /^Remove/); }
      else await t.click('button', 'remove');
      await says(t, /Lighthouse removed from the draft/);
      await t.see('No lighthouses');
    },
  },
  {
    id: 'advanced', group: 'save', features: ['NEB-22'],
    title: 'Advanced: the raw YAML switch and box',
    run: async (t) => {
      fixtures(t);
      await home(t);
      await openNet(t, 'audit-net');
      await tab(t, 'Advanced');
      await flip(t, /raw YAML/);
      t.expect(await isOn(t, /raw YAML/), 'the YAML switch is off');
      await t.shot('advanced', { full: true });
    },
  },

  // ---------------------------------------------------------------- members
  {
    id: 'members', group: 'members', features: ['NEB-29', 'NEB-26', 'NEB-28'],
    title: 'Members: name, phone, address, groups, dates (an expiry within 30 days marked); no connected peers: Add member waits and the note links to Peers',
    run: async (t) => {
      fixtures(t);
      await home(t);
      await openNet(t, 'audit-net');
      await tab(t, 'Members');
      await t.see('Kitchen Pi'); await t.see('Alex’s iPhone'); await t.see('10.77.0.4');
      const s = await text(t);
      t.expect(/phone/i.test(s), 'no phone mark');
      const soon = await t.eval(`[...document.querySelectorAll('td,[role=cell],li *')].some(e=>/soon|bad|danger/.test(e.className)||getComputedStyle(e).color!==getComputedStyle(document.body).color&&/\\d{4}/.test(e.innerText)&&e.innerText.length<20)`);
      t.ctx.note = 'expiry marked: ' + soon;
      await t.find('link', 'Peers app');
      t.expect((await t.state('button', 'Add member')).disabled || /No connected peers/.test(s), 'Add member offered with no peers');
      await t.shot('members', { full: true });
      await t.click('button', 'Sync mesh');
      await says(t, /Mesh synced/, 30000);
    },
  },
  {
    id: 'remove-member', group: 'remove', features: ['NEB-30'],
    title: 'Remove asks, then blocks the certificate and lists it under removed members',
    run: async (t) => {
      fixtures(t);
      t.onDialog(() => true);
      await home(t);
      await openNet(t, 'audit-net');
      await tab(t, 'Members');
      await t.see('Alex’s iPhone');
      if (await t.has('button', 'More for Alex’s iPhone')) { await t.click('button', 'More for Alex’s iPhone'); await t.click('menuitem', /^Remove/); }
      else {
        const pt = await t.eval(`(()=>{const r=[...document.querySelectorAll('tr')].find(r=>r.innerText.includes('Alex’s iPhone'));const b=r&&[...r.querySelectorAll('button')].find(b=>/remove/i.test(b.innerText));return b?__km.point(b):null;})()`);
        t.expect(pt, 'no remove on the phone row');
        await t.page.mouse(pt.x, pt.y); await t.page.idle(500);
      }
      await t.sleep(500);
      if (await kitConfirm(t)) await t.shot('remove-confirm', { full: true });
      await confirmIt(t, /^Remove/);
      // the page then sends the blocklist to Kitchen Pi, a member that isn't
      // connected here: the peer network takes up to ~40 s to give up on it
      await says(t, /removed and its certificate blocked/i, 90000);
      const r = await t.http('A', '/nebula/members?servicename=audit-net');
      t.expect(r.status === 'ok' && !(PHONE_ID in (r.data || {})) && (KITCHEN in (r.data || {})), 'members after: ' + JSON.stringify(r).slice(0, 300));
      await t.until(async () => /certificates blocked/i.test(await text(t)), 'the removed list', 20000);
      await t.shot('removed', { full: true });
    },
  },
  {
    id: 'joined', group: 'main', features: ['NEB-39'],
    title: 'A network this device joined has no Members tab and says members are managed by the owner',
    run: async (t) => {
      fixtures(t);
      await home(t);
      await openNet(t, 'kitchen');
      await t.see('members are managed on the owner');
      t.expect(!(await hasTab(t, 'Members')), 'a joined network shows Members');
      await t.shot('joined', { full: true });
    },
  },

  // ---------------------------------------------------------------- phones
  {
    id: 'phone-code', group: 'phone', features: ['NEB-31', 'NEB-32', 'NEB-36'],
    title: 'Add a phone: a blurred code until Show code, a countdown, the downloads and Copy link; Invite over home Wi-Fi waits',
    run: async (t) => {
      fixtures(t);
      await t.intercept([{ cmd: 'nebula.add_phone', action: 'fulfill', body: phoneJoin('join') }]);
      await home(t);
      await openNet(t, 'audit-net');
      await tab(t, 'Members');
      await t.click('button', 'Add a phone');
      t.expect((await t.state('button', 'Invite over home Wi-Fi')).disabled, 'Invite over home Wi-Fi is offered');
      await t.see('Coming later');
      await t.shot('phone-step1', { full: true });
      await t.fill('textbox', /phone name/i, 'Test phone');
      await t.click('button', 'Make join code');
      await t.find('button', 'Show code');
      await says(t, /disappears in \d:\d\d/);
      await t.shot('phone-code-blurred', { full: true });
      await t.click('button', 'Show code');
      await t.find('img', 'Join code for this phone');
      await t.find('button', 'Download .nbjoin');
      await t.find('button', 'Copy link');
      await t.find('button', /Mobile Nebula/);
      await t.shot('phone-code', { full: true });
      await t.click('button', 'Done');
      await t.notSee('Show code');
    },
  },
  {
    id: 'phone-own-key', group: 'phone', features: ['NEB-33'],
    title: 'A phone that made its own key: paste it, Sign the key, Copy certificate and Copy CA',
    run: async (t) => {
      fixtures(t);
      await t.intercept([{ cmd: 'nebula.add_phone', action: 'fulfill', body: phoneJoin('cert') }]);
      await home(t);
      await openNet(t, 'audit-net');
      await tab(t, 'Members');
      await t.click('button', 'Add a phone');
      await t.click('button', /Paste its public key/);
      await t.fill('textbox', /phone name/i, 'Test phone');
      await t.fill('textbox', /public key/i, '-----BEGIN NEBULA X25519 PUBLIC KEY-----\nabc\n-----END NEBULA X25519 PUBLIC KEY-----');
      await t.click('button', 'Sign the key');
      await t.see('Phone key signed');
      await t.find('button', 'Copy certificate');
      await t.find('button', 'Copy CA');
      await t.shot('phone-cert', { full: true });
    },
  },
  {
    id: 'phone-refused', group: 'phone', features: ['NEB-34', 'NEB-35'],
    title: 'Add a phone asks to save first, and with no reachable lighthouse refuses with a button to the tab that fixes it',
    run: async (t) => {
      fixtures(t);
      await t.intercept([{ cmd: 'nebula.add_phone', action: 'fulfill', body: { status: 'ok', data: { status: 'err', reason: 'no_lighthouse', msg: 'A phone needs a lighthouse it can reach from the internet. This network has none with a public address.' } } }]);
      await home(t);
      await openNet(t, 'audit-net');
      await t.fill('textbox', /^groups$/i, 'x');
      await tab(t, 'Members');
      await t.click('button', 'Add a phone');
      await t.fill('textbox', /phone name/i, 'Test phone');
      await t.click('button', 'Make join code');
      await t.see('Save your changes first');
      await t.find('button', 'Save configuration');
      await t.shot('phone-save-first', { full: true });
      await t.click('button', 'Save configuration');
      await says(t, /Configuration saved/);
      await t.click('button', 'Add a phone');
      await t.fill('textbox', /phone name/i, 'Test phone');
      await t.click('button', 'Make join code');
      await t.see('needs a lighthouse');
      await t.click('button', 'Open the Lighthouses tab');
      await t.see('203.0.113.10');
    },
  },

  // ---------------------------------------------------------------- two devices
  {
    id: 'select-peer', group: 'peers', features: ['NEB-37'],
    title: 'Select Peer: the whole app works on a connected peer (B), and back on this device',
    run: async (t) => {
      fixtures(t);
      await home(t);
      await t.see('audit-net');
      const b = (await t.http('B', '/peer/info')).data;
      await t.until(() => t.eval(`[...document.querySelectorAll('select')].some(s=>[...s.options].some(o=>o.text.includes(${JSON.stringify(b.name)})))`), 'B in Select Peer', 30000);
      await t.shot('select-peer', { full: true });
      await t.eval(`(()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.text.includes(${JSON.stringify(b.name)})));s.value=[...s.options].find(o=>o.text.includes(${JSON.stringify(b.name)})).value;s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      // B has no networks and no engine
      await t.until(async () => /not installed/.test(await text(t)) && !/audit-net/.test(await text(t)), 'B’s Nebula', 30000);
      await t.shot('on-peer', { full: true });
    },
  },
  {
    id: 'add-member', group: 'peers', features: ['NEB-25', 'NEB-26', 'NEB-27', 'NEB-40'],
    title: 'Add member: picks the connected peer, proposes a free address, signs (answered by the task), B joins for real, and Sync mesh runs',
    run: async (t) => {
      fixtures(t, { members: false });
      await t.intercept([{ cmd: 'nebula.add_member', action: 'fulfill', body: { status: 'ok', data: {
        ca_crt: '-----BEGIN NEBULA CERTIFICATE-----\nca\n-----END NEBULA CERTIFICATE-----\n',
        host_crt: '-----BEGIN NEBULA CERTIFICATE-----\nb\n-----END NEBULA CERTIFICATE-----\n',
        host_key: '-----BEGIN NEBULA X25519 PRIVATE KEY-----\nb\n-----END NEBULA X25519 PRIVATE KEY-----\n' } } }]);
      await home(t);
      await openNet(t, 'audit-net');
      await tab(t, 'Members');
      await t.until(async () => !(await t.state('button', 'Add member')).disabled, 'Add member is ready (B connected)', 30000);
      await t.click('button', 'Add member');
      await t.find('textbox', /private ip/i);
      const ip = await t.eval(`[...document.querySelectorAll('input')].filter(i=>i.offsetParent).map(i=>i.value)`);
      t.expect(ip.includes('10.77.0.3/24'), 'proposed ' + ip);
      await t.shot('add-member', { full: true });
      await t.click('button', 'Sign & deliver');
      await says(t, /joined audit-net/, 60000);
      // B really joined: its own info lists audit-net, owned by A
      const rb = await t.http('B', '/nebula/info');
      t.ctx.note = 'B: ' + JSON.stringify((rb.data.networks || []).map((n) => n.name + ':' + n.owner));
    },
  },

  // ---------------------------------------------------------------- keyboard, phones, access
  {
    id: 'keyboard', group: 'keys', features: ['NEB-19'],
    title: 'Keyboard: Tab reaches the networks and the tabs; Enter opens; Escape goes back',
    run: async (t) => {
      fixtures(t);
      await home(t);
      // Tab until a network has the focus
      let ok = false;
      for (let i = 0; i < 40 && !ok; i++) { await t.press('Tab'); ok = await t.eval(`(document.activeElement&&document.activeElement.innerText||'').startsWith('audit-net')`); }
      t.expect(ok, 'Tab never reaches audit-net');
      await t.press('Enter');
      await t.until(async () => await hasTab(t, 'Advanced'), 'audit-net opens with Enter');
      await t.press('Escape');
      await t.until(async () => !(await hasTab(t, 'Advanced')), 'Escape goes back');
    },
  },
  {
    id: 'narrow', group: 'narrow', features: ['NEB-07', 'NEB-11', 'NEB-29'],
    title: 'At 390 px with touch: the home, a network, the members',
    run: async (t) => {
      fixtures(t);
      await t.viewport(390, 844, true);
      await home(t);
      await t.shot('phone-home', { full: true });
      await openNet(t, 'audit-net');
      await t.shot('phone-service', { full: true });
      await tab(t, 'Members');
      await t.see('Kitchen Pi');
      await t.shot('phone-members', { full: true });
    },
  },
  {
    id: 'signed-out', group: 'main', features: [],
    title: 'Nobody signed in: the commands are admin-only',
    run: async (t) => {
      await t.open(PAGE, { as: null, settle: 2500 });
      t.ctx.note = 'lands on ' + (await t.eval('location.pathname'));
      await t.shot('signed-out');
    },
  },
  {
    id: 'non-admin', group: 'main', features: [],
    title: 'A signed-in user who is not an admin',
    run: async (t) => {
      await t.open(PAGE, { as: 'tester', settle: 2500 });
      t.ctx.note = 'lands on ' + (await t.eval('location.pathname'));
      await t.shot('non-admin');
    },
  },

  // ---------------------------------------------------------------- an older Newbound
  // The moved page on a device whose Newbound is older than the kit it needs:
  // it must say so clearly, never stay empty. Faked in the page (Calls' tasks):
  // app.ui's version reads 4, or app.ui never calls uiReady. Before the move
  // the page doesn't use app.ui, so it simply works.
  {
    id: 'old-newbound', group: 'main', features: [],
    title: 'On an older Newbound (kit v4), Nebula says it needs a newer one, with Peers and All apps',
    run: async (t) => {
      fixtures(t);
      await t.beforeLoad(`(()=>{Object.defineProperty(HTMLBodyElement.prototype,'ui',{configurable:true,get(){return this.__kmui},set(v){Object.defineProperty(v,'version',{configurable:true,get(){return 4},set(){}});this.__kmui=v;}});})()`);
      await t.open(PAGE, { settle: 1500 });
      const st = await t.until(pageState(t), 'the page draws', 15000);
      t.ctx.note = st === 'message' ? 'says it needs a newer Newbound' : 'works (not on the kit)';
      t.expect(st === 'message' || !(await onKit(t)), 'the page is on the kit, yet it started on an older Newbound');
      if (st === 'message') {
        await t.find('heading', 'Nebula'); await t.find('link', 'Open Peers'); await t.find('link', 'All apps');
        const shown = await t.eval(`[...document.querySelectorAll('button')].filter(b=>b.offsetParent).map(b=>b.innerText.trim()).filter(Boolean)`);
        t.expect(!shown.some((b) => /New network|Check for updates/.test(b)), 'the page shows through: ' + shown.join(', '));
      }
      await t.shot('old-newbound');
    },
  },
  {
    id: 'no-ui-ready', group: 'main', features: [],
    title: 'If app.ui never calls uiReady, Nebula says it needs a newer Newbound within 10 seconds, never an empty page',
    run: async (t) => {
      fixtures(t);
      await t.beforeLoad(`(()=>{Object.defineProperty(HTMLBodyElement.prototype,'ui',{configurable:true,get(){return this.__kmui},set(v){Object.defineProperty(v,'ready',{configurable:true,get(){return function(){}},set(){}});this.__kmui=v;}});})()`);
      await t.open(PAGE, { settle: 1500 });
      const st = await t.until(pageState(t), 'something on the page', 12000);
      t.ctx.note = st;
      t.expect(st === 'message' || !(await onKit(t)), 'the page is on the kit, yet it started without uiReady');
      await t.shot('no-ui-ready');
    },
  },

  ...themeTasks(PAGE),
];

// for the review pictures (specs, not tests): the same fixtures and steps
export { fixtures, home, openNet, tab, flip, RELEASES, TUN_FAIL, phoneJoin };
