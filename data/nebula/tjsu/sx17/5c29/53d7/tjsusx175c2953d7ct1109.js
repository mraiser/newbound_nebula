var me = this;
var ME = $('#'+me.UUID)[0];

// Nebula on the kit (DESIGN.md v1.15, the Nebula rollout design with Alex's
// Dec 20-22 answers): the shared header (Nebula ▸ the open network, with
// New network or Save configuration as its page action), the engine row at
// the top of the home, the networks as list rows, the kit's fields,
// switches, tables, popovers, drawer, confirms, toasts and banners. The
// commands, what they're sent, and every word the page says are the same
// as before; what changed is where things sit and how they look.
// On an older Newbound, whose app.ui lacks the parts this page uses (it
// needs ui.version 5), the page says so in its own look, with Peers (where
// Newbound is updated) and All apps one click away (docs/kit.md).
var UI = null;
function tooOld(){
  if (ME.querySelector('.neb-old')) return;
  ME.querySelector('.neb').hidden = true;
  var d = document.createElement('div');
  d.className = 'neb-old';
  d.setAttribute('role', 'alert');
  d.innerHTML = '<h1>Nebula</h1><p>This app needs a newer Newbound on this device. Update Newbound in Peers.</p>'
    + '<p><a href="../peer/index.html">Open Peers</a> · <a href="../app/index.html">All apps</a></p>';
  ME.appendChild(d);
}
// A Newbound so old that its app.ui never calls uiReady: say so after 8 s
// rather than leave the page empty (and start anyway if it comes later).
me.ready = function(){ setTimeout(function(){ if (!UI) tooOld(); }, 8000); };
me.uiReady = function(ui){
  if (!(ui.version >= 5)) { tooOld(); return; }
  if (UI) return;
  UI = ui;
  var old = ME.querySelector('.neb-old'); if (old) old.remove();
  ME.querySelector('.neb').hidden = false;
  start();
};

// All state lives here — never parsed back out of the DOM.
var S = {
  peer: null,          // selected target peer uuid, or null for local
  mypeerid: null,
  mypeername: null,
  networks: {},        // name -> {name, owner, service, running, config}
  selected: null,      // name of the open network
  lighthouses: {},     // working copy for the open network: peerid -> {private_ip, public_ip, port}
  members: {},
  releases: null,
  info: null,          // last info answer for the selected instance (tun, http_address, binary_name)
  platform: null,      // this instance's release platform, e.g. 'linux-amd64' (#16)
  dirty: false,        // unsaved configuration edits on the open network (#15)
  runfail: null        // the last failed Run now answer, for the fix-it callout (#2)
};

var IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
var NEW_NETWORK = { label: 'New network', icon: '../app/asset/app/icons/ui/dark/add.svg' };
var SAVE = { label: 'Save configuration', icon: '../app/asset/app/icons/ui/dark/save.svg' };
function hdr(){ var h = ME.querySelector('.neb-hdr'); return h && h.api; }
function esc(s){ return UI ? UI.escHTML(String(s)) : $('<i>').text(String(s)).html(); }
// The kit's confirm, with the words the browser's confirm() had (§X.12:
// never the browser's own box). title and text take HTML: escaped here.
function ask(title, text, ok, cb){
  UI.confirm({ title: esc(title), text: text ? esc(text).replace(/\n/g, '<br>') : '', ok: ok, cancel: 'Cancel', cb: function(yes){ if (yes) cb(); } });
}

// ---- outcomes (the envelope is 'ok' even when the command failed:
// object commands carry the verdict in data.status, string commands in
// an ERROR prefix — check all three) ----
function outcome(result){
  if (!result) return { ok:false, msg:'no response' };
  if (result.status != 'ok') return { ok:false, msg: result.msg || 'request failed' };
  var d = result.data;
  if (d && typeof d == 'object' && d.status == 'err') return { ok:false, msg: d.msg || 'command failed' };
  if (typeof d == 'string' && d.indexOf('ERROR') == 0) return { ok:false, msg: d };
  return { ok:true, msg: (typeof d == 'string') ? d : '' };
}

// ---- status: quiet success, readable errors, sticky until dismissed ----
// Done: a toast (§X.21). Working and errors: one banner in the spot under
// the header (§X.12); an error stays until Dismiss, as the strip did.
var statusBanner = null;
function status(msg, kind){
  if (statusBanner) { var b = statusBanner; statusBanner = null; b.close(); }
  if (!msg) return;
  if (kind == 'ok') { UI.toast(msg); return; }
  var err = kind == 'err';
  var me2 = UI.topBanner({ text: msg, dot: err ? 'bad' : 'wait', dismiss: err, onDismiss: function(){ if (statusBanner === me2) statusBanner = null; } });
  if (err) me2.el.setAttribute('role', 'alert');
  statusBanner = me2;
}

// A button that works: its words stay, it waits (aria-busy), never a faded look.
function busy(sel, on){
  var el = $(ME).find(sel);
  if (on) el.attr('aria-busy', 'true').attr('disabled', true);
  else el.removeAttr('aria-busy').removeAttr('disabled');
}

// ---- the kit's switches, in the slots the page left for them ----
var SW = {};
function makeSwitch(key, label, onChange){
  var s = UI.sw({ label: label, onChange: function(on){ onChange(on); } });
  $(ME).find('.sw-' + key).empty().append(s);
  SW[key] = s;
}
function swOn(key){ return SW[key].swOn(); }
function swSet(key, on){ SW[key].swSet(!!on); }
function swBusy(key, on){ if (on) SW[key].sw.setAttribute('aria-disabled', 'true'); else SW[key].sw.removeAttribute('aria-disabled'); }

// ---- boot ----
function start(){
  makeSwitch('boot', 'Start at boot', setBoot);
  makeSwitch('installed', 'Installed as systemd service', function(on){
    serviceAction(on ? send_install_service : send_uninstall_service, on ? 'Installing service' : 'Removing service');
  });
  makeSwitch('running', 'Running (systemd)', function(on){
    serviceAction(on ? send_start_service : send_stop_service, on ? 'Starting' : 'Stopping');
  });
  makeSwitch('amlighthouse', 'This host is a lighthouse (publicly reachable)', function(){ togglePublicAddr(); setDirty(true); });
  makeSwitch('useyaml', 'Override the other tabs with raw YAML', function(){ setDirty(true); });
  infoButtons();
  wireHeader();
  wireHelp();
  json('../peer/info', null, function(result){
    var d = (result && result.data) || {};
    S.mypeerid = d.uuid;
    S.mypeername = d.name;
    installControl($(ME).find('.whichpeer')[0], 'peer', 'peer_select', function(){}, {
      local: true,
      connectedonly: true,
      ready: refresh,
      cb: function(val){
        S.peer = (val == 'local') ? null : val;
        showHome();
        refresh();
      }
    });
  });
}

// The explanations go in ⓘs, shown with Show details (Alex, Dec 22: call 4);
// rules, warnings and fix-it steps stay on screen.
function infoButtons(){
  $(ME).find('.lh-info').html(UI.info({ name: 'Lighthouses', text: [
    'Newbound peers don’t need one: they swap addresses over the encrypted Newbound peer network and connect directly (add one only if a very strict NAT still blocks them).',
    'Phones need one: they aren’t on the peer network, so a network with phones needs at least one lighthouse with a public address and port the phone can reach from the internet.'] }));
  $(ME).find('.mem-info').html(UI.info({ name: 'Members', text: [
    'Members find each other without a public lighthouse: Sync mesh gathers every member’s addresses over the encrypted peer network and pushes the map to all of them (it also runs when you add a member).'] }));
  $(ME).find('.bl-info').html(UI.info({ name: 'Removed members', text: [
    'These members were removed. Their certificates are on this network’s blocklist, which this host and every Newbound member refuse (Sync mesh resends it to members that were offline).',
    'Phones don’t receive the list, but they reach the network through its lighthouses, which refuse a removed phone.'] }));
}

function peerName(id){
  if (id == null || id == 'local') return 'local';
  if (id == S.mypeerid) return S.mypeername;
  // peer_select keeps /peer/peers as an array of {id, name, connected}
  var p = document.peers;
  if (Array.isArray(p)) { for (var i = 0; i < p.length; i++) if (p[i] && p[i].id == id) return p[i].name || id; return id; }
  return (p && p[id]) ? p[id].name : id;
}

// ---- the header: ⌂ Nebula, or ⌂ Nebula ▸ (the peer ▸) the network ----
var shownAction = null;
function renderHeader(){
  var h = hdr();
  if (!h) return;
  if (S.selected){
    var steps = [];
    if (S.peer) steps.push({ label: peerName(S.peer) });
    steps.push({ label: S.selected });
    h.setPath(steps);
  } else h.setPath([]);
  // the page action never looks disabled (§X.10): with no engine there's no
  // New network to offer (the home says why), and Save is always there
  var action = S.selected ? 'save' : (S.noengine || !S.info ? null : 'new');
  if (action !== shownAction){ shownAction = action; h.setAction(action == 'save' ? SAVE : action == 'new' ? NEW_NETWORK : null); }
}
function wireHeader(){
  var el = ME.querySelector('.neb-hdr');
  document.addEventListener('nb-header-ready', renderHeader);
  el.addEventListener('nb-header-title', function(){ if (S.selected) goBack(); });
  el.addEventListener('nb-header-step', function(e){
    // the peer's step (when there is one) goes back too: the network is the last step
    if (S.selected && S.peer && e.detail && e.detail.index === 0) goBack();
  });
  el.addEventListener('nb-header-action', function(){
    if (S.selected) saveConfig(true);
    else newNetwork();
  });
  renderHeader();
}
function actionButton(){ return ME.querySelector('.nb-hdr-action') || ME.querySelector('.neb-hdr button'); }

