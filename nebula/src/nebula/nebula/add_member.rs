use ndata::dataobject::DataObject;
use flowlang::datastore::DataStore;
use std::fs;
use ndata::dataarray::DataArray;
use flowlang::flowlang::system::system_call::system_call;

pub fn execute(o: DataObject) -> DataObject {
    ::flowlang::rustcmd::guard(&o, &["servicename", "peer", "ipaddress", "groups"], || {
        let arg_0: String = o.get_string("servicename");
        let arg_1: String = o.get_string("peer");
        let arg_2: String = o.get_string("ipaddress");
        let arg_3: String = o.get_string("groups");
        add_member(arg_0, arg_1, arg_2, arg_3)
    })
}

pub fn add_member(servicename: String, peer: String, ipaddress: String, groups: String) -> DataObject {
let nbdir = DataStore::new().root.parent().unwrap().to_owned();
let root = nbdir.join("runtime").join("nebula");
let home = root.join("networks").join(&servicename);
let homestr = home.canonicalize().unwrap().into_os_string().into_string().unwrap();
let bin = root.join("bin");

// Networks with the member firewall (ENROLLMENT §5) only accept group
// `member` inbound, so every Newbound member gets it.
let mut groups = groups;
if let Ok(s) = fs::read_to_string(home.join("connection.json")) {
  let conn = DataObject::from_string(&s);
  if conn.has("firewall") && conn.get_string("firewall") == "member"
     && !groups.split(',').any(|g| g.trim() == "member") {
    groups = if groups.trim().is_empty() { "member".to_string() } else { format!("member,{}", groups.trim()) };
  }
}

let memberhome = home.join("members").join(&peer);
let _x = fs::create_dir_all(&memberhome);
let memberstr = memberhome.canonicalize().unwrap().into_os_string().into_string().unwrap();

let mut da = DataArray::new();
da.push_string(&crate::nebula::nebula::info::nb_engine_file(&bin, "nebula-cert").into_os_string().into_string().unwrap());
da.push_string("sign");
da.push_string("-ca-crt");
da.push_string(&(homestr.to_owned()+"/ca.crt"));
da.push_string("-ca-key");
da.push_string(&(homestr.to_owned()+"/ca.key"));
da.push_string("-name");
da.push_string(&peer);
da.push_string("-ip");
da.push_string(&ipaddress);
da.push_string("-out-crt");
da.push_string(&(memberstr.to_owned()+"/host.crt"));
da.push_string("-out-key");
da.push_string(&(memberstr.to_owned()+"/host.key"));
if groups != "".to_string() {
  da.push_string("-groups");
  da.push_string(&groups);
}
let res = system_call(da);
let s = res.get_string("out") + &res.get_string("err");
if s != "".to_string() {
  // don't leave an empty member folder behind on a failed signing
  let _x = fs::remove_dir_all(&memberhome);
  let mut o = DataObject::new();
  o.put_string("status", "err");
  o.put_string("msg", &s);
  return o;
}

let mut jo = DataObject::new();
jo.put_string("ip_address", &ipaddress);
jo.put_string("groups", &groups);
let _x = fs::write(&memberhome.join("info.json"), &jo.to_string()).unwrap();

jo.put_string("ca_crt", &fs::read_to_string(home.join("ca.crt")).unwrap());
jo.put_string("host_crt", &fs::read_to_string(memberhome.join("host.crt")).unwrap());
jo.put_string("host_key", &fs::read_to_string(memberhome.join("host.key")).unwrap());

jo

}
