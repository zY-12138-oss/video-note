const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {EventEmitter}=require("node:events");
const {Readable}=require("node:stream");
const {createHistory}=require("../src/services/live-history");

const id="2026-12-21_15-58-00_123456abcdef";
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"vn-history-test-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const history=createHistory(dir,(command,args)=>{
    assert.equal(path.basename(command),"explorer.exe");
    assert.deepEqual(args,[path.join(dir,"live-notes",id)]);
    const child=new EventEmitter();
    child.unref=()=>{};
    process.nextTick(()=>child.emit("spawn"));
    return child;
  });
  return async (suffix="",data,origin="http://localhost")=>{
    const req=Readable.from([]);
    req.headers={host:"localhost",origin};
    req.method=data===undefined?"GET":"POST";
    let result;
    const res={setHeader(){},writeHead(){},end(value){result=value;}};
    await history.route(req,res,new URL("http://localhost/api/history"+suffix),
      ()=>Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data)),
      (_,status,value)=>{result={status,...value};});
    return result;
  };
}
test("历史保留截图、原文、整理稿和复习内容，下载内嵌图片",async t=>{
  const api=fixture(t);
  const note={title:"<课程>",rows:[{at:0,text:"<script>原文</script>"},{at:1,image:"shot-1.jpg"}]};
  const base="/"+id;
  assert.deepEqual((await api()).notes,[]);
  await api(base+"/shot-1.jpg",Buffer.from([255,216,255,217]));
  await api(base,note);
  await api(base,{...note,complete:true,polished:[{at:0,text:"整理稿"},note.rows[1]],guide:{summary:"摘要",quiz:[{q:"问题",a:"参考答案"}]}});
  const {notes}=await api();
  assert.equal(notes.length,1);
  assert.equal(notes[0].shots,1);
  assert.ok(notes[0].edited && notes[0].complete);
  const html=await api(base+"/view");
  assert.match(html,/整理稿/);
  const edited=html.split('<section id="edited">')[1];
  assert.match(edited,/知识要点[\s\S]*<li>整理稿<\/li>/);
  assert.doesNotMatch(edited,/时间线|00:0[01]|<time>/);
  assert.doesNotMatch(html,/复习题|参考答案/);
  assert.match(html,/&lt;script&gt;原文/);
  assert.match(html,/src="shot-1.jpg"/);
  assert.equal((await api(base+"/download")).match(/data:image\/jpeg/g).length,2);
  if(process.platform==="win32") assert.equal((await api(base+"/open",{})).status,200);
});
test("拒绝跨站请求和非法路径，缺图时不覆盖已保存版本",async t=>{
  const api=fixture(t);
  const base="/"+id;
  assert.equal((await api(base+"/open",{},"http://example.org")).status,403);
  await assert.rejects(api("/invalid/open",{}),/编号/);
  await api(base,{rows:[{at:0,text:"已保存"}]});
  await assert.rejects(api(base,{rows:[{at:1,image:"../outside"}]}),/名称/);
  await assert.rejects(api(base,{rows:[{at:1,image:"shot-5.jpg"}]}),/尚未保存/);
  assert.match(await api(base+"/view"),/已保存/);
});
