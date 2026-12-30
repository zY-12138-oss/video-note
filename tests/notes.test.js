const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {openLibrary}=require("../src/database/library");

test("改名同步子级和回收站，彻底删除校验版本并保护共享图片",t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"vn-rename-"));
  const db=openLibrary(root);
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true})});
  const hash="a".repeat(64);
  db.addImage(hash,"image/png",Buffer.from([1]));
  const make=(folder,trashed)=>({id:require("node:crypto").randomUUID(),revision:0,
    title:"测试",content:"![图](/api/note-images/"+hash+")",folder,trashed,favorite:false});
  const a=make("学习/课程",true),b=make("学习",false);
  db.saveNote(a);db.saveNote(b);
  db.addNotebook("学习笔记");db.addNotebook("学习/空本");
  assert.throws(()=>db.renameNotebook("学习","学习笔记"),/同一层级/);
  assert.throws(()=>db.renameNotebook("学习","长".repeat(79)),/超过/);
  assert.ok(db.notebooks().includes("学习"));
  const {books,notes}=db.renameNotebook("学习","资料");
  assert.ok(books.includes("资料/空本") && books.includes("学习笔记"));
  assert.equal(notes.find(n=>n.id===a.id).folder,"资料/课程");
  assert.equal(db.purgeNote(a.id,1),false);
  assert.equal(db.purgeNote(b.id,2),false);
  assert.equal(db.purgeNote(a.id,2),true);
  assert.equal(db.saveNote({...a,revision:2}),undefined);
  assert.ok(!db.notebooks().includes("学习"));
  assert.ok(db.image(hash));
  const remaining=db.notes()[0];
  db.saveNote({...remaining,trashed:true});
  assert.ok(db.purgeNote(b.id,3));
  assert.equal(db.image(hash),undefined);
});

test("旧视频副本只清理一次，保留手写内容、原版和关联",t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"vn-copies-"));
  const file=path.join(root,"library.sqlite");
  const old=new DatabaseSync(file);
  old.exec("CREATE TABLE notes(id TEXT PRIMARY KEY, revision INTEGER, updatedAt TEXT, document TEXT); PRAGMA user_version=1");
  const id=require("node:crypto").randomUUID();
  const content="> 来源：本地视频\n\n## 章节\n### 修改表 · 00:26\n\n## 行动项\n-   [ ] 复习问题：如何修改？\n-   [ ] 练习：添加字段\n- [ ] 备份\n\n## 原始字幕\n\n-   **00:26** 原话\n\n我的补充，09:30 开会";
  const note={source:"project:fixture",title:"记录",folder:"SQL",content,trashed:false,favorite:false};
  old.prepare("INSERT INTO notes VALUES(?,?,?,?)").run(id,2,"2025-01-01",JSON.stringify(note));
  old.close();
  let db=openLibrary(root);
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true})});
  const [copy]=db.notes();
  assert.doesNotMatch(copy.content,/原始字幕|原话|00:26|复习问题|练习/);
  assert.match(copy.content,/修改表[\s\S]*备份[\s\S]*我的补充，09:30 开会/);
  assert.equal(copy.source,note.source);
  assert.equal(copy.revision,3);
  db.saveNote({...copy,content:copy.content+"\n### 另记 · 00:33"});
  db.close();
  db=openLibrary(root);
  assert.match(db.notes()[0].content,/另记 · 00:33/);
  const check=new DatabaseSync(file,{readOnly:true});
  assert.equal(JSON.parse(check.prepare("SELECT document FROM note_backups_v1").get().document).content,content);
  check.close();
});

test("AI 笔记过滤视频标记和练习，保留示例代码、时长及后续章节",()=>{
  const {clean}=require("../public/note-content");
  const text=clean("### [00:26] 修改表\n- **00:28** 等待 5 分钟\n~~~\n00:15 示例\n~~~\n## 复习题\n1. 问题\n## 注意事项\n会议在 09:30 开始");
  assert.doesNotMatch(text,/00:26|00:28|复习题|问题/);
  assert.match(text,/修改表[\s\S]*等待 5 分钟[\s\S]*00:15 示例[\s\S]*会议在 09:30 开始/);
});

test("旧文件夹自动转为笔记本，空笔记本和图片跨重启保留",t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"vn-books-"));
  const file=path.join(root,"library.sqlite");
  const old=new DatabaseSync(file);
  old.exec("CREATE TABLE notes(id TEXT PRIMARY KEY, revision INTEGER, updatedAt TEXT, document TEXT)");
  const id=require("node:crypto").randomUUID();
  old.prepare("INSERT INTO notes VALUES(?,?,?,?)").run(id,3,"2025-01-01",JSON.stringify({
    folder:"课程/物理",content:"旧正文",title:"运动",favorite:false,trashed:false
  }));
  old.close();
  let db=openLibrary(root);
  t.after(()=>{db.close();fs.rmSync(root,{recursive:true,force:true})});
  const [note]=db.notes();
  assert.equal(note.content,"旧正文");
  assert.deepEqual(db.notebooks(),["课程","课程/物理"]);
  db.addNotebook("空本");
  db.addImage("fixture","image/png",Buffer.from([1,2,3]));
  const edited={...note,tags:"运动",source:"project:fixture",folder:"空本"};
  assert.equal(db.saveNote(edited).revision,4);
  assert.equal(db.saveNote(note),undefined);
  db.close();
  db=openLibrary(root);
  assert.deepEqual(db.notebooks(),["空本","课程","课程/物理"]);
  assert.equal(db.notes()[0].source,"project:fixture");
  assert.equal(db.notes()[0].tags,"运动");
  assert.deepEqual([...db.image("fixture").bytes],[1,2,3]);
});
