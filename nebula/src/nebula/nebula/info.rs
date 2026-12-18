use ndata::dataobject::DataObject;
use flowlang::datastore::DataStore;
use flowlang::flowlang::file::read_properties::read_properties;
use std::fs;
use ndata::dataarray::DataArray;
use std::path::Path;
use flowlang::flowlang::system::system_call::system_call;

// ---- shared helpers (also used by start; the UI re-checks via info after an engine install) ----

/// Quote a path for a copy-paste shell command when it needs it.
pub fn nb_shell_quote(s: &str) -> String {
  if s.chars().all(|c| c.is_ascii_alphanumeric() || "/._-+:=@".contains(c)) { s.to_string() }
  else if cfg!(windows) { format!("\"{}\"", s) }
  else { format!("'{}'", s.replace('\'', "'\\''")) }
}

/// An engine file in runtime/nebula/bin: `nebula` or `nebula-cert`, with
/// `.exe` on Windows (its release zip holds nebula.exe and nebula-cert.exe).
/// Every exists() check and every launch goes through here.
pub fn nb_engine_file(bin: &Path, name: &str) -> std::path::PathBuf {
  bin.join(format!("{}{}", name, std::env::consts::EXE_SUFFIX))
}

/// This instance's nebula release platform, as in the release asset names
/// (nebula-<platform>.tar.gz or .zip): linux-amd64, linux-arm64, linux-arm-7,
/// darwin, windows-amd64, ... From the build target, which is the userland
/// Newbound runs in: Raspberry Pi OS 32-bit on a 64-bit Pi gets an arm-*
/// build, not arm64. 32-bit ARM also asks `uname -m` which ARM it is.
pub fn nb_release_platform() -> String {
  let arm = if std::env::consts::ARCH == "arm" {
    let m = std::process::Command::new("uname").arg("-m").output()
      .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    nb_arm_level(&m)
  } else { "" };
  nb_platform_for(std::env::consts::OS, std::env::consts::ARCH, cfg!(target_endian = "little"), arm)
}

/// The release's arm-N for a 32-bit ARM machine (`uname -m`): armv5* and
/// armv6* (Pi Zero, Pi 1) get their own builds; armv7l, armv8l and an
/// aarch64 kernel under a 32-bit OS run arm-7.
pub fn nb_arm_level(machine: &str) -> &'static str {
  let m = machine.to_lowercase();
  if m.starts_with("armv5") { "arm-5" } else if m.starts_with("armv6") { "arm-6" } else { "arm-7" }
}

/// The platform name for an OS/arch (std::env::consts names).
pub fn nb_platform_for(os: &str, arch: &str, little_endian: bool, arm: &str) -> String {
  if os == "macos" { return "darwin".to_string(); }
  let a = match arch {
    "x86_64" => "amd64".to_string(),
    "aarch64" => "arm64".to_string(),
    "x86" => "386".to_string(),
    "arm" => if arm.is_empty() { "arm-7".to_string() } else { arm.to_string() },
    "mips" | "mips64" => if little_endian { format!("{}le", arch) } else { arch.to_string() },
    "powerpc64" => if little_endian { "ppc64le".to_string() } else { "ppc64".to_string() },
    "loongarch64" => "loong64".to_string(),
    other => other.to_string(),
  };
  format!("{}-{}", os, a)
}