// ---- ? opens Nebula's help on the right (#help), like Applications ----
var helpDrawer = null;
function openHelp(){
  if (helpDrawer) return;
  var body = document.createElement('p');
  body.textContent = 'Product and technical documentation will show here. It’s a work in progress.';
  var d = UI.drawer({ title: 'Nebula help', body: body, from: ME.querySelector('.nb-hdr a[aria-label="Help"]'), onClose: function(){
    if (helpDrawer === d) helpDrawer = null;
    if (location.hash == '#help') history.replaceState(null, '', location.pathname + location.search);
  } });
  if (!d) return;
  helpDrawer = d;
  if (location.hash != '#help') history.replaceState(null, '', location.pathname + location.search + '#help');
}
function wireHelp(){
  ME.addEventListener('click', function(e){
    var h = e.target.closest && e.target.closest('.nb-hdr a[aria-label="Help"]');
    if (!h) return;
    e.preventDefault();
    if (helpDrawer) helpDrawer.close(); else openHelp();
  });
  UI.route(function(a){
    if (a.help) openHelp();
    else if (helpDrawer) helpDrawer.close();
  });
}

// ---- home: engine + network list ----
function refresh(){
  $(ME).find('.nebulaversion').text('checking…');
  $(ME).find('.engine-remote').attr('hidden', true);
  send_info(function(result){
    var o = outcome(result);
    if (!o.ok || !result.data || !result.data.tag_name){
      $(ME).find('.nebulaversion').text('unavailable');
      $(ME).find('.installednetworks').attr('hidden', true);
      S.info = null; renderHeader();
      // a remote peer without the app gets the in-app P2P install path
      if (S.peer) $(ME).find('.engine-remote').removeAttr('hidden');
      else if (!o.ok) status('This instance did not answer: ' + o.msg, 'err');
      return;
    }
    var d = result.data;
    S.info = d;
    S.platform = thisPlatform(d);
    S.systemd = !!d.systemd;
    var noengine = d.tag_name == 'Not Installed';
    S.noengine = noengine;
    if (noengine){
      $(ME).find('.nebulaversion').text('not installed — fetch a release below');
    } else {
      $(ME).find('.nebulaversion').text(d.tag_name + ' (' + d.binary_name + ')');
    }
    // no engine, no certificates: no New network until it is installed
    if (noengine) $(ME).find('.noengine-hint').removeAttr('hidden');
    else $(ME).find('.noengine-hint').attr('hidden', true);
    renderNetworks(d.networks || []);
    $(ME).find('.installednetworks').removeAttr('hidden');
    renderHeader();
  }, S.peer);
}
$(ME).find('.refreshversion').click(refresh);

function renderNetworks(list){
  S.networks = {};
  var box = $(ME).find('.foundnetworks').empty();
  if (!list.length){
    box.append($('<li class="neb-empty">No networks yet.</li>'));
    return;
  }
  for (var i in list){
    var n = list[i];
    S.networks[n.name] = n;
    var owned = n.owner == 'local';
    var row = $('<button type="button" class="neb-net"></button>').attr('data-name', n.name);
    row.append($('<span class="nb-dot"></span>').addClass(n.running ? 'ok' : 'off').attr('title', n.running ? 'running' : 'not running'));
    row.append($('<span class="neb-net-name"></span>').text(n.name));
    row.append($('<span class="nb-pill"></span>').text(owned ? 'owner' : 'joined · ' + peerName(n.owner)));
    if (n.service) row.append($('<span class="nb-pill">service</span>'));
    row.click(function(){ openNetwork($(this).attr('data-name')); });
    box.append($('<li></li>').append(row));
  }
}

// ---- engine: release check + install ----
// Release listing prefers the server (no browser CORS or connectivity
// assumptions); falls back to fetching from the browser, then to a URL box.
// This instance's release platform (#16): the one the instance reports
// (info.platform: its build target, with 32-bit ARM's arm-5/6/7 and the
// mips endianness worked out), else the one in the installed tarball's
// name, else derived from the OS/arch (instances from before info.platform).
// Never a guess from the browser - the engine runs on the instance, not here.
function thisPlatform(d){
  if (d.platform) return d.platform;
  var m = (d.binary_name || '').match(/^nebula-(.+?)\.(tar\.gz|zip)$/);
  if (m) return m[1];
  var t = d.tun || {};
  var arch = { x86_64: 'amd64', aarch64: 'arm64', arm: 'arm-7', x86: '386', riscv64: 'riscv64', mips: 'mips', mips64: 'mips64' }[t.arch] || t.arch;
  if (t.os == 'macos') return 'darwin';
  if (t.os && arch) return t.os + '-' + arch;
  return null;
}

function fillSelect(sel, list, value){
  sel.empty();
  for (var i in list) sel.append($('<option></option>').attr('value', list[i].id).text(list[i].name));
  if (value != null) sel.val(value);
}

function offerReleases(list){
  S.releases = {};
  for (var i in list) S.releases[list[i].id] = list[i];
  fillSelect($(ME).find('.sel-version'), list, list.length ? list[0].id : null);
  $(ME).find('.releasefield').removeAttr('hidden');
  if (list.length) selectVersion(list[0].id);
}
$(ME).find('.sel-version').change(function(){ selectVersion($(this).val()); });
$(ME).find('.sel-platform').change(checkPlatform);

// Warn (#16) when the chosen build is not this machine's.
function machineName(){ return S.peer ? peerName(S.peer) : 'this machine'; }
function platformMismatch(name){
  return !!(S.platform && name && name != S.platform);
}
function checkPlatform(){
  var name = $(ME).find('.sel-platform option:selected').text();
  var w = $(ME).find('.platformwarn');
  if (platformMismatch(name)) w.removeAttr('hidden').text('This is the ' + name + ' build, but ' + machineName() + ' is ' + S.platform + '. It won\u2019t run there.');
  else w.attr('hidden', true).text('');
}

