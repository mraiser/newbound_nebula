use ndata::dataobject::DataObject;
use flowlang::datastore::DataStore;
use ndata::dataarray::DataArray;
use flowlang::flowlang::system::system_call::system_call;
use flowlang::flowlang::file::write_properties::write_properties;

pub fn execute(o: DataObject) -> DataObject {
    ::flowlang::rustcmd::guard(&o, &["url", "version"], || {
        let arg_0: String = o.get_string("url");
        let arg_1: String = o.get_string("version");
        install_release(arg_0, arg_1)
    })
}

pub fn install_release(url: String, version: String) -> String {
let nbdir = DataStore::new().root.parent().unwrap().to_owned();
let root = nbdir.join("runtime").join("nebula");
let build = root.join("bin");
let _x = std::fs::create_dir_all(&build);

// Windows and macOS releases are .zip, the others .tar.gz. bsdtar (macOS,
// Windows 10+) unpacks either with -xf; GNU tar (Linux) needs -z for the
// .tar.gz it gets.
let zip = url.to_lowercase().ends_with(".zip");
let f = build.join(if zip { "download.zip" } else { "download.tgz" });
let fstr = f.to_owned().into_os_string().into_string().unwrap();

// no http-client dependency: curl over system_call, like the platform's
// own git/zip/unzip/tar calls
let mut sa = DataArray::new();
sa.push_string("curl");
sa.push_string("-fsSL");
sa.push_string("-o");
sa.push_string(&fstr);
sa.push_string(&url);
let res = system_call(sa);
let err = res.get_string("err");
if !f.exists() || std::fs::metadata(&f).unwrap().len() == 0 {
  let _x = std::fs::remove_file(&f);
  return "ERROR: Download failed: ".to_string()+&err;
}

let mut sa = DataArray::new();
sa.push_string("tar");
sa.push_string(if zip { "-xf" } else { "-xzf" });
sa.push_string(&fstr);
sa.push_string("-C");
sa.push_string(&build.to_owned().into_os_string().into_string().unwrap());
let res = system_call(sa);
let err = res.get_string("err");
let _x = std::fs::remove_file(&f);
if err != "".to_string() { return "ERROR: ".to_string()+&err; }
let engine = crate::nebula::nebula::info::nb_engine_file(&build, "nebula");
if !engine.exists() {
  return format!("ERROR: The release unpacked, but it has no {} in it. Pick this computer's platform and install again.", engine.file_name().unwrap().to_string_lossy());
}

let pos = url.rfind('/').unwrap();
let binary = &url[pos+1..];

let mut p = DataObject::new();
p.put_string("version", &version);
p.put_string("binary", &binary);
write_properties(build.join("version.txt").into_os_string().into_string().unwrap(), p);

"OK".to_string()

}
