use ndata::dataobject::DataObject;
use flowlang::datastore::DataStore;
use std::process::{Command, Stdio, Child};
use std::thread;
use std::io::Read;
use std::time::Duration;
use std::sync::{LazyLock, Mutex};
use std::collections::HashMap;

// The supervised tunnel processes, keyed by network name. Shared with stop
// (crate::nebula::nebula::start::NEBULA_CHILDREN).
pub static NEBULA_CHILDREN: LazyLock<Mutex<HashMap<String, Child>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn execute(o: DataObject) -> DataObject {
    ::flowlang::rustcmd::guard(&o, &["servicename"], || {
        let arg_0: String = o.get_string("servicename");
        start(arg_0)
    })
}

pub fn start(servicename: String) -> DataObject {
let store = DataStore::new().root;
let nbdir = store.parent().unwrap().to_owned();
let root = nbdir.join("runtime").join("nebula");
let bin = crate::nebula::nebula::info::nb_engine_file(&root.join("bin"), "nebula");
let confpath = root.join("networks").join(&servicename).join("config.yml");

let mut o = DataObject::new();

if !bin.exists() {
  o.put_string("status", "err");
  o.put_string("msg", "The nebula engine is not installed on this instance - install a release first.");
  return o;
}
if !confpath.exists() {
  o.put_string("status", "err");
  o.put_string("msg", &format!("No configuration for network {} - save its configuration first.", servicename));
  return o;
}

let mut g = DataStore::globals();
if !g.has("nebulaservices") { g.put_object("nebulaservices", DataObject::new()); }
let mut g = g.get_object("nebulaservices");
if !g.has(&servicename) {
  let mut s = DataObject::new();
  s.put_boolean("running", false);
  g.put_object(&servicename, s);
}
let mut g = g.get_object(&servicename);

// Reap a finished child so a stale entry can't block a restart.
{
  let mut kids = NEBULA_CHILDREN.lock().unwrap();
  if let Some(child) = kids.get_mut(&servicename) {
    if let Ok(Some(_)) = child.try_wait() {
      kids.remove(&servicename);
      g.put_boolean("running", false);
    }
  }
}

if g.get_boolean("running") {
  o.put_string("status", "ok");
  o.put_boolean("already", true);
  o.put_string("msg", &format!("{} is already running", servicename));
  return o;
}

// A tunnel started outside Newbound (macOS: sudo nebula in Terminal) already
// holds the interface and the port, so a second copy could only fail.
if let Some(pid) = crate::nebula::nebula::info::nb_outside_pid(&root.join("networks").join(&servicename)) {
  o.put_string("status", "ok");
  o.put_boolean("already", true);
  o.put_boolean("outside", true);
  o.put_string("msg", &format!("{} is already running. It was started outside Newbound (process {}).", servicename, pid));
  return o;
}

let config = confpath.canonicalize().unwrap().display().to_string();
let cmd = Command::new(&bin.canonicalize().unwrap().display().to_string())
  .args(["-config", &config])
  .stderr(Stdio::piped())
  .stdout(Stdio::piped())
  .spawn();
if cmd.is_err() {
  o.put_string("status", "err");
  o.put_string("msg", &format!("Could not launch the nebula binary: {}", cmd.err().unwrap()));
  return o;
}
let mut cmd = cmd.unwrap();
let id = cmd.id();
println!("STARTING {} as process #{}", &servicename, id);
g.put_boolean("running", true);
g.put_int("pid", id as i64);
g.put_string("log", "");

// Both output streams echo to the Newbound log AND keep a bounded tail in
// the globals, so failures have something honest to show.
fn tail_reader(mut stream: impl Read, mut g: DataObject, servicename: String, last: bool, pid: u32, began: std::time::Instant) {
  let mut buf: [u8; 1024] = [0; 1024];
  loop {
    let n = match stream.read(&mut buf) { Ok(n) => n, Err(_) => 0 };
    if n == 0 { break; }
    let s = String::from_utf8_lossy(&buf[0..n]).to_string();
    print!("{}", s);
    let mut cur = g.get_string("log");
    cur.push_str(&s);
    if cur.len() > 4000 {
      let mut cut = cur.len() - 4000;
      while !cur.is_char_boundary(cut) { cut += 1; }
      cur = cur[cut..].to_string();
    }
    g.put_string("log", &cur);
  }
  if last {
    println!("nebula network {} exited", &servicename);
    g.put_boolean("running", false);
    // Newbound's Alerts ("nebula.stopped", off until switched on in
    // Settings -> Alerts). Not when Stop ended it (stop takes it out of the
    // table first), not for a restart's old process (another pid), and not
    // when it died while starting (start reports that itself). An older
    // Newbound has no NOTIFY handler, and the event goes nowhere.
    let ours = NEBULA_CHILDREN.lock().map(|k| k.get(&servicename).map(|c| c.id() == pid).unwrap_or(false)).unwrap_or(false);
    if ours && began.elapsed() >= Duration::from_secs(5) {
      let mut a = DataObject::new();
      a.put_string("kind", "nebula.stopped");
      a.put_string("title", &format!("{} stopped", servicename));
      a.put_string("body", "Its nebula engine exited on its own, so this computer is off that network. Open Nebula to start it again.");
      a.put_string("url", "../nebula/index.html");
      a.put_string("tag", &format!("nebula-stopped-{}", servicename));
      a.put_string("level", "error");
      let mut d = DataObject::new();
      d.put_object("alert", a);
      flowlang::appserver::fire_event("app", "NOTIFY", d);
    }
  }
}
{
  let g = g.clone();
  let stdout = cmd.stdout.take().unwrap();
  let sn = servicename.clone();
  let began = std::time::Instant::now();
  thread::spawn(move || { tail_reader(stdout, g, sn, true, id, began); });
}
{
  let g = g.clone();
  let stderr = cmd.stderr.take().unwrap();
  let sn = servicename.clone();
  thread::spawn(move || { tail_reader(stderr, g, sn, false, id, std::time::Instant::now()); });
}

NEBULA_CHILDREN.lock().unwrap().insert(servicename.to_owned(), cmd);

// Grace check: nebula dies within milliseconds on a bad config or a missing
// tun device - catch that and report it instead of claiming success.
thread::sleep(Duration::from_millis(700));
let mut died = false;
{
  let mut kids = NEBULA_CHILDREN.lock().unwrap();
  if let Some(child) = kids.get_mut(&servicename) {
    if let Ok(Some(_)) = child.try_wait() {
      died = true;
      kids.remove(&servicename);
    }
  }
}
if died {
  g.put_boolean("running", false);
  let log = g.get_string("log");
  o.put_string("status", "err");
  // The raw log is for "Details" only; the message is one plain sentence (#2).
  o.put_string("details", log.trim());
  let l = log.to_lowercase();
  let tun_denied = (l.contains("tun") || l.contains("utun") || l.contains("wintun") || l.contains("adapter"))
    && (l.contains("operation not permitted") || l.contains("permission denied")
        || l.contains("access is denied") || l.contains("not permitted"));
  if tun_denied {
    let t = crate::nebula::nebula::info::nb_tun_access(&bin, &config);
    o.put_string("reason", "tun_permission");
    o.put_string("msg", &format!("{} didn't start: this computer didn't let the nebula engine create its network interface.", servicename));
    o.put_object("tun", t);
  } else if l.contains("address already in use") || l.contains("only one usage of each socket address") {
    o.put_string("reason", "port_in_use");
    o.put_string("msg", &format!("{} didn't start: its UDP port is already in use on this computer. Pick another port in the Service tab and save.", servicename));
  } else {
    o.put_string("reason", "exited");
    o.put_string("msg", &format!("{} stopped right after starting. Its own output is under Details.", servicename));
  }
  return o;
}

o.put_string("status", "ok");
o.put_boolean("already", false);
o.put_string("msg", &format!("{} is running (pid {})", servicename, id));
o
}