$(ME).find('.checkupdatebutton').click(function(){
  var msg = $(ME).find('.updatemsg');
  $(ME).find('.engine-install').removeAttr('hidden');
  $(ME).find('.engine-byurl').removeAttr('hidden');
  msg.text('checking releases…');
  busy('.checkupdatebutton', true);
  send_releases(function(result){
    var o = outcome(result);
    if (o.ok && result.data.list && result.data.list.length){
      busy('.checkupdatebutton', false);
      msg.text('');
      var list = [];
      for (var i in result.data.list){
        var r = result.data.list[i];
        if (r.prerelease) continue;
        list.push({ id: r.tag_name, name: r.tag_name, assets: r.assets });
      }
      offerReleases(list);
      return;
    }
    // the instance could not reach GitHub — try from this browser instead
    var ctrl = new AbortController();
    var timer = setTimeout(function(){ ctrl.abort(); }, 10000);
    fetch('https://api.github.com/repos/slackhq/nebula/releases', { signal: ctrl.signal })
      .then(function(r){ if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function(raw){
        clearTimeout(timer);
        busy('.checkupdatebutton', false);
        msg.text('');
        var list = [];
        for (var i in raw){
          if (raw[i].prerelease) continue;
          var assets = [];
          for (var j in raw[i].assets) assets.push({ name: raw[i].assets[j].name, url: raw[i].assets[j].browser_download_url });
          list.push({ id: '' + raw[i].id, name: raw[i].tag_name, assets: assets });
        }
        offerReleases(list);
      })
      .catch(function(e){
        clearTimeout(timer);
        busy('.checkupdatebutton', false);
        msg.text('');
        status('Could not reach api.github.com from this instance or this browser (' + e.message + '). Paste a release tarball URL below instead.', 'err');
      });
  }, S.peer);
});

function selectVersion(id){
  var r = S.releases[id];
  var binaries = [];
  for (var i in r.assets){
    var a = r.assets[i];
    var m = a.name.match(/^nebula-(.+?)\.(tar\.gz|zip)$/);
    if (m) binaries.push({ name: m[1], id: a.url });
  }
  // preselect this machine's build (#16); asset order put darwin first
  var pick = null;
  for (var j in binaries) if (binaries[j].name == S.platform) pick = binaries[j].id;
  if (!pick && binaries.length) pick = binaries[0].id;
  fillSelect($(ME).find('.sel-platform'), binaries, pick);
  $(ME).find('.installupdatebutton').removeAttr('hidden');
  checkPlatform();
}

function doInstall(url, version){
  busy('.installupdatebutton', true);
  busy('.installurlbutton', true);
  status('Downloading ' + version + ' on ' + peerName(S.peer) + '…', 'busy');
  send_install_release(url, version, function(result){
    busy('.installupdatebutton', false);
    busy('.installurlbutton', false);
    var o = outcome(result);
    if (!o.ok){ status(o.msg, 'err'); refresh(); return; }
    // A new engine binary loses the Linux network permission (#2): re-check.
    send_info(function(r2){
      var t = (r2 && r2.data && r2.data.tun) || {};
      if (t.ready === false && t.fix && t.os == 'linux')
        status('Installed ' + version + '. The new engine needs its network permission again before Run now works: ' + t.fix, 'err');
      else status('Installed ' + version, 'ok');
      refresh();
    }, S.peer);
  }, S.peer);
}

$(ME).find('.installupdatebutton').click(function(){
  var url = $(ME).find('.sel-platform').val();
  var name = $(ME).find('.sel-platform option:selected').text();
  var version = $(ME).find('.sel-version option:selected').text();
  if (!url) return status('Pick a platform first.', 'err');
  if (platformMismatch(name)) return ask('Install the ' + name + ' build on ' + machineName() + '?',
    'That machine is ' + S.platform + ', so this engine won\u2019t run there and Run now will fail until you install the right one.', 'Install',
    function(){ doInstall(url, version); });
  doInstall(url, version);
});

$(ME).find('.installurlbutton').click(function(){
  var url = ($(ME).find('.f-releaseurl').val() || '').trim();
  if (!url) return status('Paste the URL of a nebula release tarball first.', 'err');
  var m = url.match(/nebula-(.+?)\.(tar\.gz|zip)$/);
  var go = function(){ doInstall(url, m ? ('custom (' + m[1] + ')') : 'custom URL'); };
  if (m && platformMismatch(m[1])) return ask('That URL is the ' + m[1] + ' build, but ' + machineName() + ' is ' + S.platform + '. Install it anyway?',
    'It won\u2019t run there.', 'Install', go);
  go();
});

// ---- P2P install: stream the library to a peer that lacks the app ----
$(ME).find('.installappbutton').click(function(){
  if (!S.peer) return;
  busy('.installappbutton', true);
  status('Streaming the Nebula library to ' + peerName(S.peer) + ' and building it there — this can take a few minutes…', 'busy');
  var d = 'uuid=' + S.mypeerid + '&lib=nebula';
  json('../peer/remote/' + S.peer + '/dev/install_lib', d, function(result){
    busy('.installappbutton', false);
    var o = outcome(result);
    if (!o.ok){ status('Install failed: ' + o.msg, 'err'); return; }
    // activate the app in the peer's config, then one restart finishes it
    json('../peer/remote/' + S.peer + '/app/settings', 'settings={}', function(result2){
      var o2 = outcome(result2);
      if (!o2.ok){ status('Installed, but could not read the peer\'s app settings: ' + o2.msg, 'err'); return; }
      var applist = result2.data.apps || '';
      if (applist.split(',').indexOf('nebula') == -1){
        applist = applist == '' ? 'nebula' : applist + ',nebula';
      }
      json('../peer/remote/' + S.peer + '/app/settings', 'settings=' + encodeURIComponent(JSON.stringify({ apps: applist })), function(result3){
        var o3 = outcome(result3);
        if (!o3.ok){ status('Installed, but activation failed: ' + o3.msg, 'err'); return; }
        status('Installed and activated on ' + peerName(S.peer) + '. Reboot that device once to finish — the first install builds its hot-reload crate.', 'ok');
        $(ME).find('.rebootpeerbutton').removeAttr('hidden');
      });
    });
  });
});

$(ME).find('.rebootpeerbutton').click(function(){
  if (!S.peer) return;
  ask('Reboot the device running ' + peerName(S.peer) + '?', '', 'Reboot', function(){
    json('../peer/remote/' + S.peer + '/peer/reboot', null, function(){
      status('Reboot signal sent to ' + peerName(S.peer) + '. Refresh here once it is back.', 'ok');
      $(ME).find('.rebootpeerbutton').attr('hidden', true);
    });
  });
});

// ---- create network ----
// Propose values no network on this instance uses yet (#8) - across every
// network name, not just the nebulaN ones this dialog made itself.
function usedBy(field){
  var used = {};
  for (var k in S.networks){
    var c = S.networks[k].config || {};
    if (c[field]) used['' + c[field]] = k;
  }
  return used;
}
function newNetwork(){
  if (S.noengine || !S.info) return;
  var n = 1;
  while (S.networks['nebula' + n]) n++;
  var ports = usedBy('port'), port = 4242;
  while (ports['' + port]) port++;
  var subnets = usedBy('subnet'), net = 100;
  while (subnets['192.168.' + net + '.X/24'] && net < 254) net++;
  openModal('network', 'New network', actionButton(), {
    value: { name: 'nebula' + n, subnet: '192.168.' + net + '.X/24', port: '' + port },
    usedPorts: ports,
    // is the port bound on the instance's machine (by anything)?
    checkPort: function(p, cb){ send_port_status('' + p, function(r){ var o = outcome(r); cb(o.ok ? r.data : null); }, S.peer); },
    save: function(v){
      closeModal();
      status('Creating ' + v.name + '…', 'busy');
      send_create_network(v.name, v.subnet, '' + v.port, function(result){
        var o = outcome(result);
        status(o.ok ? 'Network ' + v.name + ' created' : o.msg, o.ok ? 'ok' : 'err');
        refresh();
      }, S.peer);
    }
  });
}

// ---- network page ----
function showHome(){
  $(ME).find('.networkpage, .neb-tabs').attr('hidden', true);
  $(ME).find('.homepage').removeAttr('hidden');
  $(ME).find('.neb-certwarn').empty();
  S.selected = null;
  setDirty(false);
  renderHeader();
}

// Back (#15): Nebula in the header, or Esc, as in Dev; asks first when
// there are unsaved changes.
function goBack(){
  var name = S.selected;
  var back = function(){
    showHome();
    refresh();
    var row = ME.querySelector('.neb-net[data-name="' + (window.CSS && CSS.escape ? CSS.escape(name) : name) + '"]');
    if (row) row.focus();
  };
  if (S.dirty) return ask('Discard the unsaved changes to ' + S.selected + '?', '', 'Discard', back);
  back();
}

// Unsaved-changes state for Save (#15), like Dev's "no control changes".
function setDirty(on){
  S.dirty = !!on;
  $(ME).find('.neb-dirty').toggleClass('dirty', S.dirty).text(S.dirty ? 'unsaved changes' : 'no changes');
}
$(ME).find('.neb-form input, .f-yaml').on('input change', function(){ setDirty(true); });

// The tabs (§X.3): arrow keys move between them, as a tab list does.
function selectTab(tab, focus){
  $(ME).find('.neb-tab').each(function(){
    var on = $(this).data('tab') == tab;
    this.setAttribute('aria-selected', on ? 'true' : 'false');
    this.tabIndex = on ? 0 : -1;
    if (on && focus) this.focus();
  });
  $(ME).find('.neb-pane').attr('hidden', true);
  $(ME).find('.pane-' + tab).removeAttr('hidden');
}
$(ME).find('.neb-tab').click(function(){ selectTab($(this).data('tab')); });
$(ME).find('.neb-tabs').on('keydown', function(e){
  if (e.key != 'ArrowRight' && e.key != 'ArrowLeft' && e.key != 'Home' && e.key != 'End') return;
  var tabs = $(ME).find('.neb-tab').filter(function(){ return !this.hidden; }).toArray();
  var i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  i = e.key == 'Home' ? 0 : e.key == 'End' ? tabs.length - 1 : (i + (e.key == 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  selectTab($(tabs[i]).data('tab'), true);
});

function openNetwork(name){
  var n = S.networks[name];
  if (!n) return;
  S.selected = name;
  S.lighthouses = JSON.parse(JSON.stringify(n.config.lighthouses || {}));
  var owned = n.owner == 'local';

  $(ME).find('.homepage').attr('hidden', true);
  $(ME).find('.networkpage, .neb-tabs').removeAttr('hidden');
  S.runfail = null;
  $(ME).find('.networkowner').text(owned ? 'this instance' : peerName(n.owner));
  if (owned) $(ME).find('.joined-note').attr('hidden', true);
  else $(ME).find('.joined-note').removeAttr('hidden');
  if (owned) $(ME).find('.tab-members').removeAttr('hidden');
  else $(ME).find('.tab-members').attr('hidden', true);

  renderServicePane(n);
  renderLighthouses();
  if (owned) loadMembers();

  swSet('useyaml', !!n.config.use_yaml);
  $(ME).find('.f-yaml').val(n.config.yaml || '');
  selectTab('svc');
  setDirty(false);
  renderHeader();
  ME.querySelector('.neb-scroll').scrollTop = 0;
}

// ---- certificate lifetimes (#5) ----
// Dates in American English ("Dec 30, 2026"), whatever the browser's language.
function fmtDate(d){ return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); }
var certBanner = null;
function renderExpiry(n){
  var ca = n.ca_not_after ? new Date(n.ca_not_after) : null;
  var host = n.host_not_after ? new Date(n.host_not_after) : null;
  if (ca && isNaN(ca)) ca = null;
  if (host && isNaN(host)) host = null;
  var line = $(ME).find('.expiryline'), host2 = ME.querySelector('.neb-certwarn');
  function banner(text){
    host2.textContent = '';
    certBanner = null;
    if (!text) return;
    certBanner = UI.banner(host2, { text: text, dot: 'bad' });
    certBanner.el.setAttribute('role', 'alert');
  }
  if (!ca && !host){ line.attr('hidden', true); banner(null); return; }
  // the network stops working at whichever comes first
  var first = (ca && host) ? (host < ca ? host : ca) : (ca || host);
  // host certs end 1 second before the CA by default: only blame the host
  // cert when it ends noticeably (a day+) earlier than the CA
  var hostFirst = host && (!ca || (ca - host) > 86400000);
  var which = hostFirst ? 'This host\u2019s certificate' : 'The network\u2019s CA';
  var txt = fmtDate(first);
  if (ca && host && Math.abs(ca - host) > 86400000) txt += ' (this host) \u00b7 CA ' + fmtDate(ca);
  line.removeAttr('hidden').find('.certexpiry').text(txt);
  var left = first - Date.now();
  var days = Math.round(left / 86400000);
  if (left < 0){
    banner(which + ' expired on ' + fmtDate(first) + '. Members can\u2019t connect until the network is recreated (the app can\u2019t renew certificates yet).');
  } else if (days <= 30){
    banner(which + ' expires on ' + fmtDate(first) + ' \u2014 ' + (days < 1 ? 'today' : 'in ' + days + (days == 1 ? ' day' : ' days')) + '. After that members can\u2019t connect. The app can\u2019t renew certificates yet, so plan to recreate the network before then.');
  } else banner(null);
}

// ---- Run now help (#2) and the web-UI reachability note (#9) ----
function runHint(t){
  var base = 'The tunnel runs as a child process of Newbound \u2014 no systemd needed. ';
  switch (t.os){
    case 'linux':
      if (t.ready === true) return base + 'The engine already has the network permission it needs, so no sudo either.';
      if (t.ready === false) return base + 'On Linux the engine needs a one-time network permission first (one sudo command, below).';
      return base + 'On Linux the engine may need a one-time network permission; if Run now fails, it shows the command.';
    case 'macos':
      return t.ready === true ? base + 'Newbound runs as root here, so it can create the tunnel.'
        : base + 'But macOS lets only root create the tunnel, so Run now works only when Newbound runs as root.';
    case 'windows':
      return t.ready === true ? base + 'Newbound runs as administrator, so it can create the tunnel.'
        : base + 'But Windows lets only an administrator create the tunnel, so Run now needs Newbound started with \u201cRun as administrator\u201d.';
    default:
      return base + 'Creating the tunnel usually needs root on this system.';
  }
}
function renderRunHelp(n){
  var t = (S.runfail && S.runfail.tun) || (S.info && S.info.tun) || {};
  $(ME).find('.runhint').text(runHint(t));
  var box = $(ME).find('.runfix');
  // show the fix after a failed start, or up front when we already know it's needed
  var show = !n.running && (S.runfail || t.ready === false);
  if (!show){ box.attr('hidden', true); return; }
  if (S.runfail && S.runfail.reason && S.runfail.reason != 'tun_permission'){
    box.find('.runfix-how').text(S.runfail.msg);
    box.find('.neb-cmd').attr('hidden', true);
    box.find('.runfix-note').text('');
  } else {
    box.find('.runfix-how').text(t.how || 'This computer didn\u2019t let the nebula engine create its network interface.');
    if (t.fix) { box.find('.neb-cmd').removeAttr('hidden'); box.find('.runfix-cmd').text(t.fix); }
    else box.find('.neb-cmd').attr('hidden', true);
    box.find('.runfix-note').text(t.note || '');
  }
  var log = S.runfail && S.runfail.details;
  if (log){ box.find('.runfix-details').removeAttr('hidden'); box.find('.runfix-log').text(log); }
  else box.find('.runfix-details').attr('hidden', true);
  box.removeAttr('hidden');
}
// Copy text and flash the button; plain-HTTP pages have no async clipboard,
// so fall back to select + execCommand.
function copyText(txt, btn){
  var label = btn.text();
  function done(){ btn.text('Copied'); setTimeout(function(){ btn.text(label); }, 1500); }
  function fallback(){
    var ta = $('<textarea class="neb-offscreen"></textarea>').val(txt).appendTo(ME);
    ta[0].select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (x) {}
    ta.remove();
    if (ok) done(); else status('This browser blocked copying. Select the text and copy it by hand.', 'err');
  }
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(txt).then(done, fallback);
  else fallback();
}
$(ME).find('.copyfix').click(function(){ copyText($(ME).find('.runfix-cmd').text(), $(this)); });

function isLoopback(a){ return /^(127\.|localhost$|::1$|\[::1\]$)/.test((a || '').trim()); }
function renderLoopback(){
  var a = S.info && S.info.http_address;
  var el = $(ME).find('.loopback-hint');
  if (!isLoopback(a)){ el.attr('hidden', true); return; }
  var where = S.peer ? peerName(S.peer) + '\u2019s' : 'this';
  el.removeAttr('hidden').text('Phones and other members can\u2019t open Newbound\u2019s web page over this network: it only listens on ' +
    where + ' computer (http_address=' + a + ' in config.properties). Setting http_address=0.0.0.0 and restarting Newbound ' +
    'would change that \u2014 it\u2019s a platform setting, so this app only reports it.');
}

function renderServicePane(n){
  var c = n.config;
  var st = $(ME).find('.tunnelstate');
  st.find('.nb-dot').toggleClass('ok', !!n.running).toggleClass('off', !n.running);
  st.find('.tunnelstate-msg').text(
    n.supervised ? 'tunnel running (supervised)'
    : n.service_running ? 'tunnel running (systemd)'
    : n.outside ? 'tunnel running (started outside Newbound, so stop it where it was started)'
    : 'tunnel not running');
  if (n.supervised) { $(ME).find('.svc-runnow').attr('hidden', true); $(ME).find('.svc-stopnow').removeAttr('hidden'); }
  // started outside Newbound (macOS: sudo in Terminal): Newbound can neither start a second copy nor stop it
  else if (n.outside) { $(ME).find('.svc-runnow').attr('hidden', true); $(ME).find('.svc-stopnow').attr('hidden', true); }
  else { $(ME).find('.svc-runnow').removeAttr('hidden'); $(ME).find('.svc-stopnow').attr('hidden', true); }
  swSet('boot', !!n.boot);
  // systemd controls only where systemd exists — elsewhere they can only fail
  if (S.systemd) $(ME).find('.systemd-only').removeAttr('hidden');
  else $(ME).find('.systemd-only').attr('hidden', true);
  swSet('installed', !!n.service);
  swSet('running', !!n.service_running);
  swSet('amlighthouse', !!c.am_lighthouse);
  $(ME).find('.f-publicaddr').val(c.public_address || '');
  togglePublicAddr();
  $(ME).find('.f-host').val(c.host || '');
  $(ME).find('.f-port').val(c.port || '');
  $(ME).find('.f-subnet').val(c.subnet || '');
  $(ME).find('.f-ipaddr').val(c.ip_address || '');
  $(ME).find('.f-groups').val(c.groups || '');
  renderExpiry(n);
  renderFirewall(n);
  renderUfw(n);
  renderRunHelp(n);
  renderLoopback();
}

// After any service action, re-read reality instead of trusting the click.
function refreshNetworkPage(){
  var name = S.selected;
  send_info(function(result){
    var o = outcome(result);
    if (o.ok && result.data && result.data.networks){
      S.info = result.data;
      renderNetworks(result.data.networks);
      if (name && S.networks[name] && S.selected == name){
        var n = S.networks[name];
        renderServicePane(n);
      }
    }
  }, S.peer);
}

function serviceAction(sendFn, label){
  busy('.svc-restart', true);
  swBusy('installed', true); swBusy('running', true);
  status(label + '…', 'busy');
  sendFn(S.selected, function(result){
    busy('.svc-restart', false);
    swBusy('installed', false); swBusy('running', false);
    var o = outcome(result);
    // service commands answer OK or pass through the tool's own words
    status(o.ok ? (o.msg == 'OK' ? label + ': done' : o.msg) : o.msg, o.ok ? 'ok' : 'err');
    refreshNetworkPage();
  }, S.peer);
}
$(ME).find('.svc-restart').click(function(){ serviceAction(send_restart_service, 'Restarting'); });

// The supervised service model: the tunnel is a child process of Newbound.
// start answers honestly (err with the process output when nebula dies at
// launch), stop kills the tracked child, and info reports the real state.
$(ME).find('.svc-runnow').click(function(){
  busy('.svc-runnow', true);
  status('Starting ' + S.selected + '…', 'busy');
  send_start(S.selected, function(result){
    busy('.svc-runnow', false);
    var o = outcome(result);
    // the status gets one sentence; the fix and the raw log go in the pane (#2)
    S.runfail = o.ok ? null : (result && result.data && typeof result.data == 'object' ? result.data : { msg: o.msg });
    status(o.ok ? ((result.data && result.data.msg) || (S.selected + ' is running')) : o.msg, o.ok ? 'ok' : 'err');
    refreshNetworkPage();
  }, S.peer);
});
$(ME).find('.svc-stopnow').click(function(){
  busy('.svc-stopnow', true);
  status('Stopping ' + S.selected + '…', 'busy');
  send_stop(S.selected, function(result){
    busy('.svc-stopnow', false);
    var o = outcome(result);
    status(o.ok ? S.selected + ' stopped' : o.msg, o.ok ? 'ok' : 'err');
    refreshNetworkPage();
  }, S.peer);
});
function setBoot(on){
  send_set_boot(S.selected, on, function(result){
    var o = outcome(result);
    status(o.ok ? (S.selected + (on ? ' will start at boot' : ' will not start at boot')) : o.msg, o.ok ? 'ok' : 'err');
    refreshNetworkPage();
  }, S.peer);
}

// ---- save configuration ----
// From the header's page action, which never looks disabled (§X.10): with
// nothing changed it says so instead.
function saveConfig(pressed){
  if (!S.selected) return;
  if (!S.dirty){ if (pressed === true) UI.toast('no changes'); return; }
  var d = {
    host: $(ME).find('.f-host').val(),
    subnet: $(ME).find('.f-subnet').val(),
    ip_address: $(ME).find('.f-ipaddr').val(),
    port: $(ME).find('.f-port').val(),
    groups: $(ME).find('.f-groups').val(),
    am_lighthouse: swOn('amlighthouse'),
    public_address: ($(ME).find('.f-publicaddr').val() || '').trim(),
    lighthouses: S.lighthouses,
    hosts: (S.networks[S.selected].config.hosts || {}),
    use_yaml: swOn('useyaml')
  };
  if (d.use_yaml) d.yaml = $(ME).find('.f-yaml').val();
  // the members-only rule and the blocklist aren't fields here: send the stored
  // ones back, so a save never opens the network or unblocks a removed member
  var cfg = S.networks[S.selected].config;
  if (cfg.firewall !== undefined) d.firewall = cfg.firewall;
  if (cfg.blocklist) d.blocklist = cfg.blocklist;
  var h = hdr();
  if (h) h.setBusy('Saving…');
  send_save_config(S.selected, d, function(result){
    if (h) h.setBusy(false);
    var o = outcome(result);
    setDirty(!o.ok);
    if (o.ok && result.data){
      S.networks[S.selected].config = result.data;
      $(ME).find('.f-yaml').val(result.data.yaml || '');
    }
    status(o.ok ? 'Configuration saved. Restart the tunnel or service to apply it.' : o.msg, o.ok ? 'ok' : 'err');
  }, S.peer);
}

// ---- lighthouses (state, not DOM) ----
var lhTable = null;
function renderLighthouses(){
  var box = ME.querySelector('.lighthouselist');
  var ids = Object.keys(S.lighthouses);
  var rows = ids.map(function(id){ var lh = S.lighthouses[id]; return { id: id, peer: peerName(id), private_ip: lh.private_ip, public_ip: lh.public_ip, port: lh.port }; });
  lhTable = UI.table(box, {
    name: 'nebula-lighthouses',
    columns: [
      { id: 'peer', label: 'Peer', sub: { text: function(r){ return r.id; }, mono: true } },
      { id: 'private_ip', label: 'Private IP', mono: true },
      { id: 'public_ip', label: 'Public IP', mono: true },
      { id: 'port', label: 'Port', num: true }
    ],
    rows: rows,
    actions: function(r){ return [
      { label: 'Edit', onClick: function(){ editLighthouse(r.id); } },
      { label: 'Remove', danger: true, onClick: function(){
        delete S.lighthouses[r.id];
        setDirty(true);
        renderLighthouses();
        status('Lighthouse removed from the draft — save the configuration to apply.', 'ok');
      } }
    ]; },
    empty: { text: 'No lighthouses.', help: 'Fine for Newbound peers; a network with phones needs one.' }
  });
}

function editLighthouse(id){
  var v = id ? Object.assign({ peer: id }, S.lighthouses[id]) : null;
  openModal('lighthouse', 'Lighthouse', ME.querySelector('.addlighthousebutton'), {
    value: v,
    save: function(data){
      closeModal();
      S.lighthouses[data.peer] = { private_ip: data.private_ip, public_ip: data.public_ip, port: data.port };
      setDirty(true);
      renderLighthouses();
      status('Lighthouse noted in the draft — save the configuration to apply.', 'ok');
    }
  });
}
$(ME).find('.addlighthousebutton').click(function(){ editLighthouse(null); });

// ---- members (owner only) ----
function connectedPeers(){
  var out = [];
  for (var i in document.peers) if (document.peers[i].connected) out.push(i);
  return out;
}

function loadMembers(){
  send_members(S.selected, function(result){
    var o = outcome(result);
    S.members = o.ok ? (result.data || {}) : {};
    renderMembers();
  }, S.peer);
}

function renderMembers(){
  renderBlocked();
  var nopeers = connectedPeers().length == 0;
  if (nopeers) $(ME).find('.nopeers-hint').removeAttr('hidden');
  else $(ME).find('.nopeers-hint').attr('hidden', true);
  if (nopeers) $(ME).find('.addmemberbutton').attr('disabled', true);
  else $(ME).find('.addmemberbutton').removeAttr('disabled');
  var rows = Object.keys(S.members).map(function(id){
    var m = S.members[id];
    var exp = m.not_after ? new Date(m.not_after) : null;
    if (exp && isNaN(exp)) exp = null;
    return { id: id, m: m, name: m.name || peerName(id),
      sub: m.kind == 'phone' ? 'phone · ' + (m.mode == 'b2' ? 'phone made its own key' : 'key made by Newbound') : id,
      phone: m.kind == 'phone', ip: m.ip_address || '', groups: m.groups || '',
      added: m.added ? m.added * 1000 : 0, expires: exp ? exp.getTime() : 0,
      soon: !!(exp && (exp - Date.now()) < 30 * 86400000) };
  });
  UI.table(ME.querySelector('.memberlist'), {
    name: 'nebula-members',
    columns: [
      { id: 'name', label: 'Member', sub: { text: function(r){ return r.sub; }, mono: true } },
      { id: 'ip', label: 'Private IP', mono: true },
      { id: 'groups', label: 'Groups' },
      { id: 'added', label: 'Added', text: function(r){ return r.added ? fmtDate(new Date(r.added)) : '\u2014'; }, value: function(r){ return r.added; } },
      // an expiry within 30 days gets ⚠ (§X.7; the kit's table can't color one cell: a kit gap)
      { id: 'expires', label: 'Expires', text: function(r){ return r.expires ? (r.soon ? '\u26A0 ' : '') + fmtDate(new Date(r.expires)) : '\u2014'; }, value: function(r){ return r.expires; } }
    ],
    rows: rows,
    actions: function(r){ return [{ label: 'Remove…', danger: true, onClick: function(){ removeMember(r.id, r.m); } }]; },
    empty: { text: 'No members yet.' }
  });
}

// ---- Remove (ENROLLMENT §4): block the cert here, then on every member ----
function removeMember(id, m){
  var name = m.name || peerName(id);
  ask('Remove ' + name + ' from ' + S.selected + '?', 'Its certificate goes on this network\u2019s blocklist: this host and every Newbound member will refuse it' +
      (m.kind == 'phone' ? ', and the phone can no longer connect' : '') + '. This can\u2019t be undone \u2014 to bring it back, add it again.', 'Remove', function(){
    var net = S.selected;
    status('Removing ' + name + '\u2026', 'busy');
    send_remove_member(net, id, function(result){
      var o = outcome(result);
      if (!o.ok){ status(o.msg, 'err'); loadMembers(); return; }
      var bl = result.data.blocklist || {};
      if (S.networks[net]) S.networks[net].config.blocklist = bl;
      var peers = Object.keys(S.members).filter(function(k){ return k != id && S.members[k].kind != 'phone'; });
      pushPolicy(net, peers, function(failures){
        var head = result.data.msg;
        if (!peers.length) status(head, result.data.fingerprint ? 'ok' : 'err');
        else if (failures.length) status(head + ' Not yet blocked on: ' + failures.join('; ') + '. Sync mesh resends it.', 'err');
        else status(head + ' Also blocked on ' + peers.length + (peers.length == 1 ? ' member.' : ' members.'), 'ok');
        loadMembers();
      });
    }, S.peer);
  });
}

// The network's policy for Newbound members: the blocklist (removed certs)
// and, on networks made since Phase 3, the member-only inbound rules.
// Sent on Remove and on every Sync mesh, so members that were offline catch up.
function pushPolicy(net, peers, done){
  var cfg = (S.networks[net] && S.networks[net].config) || {};
  var bl = cfg.blocklist || {}, fw = cfg.firewall || '';
  var jobs = [], failures = [];
  peers.forEach(function(p){
    function note(r){ var o = outcome(r); if (!o.ok) failures.push(peerName(p) + ' (' + o.msg + ')'); }
    function firewall(cb){ if (fw) send_set_firewall(net, fw, function(r){ note(r); cb(); }, p); else cb(); }
    // one after the other on each member: both rewrite its connection.json and config.yml
    if (Object.keys(bl).length) jobs.push(function(cb){ send_update_blocklist(net, bl, function(r){ note(r); firewall(cb); }, p); });
    else if (fw) jobs.push(firewall);
  });
  var n = jobs.length;
  if (!n) return done(failures);
  jobs.forEach(function(job){ job(function(){ if (--n == 0) done(failures); }); });
}

function renderBlocked(){
  var bl = (S.networks[S.selected] && S.networks[S.selected].config.blocklist) || {};
  var fps = Object.keys(bl), box = $(ME).find('.blockedbox');
  if (!fps.length){ box.attr('hidden', true); return; }
  var rows = fps.map(function(fp){ var e = bl[fp] || {}; return { id: fp, name: e.name || '\u2014', removed: e.removed || 0, fp: fp.slice(0, 16) + '\u2026' }; });
  UI.table(ME.querySelector('.blockedlist'), {
    name: 'nebula-blocked',
    sort: { id: 'removed', dir: 'desc' },
    columns: [
      { id: 'name', label: 'Name' },
      { id: 'removed', label: 'Removed', text: function(r){ return r.removed ? fmtDate(new Date(r.removed * 1000)) : '\u2014'; }, value: function(r){ return r.removed; } },
      { id: 'fp', label: 'Certificate fingerprint', mono: true }
    ],
    rows: rows
  });
  box.removeAttr('hidden');
}

// Propose the lowest free host number, checking members, lighthouses, and this host.
function proposeIP(){
  var subnet = $(ME).find('.f-subnet').val() || S.networks[S.selected].config.subnet || '';
  var used = {};
  for (var id in S.members) if (S.members[id].ip_address) used[S.members[id].ip_address.split('/')[0]] = 1;
  for (var id in S.lighthouses) if (S.lighthouses[id].private_ip) used[S.lighthouses[id].private_ip] = 1;
  var own = ($(ME).find('.f-ipaddr').val() || '').split('/')[0];
  if (own) used[own] = 1;
  for (var n = 2; n < 255; n++){
    var ip = subnet.replace('X', '' + n);
    if (!used[ip.split('/')[0]]) return ip;
  }
  return subnet.replace('X', '2');
}

// ---- the peer mesh: Newbound is the lighthouse ----
// A nebula lighthouse does two jobs: it tells members each other's public
// endpoints, and it triggers hole punching. The encrypted Newbound peer
// network already reaches every member, so it can do the first job itself:
// gather each member's local candidates + the addresses the peer layer
// OBSERVED for their connections, then push the merged map to everyone.
// save_config renders it into static_host_map with punchy on — members
// punch through to each other directly, no publicly reachable host needed.
function syncMesh(quiet, lead){
  var name = S.selected;
  var cfg = S.networks[name].config;
  var port = cfg.port;
  var ownerUuid = S.peer ? S.peer : S.mypeerid;
  // phones aren't on the Newbound peer network: they get the map in their join code
  var ids = Object.keys(S.members).filter(function(id){ return S.members[id].kind != 'phone'; });
  if (!ids.length){ if (!quiet) status('No members yet — the mesh has nothing to sync.', 'ok'); return; }
  busy('.syncmeshbutton', true);
  if (!quiet) status('Syncing the mesh: gathering addresses over the peer network…', 'busy');

  var hosts = {};          // overlay ip -> [ 'ip:port', ... ]
  var ownerVotes = {};     // what members observe as the owner's public face
  var failures = [];
  var ownerIp = (cfg.ip_address || '').split('/')[0];

  function addHost(ip, eps){
    if (!hosts[ip]) hosts[ip] = [];
    for (var i in eps) if (eps[i] && hosts[ip].indexOf(eps[i]) == -1) hosts[ip].push(eps[i]);
  }
  function label(p){ return p ? peerName(p) : 'this instance'; }

  // Every peer call is tracked until it answers, and an answer always counts
  // (even one whose handling throws), so the button always comes back. A
  // member that doesn't answer takes the peer network ~40 s to give up on,
  // per step: after 5 s the status names who it is waiting for, and after
  // 3 minutes (a dropped page connection never answers) the sync gives up.
  var pending = {}, nextKey = 0, finished = false, began = Date.now(), shown = '';
  function track(who, fn, after){
    var key = ++nextKey;
    pending[key] = { who: who, after: after };
    return function(result){
      if (finished || !pending[key]) return;
      delete pending[key];
      try { fn(result, outcome(result)); } catch (e) { failures.push(who + ': ' + e.message); }
      for (var k in pending) if (pending[k].after === after) return;
      after();
    };
  }
  var ticker = setInterval(function(){
    var who = [];
    for (var k in pending) if (who.indexOf(pending[k].who) == -1) who.push(pending[k].who);
    var secs = Math.round((Date.now() - began) / 1000);
    if (secs >= 180) return finish(failures.concat(['no answer from ' + (who.length ? who.join(', ') : 'the peer network') + ' after 3 minutes. Press Sync mesh to try again']));
    var m = 'Syncing the mesh: waiting for ' + (who.length ? who.join(', ') : 'the peer network') + '…';
    if (secs >= 5 && m != shown){ shown = m; status(m, 'busy'); }
  }, 1000);
  function finish(problems){
    if (finished) return;
    finished = true;
    clearInterval(ticker);
    busy('.syncmeshbutton', false);
    var head = lead ? lead + ' ' : '';
    if (problems.length) status(head + 'Mesh synced with problems: ' + problems.join('; '), 'err');
    else status(head + 'Mesh synced across ' + (ids.length + 1) + ' hosts — members reach each other without a public lighthouse.', 'ok');
    refreshNetworkPage();
  }

  // 2. push the same map to every member, then apply it locally
  function gathered(){
    for (var a in ownerVotes){ addHost(ownerIp, [a + ':' + port]); }
    ids.forEach(function(id){
      send_update_hosts(name, hosts, track(label(id), function(result, o){
        if (!o.ok) failures.push(label(id) + ': ' + o.msg);
      }, pushed), id);
    });
    send_update_hosts(name, hosts, track(label(S.peer), function(result, o){
      if (!o.ok) failures.push('this instance: ' + o.msg);
    }, pushed), S.peer);
  }
  // 3. then the blocklist and firewall mode, so offline members catch up
  function pushed(){
    pushPolicy(name, ids, function(pf){ finish(failures.concat(pf)); });
  }

  // 1. gather: the owner's own local candidates
  send_endpoints(name, '', track(label(S.peer), function(result, o){
    if (o.ok && result.data.endpoints) addHost(ownerIp, result.data.endpoints);
  }, gathered), S.peer);

  ids.forEach(function(id){
    var mip = (S.members[id].ip_address || '').split('/')[0];
    // what the owner's peer layer observed for this member
    send_endpoints(name, id, track(label(S.peer), function(result, o){
      if (o.ok && result.data.observed) addHost(mip, [result.data.observed + ':' + port]);
    }, gathered), S.peer);
    // the member's own local candidates + its view of the owner
    send_endpoints(name, ownerUuid, track(label(id), function(result, o){
      if (!o.ok) return failures.push(label(id) + ': ' + o.msg);
      if (result.data.endpoints) addHost(mip, result.data.endpoints);
      if (result.data.observed) ownerVotes[result.data.observed] = 1;
    }, gathered), id);
  });
}
$(ME).find('.syncmeshbutton').click(function(){ syncMesh(false); });

$(ME).find('.addmemberbutton').click(function(){
  openModal('member', 'Add member', this, {
    value: { ip_address: proposeIP(), groups: '', peer: null },
    save: function(data){
      closeModal();
      var servicename = S.selected;
      var target = data.peer;
      var cfg = S.networks[servicename].config;
      var subnet = $(ME).find('.f-subnet').val() || cfg.subnet;
      var port = $(ME).find('.f-port').val() || cfg.port;
      var owner = S.peer ? S.peer : S.mypeerid;
      status('Checking ' + peerName(target) + '…', 'busy');
      // A device holds one network per name, and every device proposes
      // nebula1: don't sign for a join that would be refused (join_network
      // refuses it too, so its certificates are never overwritten).
      send_info(function(ri){
      var clash = null, ro = outcome(ri);
      if (!ro.ok) return status('Couldn’t check ' + peerName(target) + ', so nothing was signed: ' + ro.msg, 'err');
      if (ri.data && ri.data.networks)
        ri.data.networks.forEach(function(n){ if (n.name == servicename && n.owner != owner) clash = n; });
      if (clash) return status(peerName(target) + (clash.owner == 'local' ? ' already has its own network called ' : ' is already in a different network called ') +
        servicename + '. Adding it would overwrite that network’s certificates, so nothing was changed. Create a network with another name to add ' + peerName(target) + '.', 'err');
      status('Signing a certificate for ' + peerName(target) + '…', 'busy');
      send_add_member(servicename, target, data.ip_address, data.groups || '', function(result){
        var o = outcome(result);
        if (!o.ok){ status('Could not sign the member certificate: ' + o.msg, 'err'); return; }
        var b = result.data;
        status('Delivering credentials to ' + peerName(target) + '…', 'busy');
        send_join_network(servicename, subnet, data.ip_address, '' + port, owner,
                          b.ca_crt, b.host_crt, b.host_key, S.lighthouses, data.groups || '',
        function(result2){
          var o2 = outcome(result2);
          status(o2.ok ? peerName(target) + ' joined ' + servicename + ' — syncing the mesh so everyone can reach it…'
                       : 'Signed, but the peer could not join: ' + o2.msg,
                 o2.ok ? 'busy' : 'err');
          send_members(servicename, function(result3){
            var o3 = outcome(result3);
            S.members = o3.ok ? (result3.data || {}) : {};
            renderMembers();
            if (o2.ok && !o3.ok) status(peerName(target) + ' joined ' + servicename + ', but the member list didn’t load: ' + o3.msg + ' Press Sync mesh once it shows.', 'err');
            else if (o2.ok) syncMesh(true, peerName(target) + ' joined ' + servicename + '.');
          }, S.peer);
        }, target);
      }, S.peer);
      }, target);
    }
  });
});

// ---- the dialogs: short forms in the kit's popover, under the button that
// opened them (§X.12); Add a phone in the kit's drawer. Esc closes them. ----
var POPH = null;
function openModal(ctl, title, btn, data){
  closeModal();
  var body = document.createElement('div');
  body.className = 'neb-pop-ctl';
  data.close = closeModal;
  var h = UI.pop(btn, { title: title, body: body, onClose: function(){ if (POPH === h) { POPH = null; afterClose(); } } });
  if (!h) return;
  POPH = h;
  POPH.kind = 'pop';
  installControl(body, 'nebula', ctl, function(){}, data);
}
function afterClose(){
  var hadPhone = !!PHONE;
  wipePhone();
  if (hadPhone && S.selected) loadMembers();
}
function closeModal(){
  if (POPH) { var h = POPH; POPH = null; h.close(); afterClose(); }
}
// Esc: the kit closes its own popover, drawer, menu or confirm first; with
// none open, Esc goes back from a network (as in Dev). Ctrl/⌘+S saves.
window.addEventListener('keydown', function(e){
  if (!UI) return;
  var open = Array.prototype.some.call(document.querySelectorAll('.nb-pop, .nb-drawer, .nb-tmenu, .fixed-wrap, [role=menu], [role=dialog], [role=alertdialog]'),
    function(el){ return el.getClientRects().length > 0; });
  if (e.key == 'Escape'){
    if (open || e.defaultPrevented) return;
    if (S.selected) { e.preventDefault(); goBack(); }   // Back (Esc), as in Dev
    return;
  }
  // Ctrl/\u2318+S saves the open network's configuration, as in Dev
  if ((e.ctrlKey || e.metaKey) && (e.key == 's' || e.key == 'S') && S.selected && !open){
    e.preventDefault();
    saveConfig();
  }
}, true);

// ---- public address of this host, when it is its own lighthouse ----
function togglePublicAddr(){
  if (swOn('amlighthouse')) $(ME).find('.publicaddr').removeAttr('hidden');
  else $(ME).find('.publicaddr').attr('hidden', true);
}

// ---- Add a phone: Mode A of ENROLLMENT.md (one scan) ----
// add_phone signs the cert and returns the join payload, private key
// included. The key lives only in PHONE (this page's memory) until the code
// expires or the drawer closes; then it is dropped. Nothing is stored.
var PHONE = null;   // { join, url, deadline, timer }

function wipePhone(){
  if (!PHONE) return;
  if (PHONE.timer) clearInterval(PHONE.timer);
  if (PHONE.join) PHONE.join.key = null;
  PHONE.join = null; PHONE.url = null;
  PHONE = null;
}

function loadQR(cb){
  if (window.QRCode && window.QRCode.Model) return cb();
  var s = document.createElement('script');
  s.src = '../app/asset/nebula/vendor/qrcode.js';
  s.onload = function(){ cb(); };
  s.onerror = function(){ cb('The QR encoder didn’t load.'); };
  document.head.appendChild(s);
}

// ENROLLMENT §1.1: JSON -> raw DEFLATE -> base64url (no padding) -> newbound://join?v=1&d=
function b64url(bytes){
  var s = '';
  for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function joinURL(obj){
  if (typeof CompressionStream == 'undefined')
    return Promise.reject(new Error('This browser can’t compress the code (no CompressionStream). Use a current Chrome, Edge, Firefox or Safari.'));
  var stream = new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Response(stream).arrayBuffer().then(function(buf){
    return 'newbound://' + obj.kind + '?v=1&d=' + b64url(new Uint8Array(buf));
  });
}

function qrSVG(text){
  var L = QRCode.CorrectLevel.L;
  var m = new QRCode.Model(QRCode.typeNumberFor(text, L), L);
  m.addData(text); m.make();
  var n = m.getModuleCount(), q = 4, d = '';
  for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (m.isDark(r, c)) d += 'M' + (c + q) + ' ' + (r + q) + 'h1v1h-1z';
  var size = n + 2 * q, px = Math.max(4, Math.floor(560 / size));
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" width="' + (size * px) + '" height="' + (size * px) +
    '" shape-rendering="crispEdges" role="img" aria-label="Join code for this phone"><rect width="' + size + '" height="' + size + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
}

function slug(s){ return (s || 'phone').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'phone'; }
function download(name, text, type){
  var a = document.createElement('a');
  var url = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
  a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); }, 1000);
}

