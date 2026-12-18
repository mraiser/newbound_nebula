use ndata::dataobject::DataObject;
use ndata::dataarray::DataArray;
use flowlang::datastore::DataStore;
use std::fs;

/// The keys set_firewall and update_blocklist own: the members-only inbound
/// rule and the removed members' certificates.
pub const NB_POLICY_KEYS: [&str; 2] = ["firewall", "blocklist"];

/// Which policy keys a save keeps from the stored connection.json: the ones
/// the caller left out. The page's Save configuration sends only the Service
/// and Lighthouse fields, so without this one save turned a members-only
/// network back to `host: any` and unblocked every removed member. A caller
/// that sends a key still wins (set_firewall "" and an empty blocklist clear).
pub fn nb_kept_keys(given: &[String], stored: &[String]) -> Vec<&'static str> {
  NB_POLICY_KEYS.iter().copied()
    .filter(|k| !given.iter().any(|g| g == k) && stored.iter().any(|s| s == k))
    .collect()
}

#[cfg(test)]
mod kept_keys_tests {
  use super::nb_kept_keys;
  fn v(a: &[&str]) -> Vec<String> { a.iter().map(|s| s.to_string()).collect() }
  #[test] fn page_save_keeps_firewall_and_blocklist() {
    let page = v(&["host", "subnet", "ip_address", "port", "groups", "am_lighthouse", "public_address", "lighthouses", "hosts", "use_yaml"]);
    assert_eq!(nb_kept_keys(&page, &v(&["host", "port", "firewall", "blocklist", "yaml"])), vec!["firewall", "blocklist"]);
  }
  #[test] fn caller_that_sends_them_wins() {
    assert!(nb_kept_keys(&v(&["port", "firewall", "blocklist"]), &v(&["firewall", "blocklist"])).is_empty());
    assert_eq!(nb_kept_keys(&v(&["firewall"]), &v(&["firewall", "blocklist"])), vec!["blocklist"]);
  }
  #[test] fn older_network_stays_open() {
    assert!(nb_kept_keys(&v(&["port"]), &v(&["port", "hosts"])).is_empty());
    assert!(nb_kept_keys(&v(&["port"]), &[]).is_empty());
  }
}

pub fn execute(o: DataObject) -> DataObject {
    ::flowlang::rustcmd::guard(&o, &["servicename", "config"], || {
        let arg_0: String = o.get_string("servicename");
        let arg_1: DataObject = o.get_object("config");
        save_config(arg_0, arg_1)
    })
}

pub fn save_config(servicename: String, config: DataObject) -> DataObject {
let nbdir = DataStore::new().root.parent().unwrap().to_owned();
let root = nbdir.join("runtime").join("nebula");
let home = root.join("networks").join(&servicename);
let _x = fs::create_dir_all(&home);

let mut config = config;
// Keep the stored firewall mode and blocklist when the caller leaves them out
// (see nb_kept_keys), in both modes, so they reach config.yml again when raw
// YAML is off.
if let Ok(s) = fs::read_to_string(home.join("connection.json")) {
  if let Ok(stored) = DataObject::try_from_string(&s) {
    for k in nb_kept_keys(&config.clone().keys(), &stored.clone().keys()) {
      config.set_property(k, stored.get_property(k));
    }
  }
}
let f2 = home.join("config.yml");
if config.get_boolean("use_yaml") {
  let _x = fs::write(f2, &config.get_string("yaml")).unwrap();
}
else {
  let myip = config.get_string("ip_address");
  let myip = myip.split("/").next().unwrap().to_string();

  let mut shm = "".to_string();
  let mut hosts = "".to_string();
  let lhs = config.get_object("lighthouses");
  for peer in lhs.clone().keys() {
    let lh = lhs.get_object(&peer);
    let pip = lh.get_string("private_ip");
    let pip = pip.split("/").next().unwrap();
    if pip == myip { continue; }
    shm = shm + "  \""+pip+"\": [\""+(&lh.get_string("public_ip"))+":"+(&lh.get_string("port"))+"\"]\n";
    hosts = hosts + "    - \""+pip+"\"\n";
  }

  // The peer-fed mesh: every member's candidate endpoints, learned over the
  // Newbound peer network (see endpoints/update_hosts). With punchy on both
  // sides, members hole-punch each other directly - no public lighthouse
  // needed. A host never lists itself, and lighthouse entries win.
  if config.has("hosts") {
    let hm = config.get_object("hosts");
    for ip in hm.clone().keys() {
      let plain = ip.split("/").next().unwrap().to_string();
      if plain == myip || lhs.has(&ip) { continue; }
      let mut eps: Vec<String> = Vec::new();
      for e in hm.get_array(&ip).objects() {
        let e = e.string();
        if e != "" { eps.push(format!("\"{}\"", e)); }
      }
      if eps.len() == 0 { continue; }
      shm = shm + "  \""+(&plain)+"\": ["+(&eps.join(", "))+"]\n";
    }
  }

  // The one home of the config.yml template - build_config renders through here.
  let path = &home.canonicalize().unwrap().into_os_string().into_string().unwrap();

  // Removed members (ENROLLMENT §4): their cert fingerprints, refused by
  // every host that has this config. Keys of the blocklist object.
  let mut blocklist = "".to_string();
  if config.has("blocklist") {
    for fp in config.get_object("blocklist").keys() {
      if fp.chars().all(|c| c.is_ascii_hexdigit()) && fp.len() >= 32 { blocklist = blocklist + "    - \"" + &fp + "\"\n"; }
    }
  }
  if blocklist != "" { blocklist = "  blocklist:\n".to_string() + &blocklist; }

  // Inbound rules (ENROLLMENT §5): networks created since Phase 3 accept
  // only certs in group `member`; older networks keep `host: any`.
  let who = if config.has("firewall") && config.get_string("firewall") == "member" { "groups: [member]" } else { "host: any" };
  let s = "pki:\n  ca: ".to_string()+path+"/ca.crt\n  cert: "+path+"/host.crt\n  key: "+path+"/host.key\n"+(&blocklist)+"static_host_map:\n"+(&shm)+"lighthouse:\n  am_lighthouse: "+(&config.get_boolean("am_lighthouse").to_string())+"\n  interval: 60\n  hosts:\n"+(&hosts)+"listen:\n  host: "+(&config.get_string("host"))+"\n  port: "+(&config.get_string("port"))+"\npunchy:\n  punch: true\n  respond: true\ntun:\n  dev: "+(&servicename)+"\n  drop_local_broadcast: false\n  drop_multicast: false\n  tx_queue: 500\n  mtu: 1300\n  routes:\n  unsafe_routes:\nlogging:\n  level: info\n  format: text\nfirewall:\n  conntrack:\n    tcp_timeout: 120h\n    udp_timeout: 3m\n    default_timeout: 10m\n    max_connections: 100000\n  outbound:\n    - port: any\n      proto: any\n      host: any\n  inbound:\n    - port: any\n      proto: icmp\n      "+who+"\n    - port: any\n      proto: tcp\n      "+who+"\n";
  let _x = fs::write(&f2, &s).unwrap();
  config.put_string("yaml", &s);
}

// Both modes keep connection.json. With use_yaml on it holds the flag and
// the raw YAML, so a reload shows the switch on and later renders
// (update_hosts, update_blocklist, set_firewall, build_config) keep the YAML.
let f2 = home.join("connection.json");
let _x = fs::write(f2, &config.to_string()).unwrap();

config
}
