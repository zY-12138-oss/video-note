const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");

function openLibrary(directory) {
  const root = path.resolve(directory);
  const db = new DatabaseSync(path.join(root,"library.sqlite"));
  db.exec(`
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS notebooks (name TEXT PRIMARY KEY NOT NULL);
    CREATE TABLE IF NOT EXISTS note_images (id TEXT PRIMARY KEY, mime TEXT, bytes BLOB);
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY NOT NULL,
      revision INTEGER NOT NULL,
      updatedAt TEXT NOT NULL,
      document TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY NOT NULL,
      status TEXT NOT NULL,
      card TEXT NOT NULL,
      source TEXT,
      document TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS project_source ON projects(source);
    CREATE INDEX IF NOT EXISTS project_status ON projects(status);
  `);
  const upsert = db.prepare(`INSERT INTO projects(id,status,card,source,document) VALUES(?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status,card=excluded.card,
    source=excluded.source,document=excluded.document`);
  const find = db.prepare("SELECT document FROM projects WHERE id=?");
  function get(id) {
    const row = find.get(id);
    return row && JSON.parse(row.document);
  }
  function save(p) {
    const {id,title,status,processing,duration,updatedAt,platform,sourceType} = p;
    const source = p.sourcePath ? path.resolve(p.sourcePath) : null;
    upsert.run(id,status,JSON.stringify({id,title,status,processing,duration,updatedAt,platform,sourceType}),source,JSON.stringify(p));
  }
  try {
    db.exec("BEGIN IMMEDIATE");
    if (!db.prepare("PRAGMA user_version").get().user_version) {
      const legacy = path.join(root,"projects.json");
      const rows = fs.existsSync(legacy) ? JSON.parse(fs.readFileSync(legacy,"utf8").replace(/^\uFEFF/,"")) : [];
      if (!Array.isArray(rows)) throw Error("旧项目库格式错误");
      for (const p of rows.reverse()) {
        if (!p?.id || get(p.id)) throw Error("旧项目 ID 缺失或重复，已取消迁移");
        save(p);
      }
      db.exec("PRAGMA user_version=1");
    }
    if(db.prepare("PRAGMA user_version").get().user_version===1){
      require("./note-migration").migrateCopies(db);
      db.exec("PRAGMA user_version=2");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.close();
    throw error;
  }

  // 仅管理应用生成的媒体文件，旧记录中的任意外部路径不参与清理。
  function files(source) {
    if (!source || path.dirname(source)!==root ||
        !/^[a-f0-9-]{36}\.video$/i.test(path.basename(source))) return [];
    return [source,...[0,1,2].map(i=>source+"."+i+".jpg")];
  }
  function key(source) {
    return process.platform==="win32" ? source?.toLowerCase() : source;
  }
  function list() {
    const rows = db.prepare(`SELECT card,source,
      CASE WHEN status='failed' AND json_extract(card,'$.sourceType') IS NULL
        THEN json_extract(document,'$.sourceType') END AS legacyType
      FROM projects ORDER BY rowid DESC`).all();
    const sizes = new Map();
    return rows.map(({card,source,legacyType})=>{
      const name = key(source);
      if (!sizes.has(name)) {
        let bytes = 0;
        for (const file of files(source)) {
          const stat = fs.lstatSync(file,{throwIfNoEntry:false});
          if (stat?.isFile()) bytes += stat.size;
        }
        sizes.set(name,{bytes,owner:JSON.parse(card).id});
      }
      const {bytes,owner} = sizes.get(name);
      const project=JSON.parse(card);
      if (legacyType) project.sourceType=legacyType;
      return {...project,bytes,mediaOwner:owner};
    });
  }
  function remove(id) {
    const row = db.prepare("SELECT source FROM projects WHERE id=?").get(id);
    if (!row) throw Error("项目不存在");
    db.prepare("DELETE FROM projects WHERE id=?").run(id);
    const shared = db.prepare("SELECT 1 FROM projects WHERE source=? COLLATE NOCASE LIMIT 1").get(row.source);
    let remaining = 0;
    if (!shared) for (const file of files(row.source)) {
      try { fs.unlinkSync(file); }
      catch (error) { if (error.code!=="ENOENT") remaining++; }
    }
    return {remaining,shared:Boolean(shared)};
  }
  function interrupted() {
    return db.prepare("SELECT document FROM projects WHERE status IN ('queued','processing')").all()
      .map(row=>JSON.parse(row.document));
  }
  const addBook=db.prepare("INSERT OR IGNORE INTO notebooks(name) VALUES(?)");
  function addNotebook(name){
    if(typeof name!=="string" || !name.trim() || name.length>80) throw Error("笔记本名称应为 1–80 个字符");
    const parts=name.trim().split("/");
    for(let i=1;i<=parts.length;i++) addBook.run(parts.slice(0,i).join("/"));
  }
  for(const {name} of db.prepare("SELECT DISTINCT json_extract(document,'$.folder') AS name FROM notes").all()){
    if(name) addNotebook(name);
  }
  function notebooks(){return db.prepare("SELECT name FROM notebooks ORDER BY name").all().map(row=>row.name)}
  function transaction(change){
    db.exec("BEGIN IMMEDIATE");
    try{
      const result=change();
      db.exec("COMMIT");
      return result;
    }catch(error){
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function renameNotebook(from,name){
    if(typeof from!=="string" || !from || typeof name!=="string" || !name.trim() || /[\/\x00-\x1f]/.test(name))
      throw Error("请填写有效的笔记本名称，不能包含 /");
    const target=from.slice(0,from.lastIndexOf("/")+1)+name.trim();
    return transaction(()=>{
      const all=notebooks();
      if(!all.includes(from)) throw Error("笔记本已变更，请刷新");
      if(target===from) throw Error("请输入新的名称");
      if(all.includes(target)) throw Error("同一层级已有该笔记本");
      const rename=db.prepare("UPDATE notebooks SET name=? WHERE name=?");
      const move=db.prepare("UPDATE notes SET document=json_set(document,'$.folder',?), revision=revision+1 WHERE json_extract(document,'$.folder')=?");
      for(const path of all){
        if(path!==from && !path.startsWith(from+"/")) continue;
        const next=target+path.slice(from.length);
        if(next.length>80) throw Error("改名后笔记本路径超过 80 个字符，请缩短名称");
        rename.run(next,path);
        move.run(next,path);
      }
      return {target,books:notebooks(),notes:notes()};
    });
  }
  function purgeNote(id,revision){
    if(typeof id!=="string" || !Number.isSafeInteger(revision)) throw Error("笔记编号或版本无效");
    return transaction(()=>{
      const deleted=db.prepare(`DELETE FROM notes WHERE id=? AND revision=?
        AND json_extract(document,'$.trashed')=1 RETURNING document`).get(id,revision);
      if(!deleted) return false;
      const backups=db.prepare("DELETE FROM note_backups_v1 WHERE id=? RETURNING document").all(id);
      const images=new Set([deleted,...backups].flatMap(row=>row.document.match(/\/api\/note-images\/[0-9a-f]{64}/g)||[]));
      const cleanup=db.prepare(`DELETE FROM note_images WHERE id=?
        AND NOT EXISTS(SELECT 1 FROM notes WHERE instr(document,?))
        AND NOT EXISTS(SELECT 1 FROM note_backups_v1 WHERE instr(document,?))`);
      for(const url of images) cleanup.run(url.slice(-64),url,url);
      return true;
    });
  }
  function addImage(id,mime,bytes){db.prepare("INSERT OR IGNORE INTO note_images VALUES(?,?,?)").run(id,mime,bytes)}
  function image(id){return db.prepare("SELECT mime,bytes FROM note_images WHERE id=?").get(id)}
  const insertNote=db.prepare("INSERT OR IGNORE INTO notes VALUES(?,1,?,?) RETURNING revision,updatedAt");
  const updateNote=db.prepare("UPDATE notes SET revision=revision+1,updatedAt=?,document=? WHERE id=? AND revision=? RETURNING revision,updatedAt");
  function saveNote(n) {
    if (!n || typeof n.id!=="string" || !/^[a-f0-9-]{36}$/i.test(n.id) ||
        !Number.isSafeInteger(n.revision) || n.revision<0 ||
        typeof n.title!=="string" || n.title.length>200 ||
        typeof n.folder!=="string" || n.folder.length>80 ||
        typeof n.content!=="string" || typeof n.favorite!=="boolean" || typeof n.trashed!=="boolean")
      throw Error("笔记格式无效");
    const {title,folder,content,favorite,trashed,tags="",source=""}=n;
    if(typeof tags!=="string" || tags.length>300 || typeof source!=="string" ||
      (source && !/^(project|history):[a-zA-Z0-9_-]{1,100}$/.test(source))) throw Error("标签或视频来源无效");
    const document=JSON.stringify({title,folder:folder.trim(),content,favorite,trashed,tags,source});
    const now=new Date().toISOString();
    return transaction(()=>{
      const result=n.revision===0?insertNote.get(n.id,now,document):updateNote.get(now,document,n.id,n.revision);
      if(result && folder.trim()) addNotebook(folder);
      return result;
    });
  }
  function notes() {
    return db.prepare("SELECT * FROM notes ORDER BY updatedAt DESC, rowid DESC").all()
      .map(({id,revision,updatedAt,document})=>({id,revision,updatedAt,...JSON.parse(document)}));
  }
  return {get,save,list,remove,interrupted,notes,saveNote,purgeNote,notebooks,addNotebook,renameNotebook,image,addImage,close:()=>db.close()};
}

module.exports = {openLibrary};