// ENROLLMENT §2.1: a plain nebula YAML with the PEMs inline, for
// Defined Networking's Mobile Nebula app until nebula mobile ships.
function mobileNebulaYAML(j){
  function pem(s){ return '|\n' + String(s || '').trim().split('\n').map(function(l){ return '    ' + l; }).join('\n') + '\n'; }
  var shm = '', hosts = '';
  for (var i in j.lighthouses){
    var lh = j.lighthouses[i];
    shm += '  "' + lh.nebula_ip + '": [' + lh.addrs.map(function(a){ return '"' + a + '"'; }).join(', ') + ']\n';
    hosts += '    - "' + lh.nebula_ip + '"\n';
  }
  for (var ip in (j.static_hosts || {})){
    var isLh = j.lighthouses.some(function(l){ return l.nebula_ip == ip; });
    if (!isLh) shm += '  "' + ip + '": [' + j.static_hosts[ip].map(function(a){ return '"' + a + '"'; }).join(', ') + ']\n';
  }
  return '# ' + j.device_name + ' on ' + j.network + ' (made by the Newbound nebula app)\n' +
    '# Contains this phone’s private key: import it, then delete the file.\n' +
    'pki:\n  ca: ' + pem(j.ca) + '  cert: ' + pem(j.cert) + '  key: ' + pem(j.key) +
    'static_host_map:\n' + shm +
    'lighthouse:\n  am_lighthouse: false\n  interval: 60\n  hosts:\n' + hosts +
    'listen:\n  host: 0.0.0.0\n  port: 0\n' +
    'punchy:\n  punch: true\n  respond: true\n' +
    'tun:\n  mtu: 1300\n' +
    'firewall:\n  outbound:\n    - port: any\n      proto: any\n      host: any\n' +
    '  inbound:\n    - port: any\n      proto: icmp\n      host: any\n';
}