#[cfg(test)]
mod platform_tests {
  use super::{nb_platform_for, nb_arm_level};
  #[test] fn desktops() {
    assert_eq!(nb_platform_for("linux", "x86_64", true, ""), "linux-amd64");
    assert_eq!(nb_platform_for("windows", "x86_64", true, ""), "windows-amd64");
    assert_eq!(nb_platform_for("windows", "aarch64", true, ""), "windows-arm64");
    assert_eq!(nb_platform_for("macos", "aarch64", true, ""), "darwin");
    assert_eq!(nb_platform_for("freebsd", "x86_64", true, ""), "freebsd-amd64");
  }
  #[test] fn raspberry_pi() {
    // 64-bit Raspberry Pi OS
    assert_eq!(nb_platform_for("linux", "aarch64", true, ""), "linux-arm64");
    // 32-bit Raspberry Pi OS: on a Pi 2/3/4/5 (also with a 64-bit kernel), and on a Pi Zero/1
    assert_eq!(nb_platform_for("linux", "arm", true, nb_arm_level("armv7l")), "linux-arm-7");
    assert_eq!(nb_platform_for("linux", "arm", true, nb_arm_level("aarch64")), "linux-arm-7");
    assert_eq!(nb_platform_for("linux", "arm", true, nb_arm_level("armv8l")), "linux-arm-7");
    assert_eq!(nb_platform_for("linux", "arm", true, nb_arm_level("armv6l")), "linux-arm-6");
    assert_eq!(nb_platform_for("linux", "arm", true, nb_arm_level("armv5tel")), "linux-arm-5");
    assert_eq!(nb_platform_for("linux", "arm", true, nb_arm_level("")), "linux-arm-7");
  }
  #[test] fn others() {
    assert_eq!(nb_platform_for("linux", "x86", true, ""), "linux-386");
    assert_eq!(nb_platform_for("linux", "mips", false, ""), "linux-mips");
    assert_eq!(nb_platform_for("linux", "mips", true, ""), "linux-mipsle");
    assert_eq!(nb_platform_for("linux", "mips64", true, ""), "linux-mips64le");
    assert_eq!(nb_platform_for("linux", "powerpc64", true, ""), "linux-ppc64le");
    assert_eq!(nb_platform_for("linux", "riscv64", true, ""), "linux-riscv64");
    assert_eq!(nb_platform_for("linux", "loongarch64", true, ""), "linux-loong64");
  }
}

#[cfg(test)]
mod engine_file_tests {
  use super::nb_engine_file;
  use std::path::Path;
  #[test] fn engine_file_names() {
    let exe = if cfg!(windows) { ".exe" } else { "" };
    assert_eq!(nb_engine_file(Path::new("bin"), "nebula"), Path::new("bin").join(format!("nebula{}", exe)));
    assert_eq!(nb_engine_file(Path::new("bin"), "nebula-cert"), Path::new("bin").join(format!("nebula-cert{}", exe)));
  }
}

/// A network folder's owner ("local" when it holds the CA key, else the
/// peer named in owner.txt) and its stored connection config. Err says, in
/// plain words, what is missing or broken, so `info` can list the folder as
/// incomplete instead of failing the whole page over one odd folder.
pub fn nb_network_parts(dir: &Path) -> Result<(String, DataObject), String> {
  let owner = if dir.join("ca.key").exists() { "local".to_string() }
    else {
      match fs::read_to_string(dir.join("owner.txt")) {
        Ok(s) => s.trim().to_string(),
        Err(_) => return Err("owner.txt and ca.key are both missing".to_string()),
      }
    };
  let cj = fs::read_to_string(dir.join("connection.json"))
    .map_err(|_| "connection.json is missing".to_string())?;
  if !cj.trim_start().starts_with('{') { return Err("connection.json isn't valid".to_string()); }
  let config = DataObject::try_from_string(&cj).map_err(|_| "connection.json isn't valid".to_string())?;
  Ok((owner, config))
}

#[cfg(test)]
mod network_parts_tests {
  use super::nb_network_parts;
  use std::fs;
  fn heap() {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| { ndata::init(); });
  }
  fn folder(tag: &str, files: &[(&str, &str)]) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("nb-parts-{}-{}", tag, std::process::id()));
    let _ = fs::remove_dir_all(&d);
    fs::create_dir_all(&d).unwrap();
    for (name, body) in files { fs::write(d.join(name), body).unwrap(); }
    d
  }
  #[test] fn folder_missing_owner_and_key_is_incomplete() {
    heap();
    let d = folder("nokey", &[("ca.crt", "x"), ("connection.json", "{}")]);
    assert_eq!(nb_network_parts(&d).err().unwrap(), "owner.txt and ca.key are both missing");
    let _ = fs::remove_dir_all(&d);
  }
  #[test] fn folder_missing_or_bad_connection_is_incomplete() {
    heap();
    let d = folder("noconn", &[("ca.crt", "x"), ("ca.key", "x")]);
    assert_eq!(nb_network_parts(&d).err().unwrap(), "connection.json is missing");
    fs::write(d.join("connection.json"), "{not json").unwrap();
    assert_eq!(nb_network_parts(&d).err().unwrap(), "connection.json isn't valid");
    fs::write(d.join("connection.json"), "[1,2]").unwrap();
    assert_eq!(nb_network_parts(&d).err().unwrap(), "connection.json isn't valid");
    let _ = fs::remove_dir_all(&d);
  }
  #[test] fn complete_folders_read_owner_and_config() {
    heap();
    let d = folder("local", &[("ca.crt", "x"), ("ca.key", "x"), ("connection.json", "{\"port\":4242}")]);
    let (owner, config) = nb_network_parts(&d).unwrap();
    assert_eq!(owner, "local");
    assert_eq!(config.get_int("port"), 4242);
    fs::remove_file(d.join("ca.key")).unwrap();
    fs::write(d.join("owner.txt"), " some-peer-uuid\n").unwrap();
    assert_eq!(nb_network_parts(&d).unwrap().0, "some-peer-uuid");
    let _ = fs::remove_dir_all(&d);
  }
}

