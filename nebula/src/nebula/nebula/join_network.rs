use ndata::dataobject::DataObject;
use flowlang::datastore::DataStore;
use crate::nebula::nebula::save_config::save_config;

/// Why joining a network called `name` here would destroy another network's
/// certificates, or None when it is safe. Every device proposes "nebula1", so
/// names clash: refuse when this device owns a network of that name (it holds
/// ca.key) or is in a different one (its ca.crt is another CA). Joining the
/// same network again (the same ca.crt) is fine. Returns (reason, message).
pub fn nb_join_conflict(name: &str, has_ca_key: bool, old_ca: Option<&str>, new_ca: &str) -> Option<(&'static str, String)> {
  let norm = |s: &str| s.replace("\r\n", "\n").trim().to_string();
  let tail = "Joining another network with the same name would overwrite its certificates, so nothing was changed. Create the network under a different name, then add this device again.";
  if has_ca_key {
    return Some(("name_taken_own", format!("This device already has its own network called {}. {}", name, tail)));
  }
  match old_ca {
    Some(old) if !old.trim().is_empty() && norm(old) != norm(new_ca) =>
      Some(("name_taken", format!("This device is already in a different network called {}. {}", name, tail))),
    _ => None,
  }
}

#[cfg(test)]
mod join_conflict_tests {
  use super::nb_join_conflict;
  const CA1: &str = "-----BEGIN NEBULA CERTIFICATE-----\nAAAA\n-----END NEBULA CERTIFICATE-----\n";
  const CA2: &str = "-----BEGIN NEBULA CERTIFICATE-----\nBBBB\n-----END NEBULA CERTIFICATE-----\n";
  #[test] fn new_name_is_fine() { assert!(nb_join_conflict("nebula1", false, None, CA1).is_none()); }
  #[test] fn same_network_again_is_fine() { assert!(nb_join_conflict("nebula1", false, Some(CA1), CA1).is_none()); }
  #[test] fn same_ca_with_crlf_is_fine() { assert!(nb_join_conflict("nebula1", false, Some(&CA1.replace('\n', "\r\n")), CA1).is_none()); }
  #[test] fn own_network_is_refused() { assert_eq!(nb_join_conflict("nebula1", true, Some(CA1), CA1).unwrap().0, "name_taken_own"); }
  #[test] fn other_network_is_refused() { assert_eq!(nb_join_conflict("nebula1", false, Some(CA2), CA1).unwrap().0, "name_taken"); }
  #[test] fn message_names_the_network() { assert!(nb_join_conflict("home", false, Some(CA2), CA1).unwrap().1.contains("called home.")); }
}

pub fn execute(o: DataObject) -> DataObject {
    ::flowlang::rustcmd::guard(&o, &["servicename", "subnet", "ipaddress", "port", "owner", "ca_crt", "host_crt", "host_key", "lighthouses", "groups"], || {
        let arg_0: String = o.get_string("servicename");
        let arg_1: String = o.get_string("subnet");
        let arg_2: String = o.get_string("ipaddress");
        let arg_3: String = o.get_string("port");
        let arg_4: String = o.get_string("owner");
        let arg_5: String = o.get_string("ca_crt");
        let arg_6: String = o.get_string("host_crt");
        let arg_7: String = o.get_string("host_key");
        let arg_8: DataObject = o.get_object("lighthouses");
        let arg_9: String = o.get_string("groups");
        join_network(arg_0, arg_1, arg_2, arg_3, arg_4, arg_5, arg_6, arg_7, arg_8, arg_9)
    })
}

pub fn join_network(servicename: String, subnet: String, ipaddress: String, port: String, owner: String, ca_crt: String, host_crt: String, host_key: String, lighthouses: DataObject, groups: String) -> DataObject {
let nbdir = DataStore::new().root.parent().unwrap().to_owned();
let root = nbdir.join("runtime").join("nebula");
let home = root.join("networks").join(&servicename);

// Never overwrite another network's certificates: see nb_join_conflict.
let old_ca = std::fs::read_to_string(home.join("ca.crt")).ok();
if let Some((reason, msg)) = nb_join_conflict(&servicename, home.join("ca.key").exists(), old_ca.as_deref(), &ca_crt) {
  let mut o = DataObject::new();
  o.put_string("status", "err");
  o.put_string("reason", reason);
  o.put_string("msg", &msg);
  return o;
}
let _x = std::fs::create_dir_all(&home);

let _x = std::fs::write(&home.join("ca.crt"), &ca_crt).unwrap();
let _x = std::fs::write(&home.join("host.crt"), &host_crt).unwrap();
let _x = std::fs::write(&home.join("host.key"), &host_key).unwrap();
let _x = std::fs::write(&home.join("owner.txt"), &owner).unwrap();

let mut jo = DataObject::new();
jo.put_string("port", &port);
jo.put_string("subnet", &subnet);
jo.put_string("ip_address", &ipaddress);
jo.put_string("host", "0.0.0.0");
jo.put_boolean("am_lighthouse", false);
jo.put_object("lighthouses", lighthouses);
jo.put_boolean("use_yaml", false);
jo.put_string("groups", &groups);

save_config(servicename, jo)
}