// The phone's steps share one drawer; each step fills its body.
function phoneDrawer(title){
  if (POPH && POPH.kind == 'drawer'){
    POPH.el.querySelector('h2').textContent = title;
    POPH.body.textContent = '';
    return POPH.body;
  }
  closeModal();
  var h = UI.drawer({ title: title, body: document.createElement('div'), from: ME.querySelector('.addphonebutton'),
    onClose: function(){ if (POPH === h) { POPH = null; afterClose(); } } });
  if (!h) return null;
  POPH = h;
  POPH.kind = 'drawer';
  POPH.body.textContent = '';
  return POPH.body;
}
function field(label, cls, help, tag){
  var f = UI.field({ label: label, type: tag || 'text', help: help });
  f.input.classList.add(cls);
  return f;
}

function phoneStep1(err, fix){
  var body = phoneDrawer('Add a phone');
  if (!body) return;
  var d = $('<div class="phonedlg"></div>');
  var fName = field('Phone name', 'ph-name', 'e.g. Alex’s iPhone');
  fName.input.maxLength = 64;
  var fGroups = field('Extra groups (optional)', 'ph-groups', 'Comma separated — member and phone are always added');
  var fPub = field('The phone\u2019s public key', 'ph-pub', null, 'textarea');
  fPub.input.spellcheck = false;
  fPub.input.placeholder = '-----BEGIN NEBULA X25519 PUBLIC KEY-----\n…\n-----END NEBULA X25519 PUBLIC KEY-----';
  fPub.classList.add('ph-publabel');
  d.append(fName, fGroups, fPub,
    $('<p class="neb-hint ph-explain"></p>'),
    $('<button type="button" class="nb-btn quiet ph-modeswitch"></button>'),
    $('<div class="ph-b1"><button type="button" class="nb-btn secondary" disabled>Invite over home Wi-Fi</button><span class="neb-hint ph-b1why"></span></div>'),
    $('<p class="neb-err ph-err" role="alert" hidden></p>'),
    $('<div class="ph-fix" hidden></div>'),
    $('<div class="nb-foot"><button type="button" class="nb-btn secondary ph-cancel">Cancel</button><button type="button" class="nb-btn main ph-make">Make join code</button></div>'));
  // Mode A (default): Newbound makes the key. B2: the phone made its own and
  // only its public key comes here (ENROLLMENT §3.2).
  function setMode(b2){
    d.data('b2', b2);
    if (!b2) d.find('.ph-publabel').attr('hidden', true); else d.find('.ph-publabel').removeAttr('hidden');
    d.find('.ph-make').text(b2 ? 'Sign the key' : 'Make join code');
    d.find('.ph-modeswitch').text(b2 ? 'Let Newbound make the key instead (one scan)' : 'The phone made its own key? Paste its public key');
    d.find('.ph-explain').text(b2
      ? 'Stricter: the phone\u2019s private key never leaves the phone. Paste the public key it shows; Newbound signs it and gives back a code with the certificate (nothing secret in it).'
      : 'Newbound makes the phone\u2019s key and puts everything in one QR code. Anyone who sees the code can join ' + S.selected + ' as this phone, so show it only to the phone. The code disappears after 10 minutes.');
  }
  d.find('.ph-modeswitch').click(function(){ setMode(!d.data('b2')); });
  // Mode B1 (invite over home Wi-Fi) waits on platform decisions: docs/INVITES.md
  d.find('.ph-b1why').text('Coming later: it needs a Newbound platform decision. Pasting the phone\u2019s public key keeps its key on the phone too.' +
    (isLoopback(S.info && S.info.http_address) ? ' (Newbound also isn\u2019t reachable on your network yet.)' : ''));
  setMode(false);
  d.find('.ph-cancel').click(closeModal);
  d.find('.ph-make').click(makePhone);
  d.find('.ph-name').on('keydown', function(e){ if (e.key == 'Enter') makePhone(); });
  $(body).append(d);
  if (err) phoneErr(err, fix);
  d.find('.ph-name').focus();
}