/// Is this process root (Unix) / elevated (Windows)? None when it can't tell.
pub fn nb_is_root() -> Option<bool> {
  if cfg!(windows) {
    // `net session` only succeeds in an elevated process
    return std::process::Command::new("net").arg("session")
      .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null())
      .status().ok().map(|s| s.success());
  }
  let out = std::process::Command::new("id").arg("-u").output().ok()?;
  Some(String::from_utf8_lossy(&out.stdout).trim() == "0")
}

/// Linux: does the engine binary carry cap_net_admin? None when getcap is missing.
pub fn nb_has_cap_net_admin(bin: &str) -> Option<bool> {
  for g in ["getcap", "/usr/sbin/getcap", "/sbin/getcap"] {
    if let Ok(out) = std::process::Command::new(g).arg(bin).output() {
      return Some(String::from_utf8_lossy(&out.stdout).contains("cap_net_admin"));
    }
  }
  None
}

/// What this OS needs before nebula can create its tunnel device, as plain
/// words plus (where one exists) the exact command that grants it.
/// {os, arch, ready (absent = can't tell), how, fix?, note?}
pub fn nb_tun_access(bin: &Path, config: &str) -> DataObject {
  let mut t = DataObject::new();
  let os = std::env::consts::OS;
  t.put_string("os", os);
  t.put_string("arch", std::env::consts::ARCH);
  let binstr = bin.canonicalize().map(|p| p.display().to_string()).unwrap_or(bin.display().to_string());
  let cfg = if config.is_empty() { "<network folder>/config.yml".to_string() } else { nb_shell_quote(config) };
  let root = nb_is_root();
  let ready: Option<bool>;
  match os {
    "linux" => {
      let cap = if bin.exists() { nb_has_cap_net_admin(&binstr) } else { None };
      ready = if root == Some(true) || cap == Some(true) { Some(true) } else { cap };
      t.put_string("how", "Linux lets a program create a network interface only when it has the cap_net_admin permission. Give it to the nebula engine once (it asks for your password), then press Run now again.");
      t.put_string("fix", &format!("sudo setcap cap_net_admin=+ep {}", nb_shell_quote(&binstr)));
      t.put_string("note", "Installing a new engine replaces this file, so run it again after every engine update. No setcap command? It comes with libcap: sudo apt install libcap2-bin (Debian, Ubuntu, Raspberry Pi OS); on NixOS add libcap to your packages.");
    }
    "macos" => {
      ready = root;
      t.put_string("how", "macOS lets only root create the tunnel's utun interface, and Newbound isn't running as root. Start the tunnel yourself in Terminal instead (it asks for your password; keep the window open):");
      t.put_string("fix", &format!("sudo {} -config {}", nb_shell_quote(&binstr), cfg));
      t.put_string("note", "Newbound can't install a launchd service for this yet, so the tunnel stops when you close Terminal or restart the Mac.");
    }
    "windows" => {
      ready = root;
      t.put_string("how", "Windows lets only an administrator create the tunnel's network adapter. Quit Newbound and start it again with \"Run as administrator\", then press Run now.");
      t.put_string("note", "nebula also needs the Wintun driver: keep wintun.dll from the Windows release next to nebula.exe.");
    }
    _ => {
      ready = root;
      t.put_string("how", "This system lets only root create the tunnel's network interface. Run Newbound as root, or start the tunnel yourself:");
      t.put_string("fix", &format!("sudo {} -config {}", nb_shell_quote(&binstr), cfg));
    }
  }
  if let Some(r) = ready { t.put_boolean("ready", r); }
  t
}

