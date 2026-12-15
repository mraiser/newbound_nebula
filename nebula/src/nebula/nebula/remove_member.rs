use ndata::dataobject::DataObject;
use flowlang::datastore::DataStore;

pub fn execute(o: DataObject) -> DataObject {
    ::flowlang::rustcmd::guard(&o, &["servicename", "peer"], || {
        let arg_0: String = o.get_string("servicename");
        let arg_1: String = o.get_string("peer");
        remove_member(arg_0, arg_1)
    })
}

pub fn remove_member(servicename: String, peer: String) -> String {
let nbdir = DataStore::new().root.parent().unwrap().to_owned();
let home = nbdir.join("runtime").join("nebula").join("networks").join(&servicename).join("members").join(&peer);
if !home.exists() { return "ERROR: No such member".to_string(); }
let _x = std::fs::remove_dir_all(&home);

"OK".to_string()

}