function phoneErr(msg, fix){
  var card = $(POPH ? POPH.body : ME);
  card.find('.ph-err').removeAttr('hidden').text(msg);
  var box = card.find('.ph-fix').empty().attr('hidden', true);
  if (fix){
    box.removeAttr('hidden').append($('<button type="button" class="nb-btn secondary"></button>').text(fix.label).click(function(){ closeModal(); fix.go(); }));
  }
}

function gotoTab(tab, focus){
  selectTab(tab);
  if (focus) setTimeout(function(){ $(ME).find(focus).focus(); }, 50);
}

function makePhone(){
  var card = $(POPH ? POPH.body : ME);
  var name = (card.find('.ph-name').val() || '').trim();
  var groups = (card.find('.ph-groups').val() || '').trim();
  var b2 = !!card.find('.phonedlg').data('b2');
  var pub = b2 ? (card.find('.ph-pub').val() || '').trim() : '';
  if (!name) return phoneErr('Give the phone a name first.');
  if (b2 && !pub) return phoneErr('Paste the public key the phone shows.');
  if (S.dirty) return phoneErr('Save your changes first — the phone gets the saved lighthouses.', { label: 'Save configuration', go: saveConfig });
  card.find('.ph-err').attr('hidden', true);
  busy('.ph-make', true);
  send_add_phone(S.selected, name, groups, pub, function(result){
    busy('.ph-make', false);
    var o = outcome(result);
    if (!o.ok){
      var r = result && result.data && result.data.reason;
      var fix = null;
      if (r == 'no_lighthouse'){
        var self = swOn('amlighthouse');
        fix = self ? { label: 'Open the Service tab', go: function(){ gotoTab('svc', '.f-publicaddr'); } }
                   : { label: 'Open the Lighthouses tab', go: function(){ gotoTab('lh'); } };
      }
      return phoneErr(o.msg, fix);
    }
    var j = result.data.join;
    if (j.kind == 'cert'){
      // B2: nothing secret, so no blur and no countdown
      PHONE = { join: j, deadline: null };
      return joinURL(j).then(function(url){
        if (!PHONE) return;
        PHONE.url = url;
        loadQR(function(err){ if (PHONE) certStep(err); });
      }, function(e){ phoneErr(e.message); });
    }
    // count down from now, not from the server clock
    PHONE = { join: j, deadline: Date.now() + (j.expires - j.created) * 1000 };
    joinURL(j).then(function(url){
      if (!PHONE) return;     // closed meanwhile
      PHONE.url = url;
      loadQR(function(err){ if (PHONE) phoneStep2(err); });
    }, function(e){ phoneErr(e.message); });
  }, S.peer);
}