/// A network's tunnel started outside Newbound - typically the `sudo nebula
/// -config …` the macOS hint above tells people to run in Terminal. Returns the
/// pid of a running nebula process whose command line names this network's
/// config.yml (as given, or with symlinks resolved). Newbound can see such a
/// tunnel but not stop it (it may run as root). None when there is none, or
/// where `ps` can't tell (Windows). A relative -config path isn't recognised.
pub fn nb_outside_pid(netdir: &Path) -> Option<u32> {
  if cfg!(windows) { return None; }
  let conf = netdir.join("config.yml");
  let mut forms: Vec<String> = vec![conf.display().to_string()];
  if let Ok(c) = conf.canonicalize() {
    let c = c.display().to_string();
    if !forms.contains(&c) { forms.push(c); }
  }
  // -A (every process) and -ww (no width cut) mean the same on macOS and Linux
  let out = std::process::Command::new("ps").args(["-A", "-ww", "-o", "pid=,ucomm=,command="]).output().ok()?;
  for line in String::from_utf8_lossy(&out.stdout).lines() {
    let Some((pid, rest)) = line.trim_start().split_once(char::is_whitespace) else { continue };
    let Some((ucomm, cmdline)) = rest.trim_start().split_once(char::is_whitespace) else { continue };
    // the engine itself, not the `sudo` that launched it
    if ucomm != "nebula" { continue; }
    let named = forms.iter().any(|f| {
      cmdline.match_indices(f.as_str()).any(|(i, _)| {
        cmdline[i + f.len()..].chars().next().map_or(true, |c| c.is_whitespace())
      })
    });
    if named { if let Ok(p) = pid.parse::<u32>() { return Some(p); } }
  }
  None
}

/// A certificate's notAfter (RFC 3339) via `nebula-cert print -json`; "" if unknown.
pub fn nb_cert_not_after(certbin: &Path, crt: &Path) -> String {
  let out = std::process::Command::new(certbin).args(["print", "-json", "-path", &crt.display().to_string()]).output();
  if let Ok(o) = out {
    let s = String::from_utf8_lossy(&o.stdout).to_string();
    if let Some(i) = s.find("\"notAfter\":\"") {
      let rest = &s[i + 12..];
      if let Some(j) = rest.find('"') { return rest[..j].to_string(); }
    }
  }
  String::new()
}

pub fn execute(o: DataObject) -> DataObject {
    ::flowlang::rustcmd::guard(&o, &[], || {
        info()
    })
}

pub fn info() -> DataObject {
let mut jo = DataObject::new();

let nbdir = DataStore::new().root.parent().unwrap().to_owned();
let root = nbdir.join("runtime").join("nebula");
let build = root.join("bin");
let f = build.join("version.txt");

// systemd is optional: containers, macOS and plain-process installs run
// tunnels supervised instead. Report which world this host is in so the
// UI can hide the systemd controls where they can only fail.
let has_systemd = Path::new("/run/systemd/system").exists();
jo.put_boolean("systemd", has_systemd);

// What Run now needs on this OS (#2), and whether this host already has it.
jo.put_object("tun", nb_tun_access(&nb_engine_file(&build, "nebula"), ""));
// This instance's release platform, for the page's platform pick.
jo.put_string("platform", &nb_release_platform());

// Where Newbound's own web UI listens (#9): a loopback address means phones
// and other members can't open it over the overlay. Read-only - no config writes.
let g0 = DataStore::globals();
let mut http_address = String::new();
if g0.has("system") {
  let system = g0.get_object("system");
  if system.has("config") {
    http_address = system.get_object("config").try_get_string("http_address").unwrap_or_default();
  }
}
if http_address.is_empty() {
  // not booted through the app server (e.g. `newbound exec`): read the file,
  // and fall back to flowlang's own default when the key is absent
  let cp = nbdir.join("config.properties");
  if cp.exists() {
    let p = read_properties(cp.display().to_string());
    if p.has("http_address") { http_address = p.get_string("http_address"); }
  }
  if http_address.is_empty() { http_address = "0.0.0.0".to_string(); }
}
jo.put_string("http_address", &http_address);

// Newbound's own port, for the firewall hint below and for phones
let mut http_port = String::new();
if g0.has("system") {
  let system = g0.get_object("system");
  if system.has("config") {
    let c = system.get_object("config");
    if c.has("http_port") { http_port = ndata::data::Data::as_string(c.get_property("http_port")); }
  }
}
if http_port.is_empty() {
  let cp = nbdir.join("config.properties");
  if cp.exists() {
    let p = read_properties(cp.display().to_string());
    if p.has("http_port") { http_port = p.get_string("http_port"); }
  }
}
jo.put_string("http_port", &http_port);

// Linux + ufw (QA, Phase 5): with ufw on (default inbound DROP), a phone can
// join the tunnel and still not reach Newbound or the lighthouse port. Rules
// can't be read without root, so the page only says ufw is on and shows the
// exact allow rules. Other OS firewalls: not detected (said in the UI).
let mut ufw = false;
if std::env::consts::OS == "linux" {
  if let Ok(s) = fs::read_to_string("/etc/ufw/ufw.conf") {
    if s.lines().any(|l| l.trim() == "ENABLED=yes") {
      let active = std::process::Command::new("systemctl").args(["is-active", "ufw"]).output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim() == "active").unwrap_or(true);
      ufw = active;
    }
  }
}
jo.put_boolean("ufw", ufw);

