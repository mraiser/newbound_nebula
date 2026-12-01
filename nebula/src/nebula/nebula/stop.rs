use ndata::dataobject::DataObject;
use flowlang::datastore::DataStore;
use crate::nebula::nebula::start::NEBULA_CHILDREN;

pub fn execute(o: DataObject) -> DataObject {
    ::flowlang::rustcmd::guard(&o, &["servicename"], || {
        let arg_0: String = o.get_string("servicename");
        stop(arg_0)
    })
}

pub fn stop(servicename: String) -> DataObject {
let mut o = DataObject::new();
let mut was = false;
{
  let mut kids = NEBULA_CHILDREN.lock().unwrap();
  if let Some(mut child) = kids.remove(&servicename) {
    was = match child.try_wait() { Ok(None) => true, _ => false };
    let _x = child.kill();
    let _x = child.wait();
  }
}
let mut g = DataStore::globals();
if g.has("nebulaservices") {
  let mut g = g.get_object("nebulaservices");
  if g.has(&servicename) { g.get_object(&servicename).put_boolean("running", false); }
}
o.put_string("status", "ok");
// A tunnel started outside Newbound (macOS: sudo nebula in Terminal) may run
// as root, so Newbound can't stop it - say where it can be stopped instead.
let netdir = DataStore::new().root.parent().unwrap().join("runtime").join("nebula").join("networks").join(&servicename);
let outside = if was { None } else { crate::nebula::nebula::info::nb_outside_pid(&netdir) };
if was {
  println!("STOPPED nebula network {}", &servicename);
  o.put_string("msg", &format!("{} stopped", servicename));
} else if let Some(pid) = outside {
  o.put_string("status", "err");
  o.put_boolean("outside", true);
  o.put_string("msg", &format!("{} was started outside Newbound (process {}), so Newbound can't stop it. Stop it where it was started: in its Terminal window, press Ctrl+C.", servicename, pid));
} else {
  o.put_string("msg", &format!("{} was not running as a supervised process", servicename));
}
o.put_boolean("was_running", was);
o
}