function phoneStep2(qrErr){
  var j = PHONE.join, url = PHONE.url, long = url.length > 1800;
  var body = phoneDrawer('Add a phone');
  if (!body) return;
  var d = $('<div class="phonedlg">' +
      '<p class="ph-meta"></p>' +
      '<div class="ph-qrbox"><div class="ph-qr blurred"></div><button type="button" class="nb-btn main ph-show">Show code</button></div>' +
      '<p class="neb-hint ph-long" hidden>This code is long, so the QR is dense. If the phone can’t read it, use the file or the link.</p>' +
      '<div class="ph-actions">' +
        '<button type="button" class="nb-btn secondary ph-dl">Download .nbjoin</button>' +
        '<button type="button" class="nb-btn secondary ph-copy">Copy link</button>' +
        '<button type="button" class="nb-btn secondary ph-yaml" title="A nebula YAML for Defined Networking’s Mobile Nebula app">Download for Mobile Nebula</button>' +
      '</div>' +
      '<p class="neb-hint ph-scanhint">Scan with the phone’s camera once nebula mobile is installed. Until then, the Mobile Nebula file works with Defined Networking’s app. The files hold the phone’s private key: send them only to the phone, then delete them.</p>' +
      '<div class="nb-foot"><button type="button" class="nb-btn main ph-done">Done</button></div>' +
  '</div>');
  d.find('.ph-meta').append($('<b></b>').text(j.device_name), document.createTextNode(' · ' + j.ip.split('/')[0] + ' on ' + j.network + ' · '),
    $('<span class="ph-when"></span>').append(document.createTextNode('code disappears in '), $('<span class="ph-left"></span>')));
  if (long){ d.find('.ph-actions').insertBefore(d.find('.ph-qrbox')); d.find('.ph-long').removeAttr('hidden'); }
  if (qrErr) d.find('.ph-qrbox').empty().append($('<div class="ph-expired"></div>').text(qrErr + ' Use the file or the link instead.'));
  else d.find('.ph-qr').html(qrSVG(url));
  d.find('.ph-show').click(function(){ d.find('.ph-qr').removeClass('blurred'); $(this).remove(); d.find('.ph-dl').focus(); });
  d.find('.ph-dl').click(function(){ if (PHONE) download(j.network + '-' + slug(j.device_name) + '.nbjoin', PHONE.url + '\n', 'application/octet-stream'); });
  d.find('.ph-copy').click(function(){ if (PHONE) copyText(PHONE.url, $(this)); });
  d.find('.ph-yaml').click(function(){ if (PHONE) download(j.network + '-' + slug(j.device_name) + '.yml', mobileNebulaYAML(PHONE.join), 'application/x-yaml'); });
  d.find('.ph-done').click(closeModal);
  $(body).append(d);
  d.find('.ph-show').focus();
  function tick(){
    if (!PHONE) return;
    var left = Math.max(0, Math.round((PHONE.deadline - Date.now()) / 1000));
    d.find('.ph-left').text(Math.floor(left / 60) + ':' + ('0' + (left % 60)).slice(-2));
    if (left > 0) return;
    // expired: drop the key and everything that encodes it
    clearInterval(PHONE.timer); PHONE.timer = null;
    if (PHONE.join) PHONE.join.key = null;
    PHONE.join = null; PHONE.url = null;
    d.find('.ph-qrbox, .ph-actions, .ph-long, .ph-scanhint').remove();
    d.find('.ph-when').text('code expired');
    d.find('.ph-meta').after($('<div class="ph-expired"></div>').text('This code has expired and can’t be shown again. ' +
      j.device_name + ' is listed under Members; if it didn’t join, remove it there and add the phone again.'));
  }
  PHONE.timer = setInterval(tick, 1000);
  tick();
}