// networks named in the start= key of botd.properties auto-start at boot
let mut bootlist: Vec<String> = Vec::new();
let bp = root.join("botd.properties");
if bp.exists() {
  let p = read_properties(bp.into_os_string().into_string().unwrap());
  if p.has("start") {
    for s in p.get_string("start").split(",") {
      let s = s.trim();
      if s != "" { bootlist.push(s.to_string()); }
    }
  }
}

// supervised tunnel state lives in this process's globals (start/stop)
let g = DataStore::globals();
let sup = match g.has("nebulaservices") { true => Some(g.get_object("nebulaservices")), false => None };

if f.exists() {
  let p = read_properties(f.into_os_string().into_string().unwrap());
  jo.put_string("tag_name", &p.get_string("version"));
  jo.put_string("binary_name", &p.get_string("binary"));

  let home = root.join("networks");
  let _x = fs::create_dir_all(&home);
  let mut networks = DataArray::new();
  jo.put_array("networks", networks.clone());
  // Folders that look like a network but can't be read: {name, problem}.
  // One odd folder is listed here and skipped; it never fails the page.
  let mut incomplete = DataArray::new();
  jo.put_array("incomplete", incomplete.clone());
  for f2 in fs::read_dir(&home).into_iter().flatten().flatten() {
    let name = f2.file_name().to_string_lossy().into_owned();
    let f2 = f2.path();
    if f2.join("ca.crt").exists() {
      let (owner, jo3) = match nb_network_parts(&f2) {
        Ok(parts) => parts,
        Err(problem) => {
          let mut bad = DataObject::new();
          bad.put_string("name", &name);
          bad.put_string("problem", &problem);
          incomplete.push_object(bad);
          continue;
        }
      };
      let mut jo2 = DataObject::new();
      networks.push_object(jo2.clone());
      jo2.put_string("name", &name);
// certificate lifetimes (#5): the page shows them and warns 30 days ahead
let certbin = nb_engine_file(&build, "nebula-cert");
jo2.put_string("ca_not_after", &nb_cert_not_after(&certbin, &f2.join("ca.crt")));
jo2.put_string("host_not_after", &nb_cert_not_after(&certbin, &f2.join("host.crt")));

      let mut service = false;
      let mut service_running = false;
      if has_systemd {
        service = Path::new(&("/etc/systemd/system/".to_string()+&name+".service")).exists();
        if service {
          let mut da = DataArray::new();
          da.push_string("systemctl");
          da.push_string("is-active");
          da.push_string(&name);
          service_running = system_call(da).get_string("out").trim() == "active".to_string();
        }
      }
      jo2.put_boolean("service", service);
      jo2.put_boolean("service_running", service_running);

      let mut supervised = false;
      if let Some(s) = &sup {
        if s.has(&name) { supervised = s.get_object(&name).get_boolean("running"); }
      }
      jo2.put_boolean("supervised", supervised);
      // a tunnel started outside Newbound (macOS: sudo nebula in Terminal)
      // is running too, even though Newbound can't stop it
      let outside = if service_running || supervised { None } else { nb_outside_pid(&f2) };
      jo2.put_boolean("outside", outside.is_some());
      if let Some(pid) = outside { jo2.put_int("outside_pid", pid as i64); }
      jo2.put_boolean("running", service_running || supervised || outside.is_some());
      jo2.put_boolean("boot", bootlist.contains(&name));

      jo2.put_string("owner", &owner);
      jo2.put_object("config", jo3);
    }
  }
}
else {
  jo.put_string("tag_name", "Not Installed");
  jo.put_string("binary_name", "N/A");
}

jo
}