// B2 result: the `cert` code (Mode A fields minus the key, plus
// pubkey_fingerprint). Also the plain PEMs, for apps that take them by hand
// (Defined Networking's Mobile Nebula: paste the certificate and the CA).
function certStep(qrErr){
  var j = PHONE.join, url = PHONE.url;
  var body = phoneDrawer('Phone key signed');
  if (!body) return;
  var d = $('<div class="phonedlg certdlg">' +
      '<p class="ph-meta"></p>' +
      '<div class="ph-qrbox"><div class="ph-qr"></div></div>' +
      '<div class="ph-actions">' +
        '<button type="button" class="nb-btn secondary ph-dl">Download .nbjoin</button>' +
        '<button type="button" class="nb-btn secondary ph-copy">Copy link</button>' +
      '</div>' +
      '<p class="neb-hint">nebula mobile: scan this or open the link on the phone that made the key. Nothing in it is secret.</p>' +
      '<div class="ph-dnn">' +
        '<h3 class="nb-mlabel">Defined Networking\u2019s Mobile Nebula, by hand</h3>' +
        '<p class="neb-hint ph-dnnhint"></p>' +
        '<div class="ph-actions"><button type="button" class="nb-btn secondary ph-copycert">Copy certificate</button><button type="button" class="nb-btn secondary ph-copyca">Copy CA</button></div>' +
      '</div>' +
      '<div class="nb-foot"><button type="button" class="nb-btn main ph-done">Done</button></div>' +
  '</div>');
  d.find('.ph-meta').append($('<b></b>').text(j.device_name), document.createTextNode(' \u00b7 ' + j.ip.split('/')[0] + ' on ' + j.network + ' \u00b7 key fingerprint ' + j.pubkey_fingerprint.slice(0, 12) + '\u2026'));
  var lh = (j.lighthouses || []).map(function(l){ return l.nebula_ip + ' \u2192 ' + l.addrs.join(', '); }).join('; ');
  d.find('.ph-dnnhint').text('Paste the certificate and the CA into the site you made the key in, and add the lighthouse ' + lh + '.');
  if (qrErr) d.find('.ph-qrbox').empty().append($('<div class="ph-expired"></div>').text(qrErr + ' Use the file or the link instead.'));
  else d.find('.ph-qr').html(qrSVG(url));
  d.find('.ph-dl').click(function(){ download(j.network + '-' + slug(j.device_name) + '.nbjoin', url + '\n', 'application/octet-stream'); });
  d.find('.ph-copy').click(function(){ copyText(url, $(this)); });
  d.find('.ph-copycert').click(function(){ copyText(j.cert, $(this)); });
  d.find('.ph-copyca').click(function(){ copyText(j.ca, $(this)); });
  d.find('.ph-done').click(closeModal);
  $(body).append(d);
}

$(ME).find('.addphonebutton').click(function(){ phoneStep1(); });

// ---- ufw on Linux (Phase 5 QA): a phone can join and still be blocked ----
function renderUfw(n){
  var el = $(ME).find('.fwhint'), c = n.config || {};
  if (!(S.info && S.info.ufw) || !c.port){ el.attr('hidden', true); return; }
  var net = n.name, port = S.info.http_port;
  el.find('.fwhint-how').text('The app can\u2019t read the rules without sudo. If a phone joins ' + net +
    ' but can\u2019t connect, or connects but can\u2019t open Newbound, these open exactly what\u2019s needed: the tunnel\u2019s UDP port, and Newbound\u2019s web port only on the ' + net + ' interface.');
  el.find('.fw-cmd1').text('sudo ufw allow ' + c.port + '/udp comment \'nebula ' + net + '\'');
  if (port && !isLoopback(S.info.http_address)){
    el.find('.fw-web').removeAttr('hidden');
    el.find('.fw-cmd2').text('sudo ufw allow in on ' + net + ' to any port ' + port + ' proto tcp comment \'newbound over ' + net + '\'');
  } else el.find('.fw-web').attr('hidden', true);
  el.removeAttr('hidden');
}
$(ME).find('.copyfw1').click(function(){ copyText($(ME).find('.fw-cmd1').text(), $(this)); });
$(ME).find('.copyfw2').click(function(){ copyText($(ME).find('.fw-cmd2').text(), $(this)); });

// ---- inbound rule of the open network (ENROLLMENT §5) ----
function renderFirewall(n){
  var c = n.config || {};
  var el = $(ME).find('.fwline');
  if (n.owner != 'local' && !c.firewall){ el.attr('hidden', true); return; }
  el.removeAttr('hidden').find('.fwmode').text(c.firewall == 'member'
    ? 'members only (certificates in group member)'
    : 'any certificate from this network\u2019s CA (made before member-only rules)');
}
