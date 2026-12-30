const fs=require("node:fs/promises");
const path=require("node:path");
const {randomUUID}=require("node:crypto");
const {spawn}=require("node:child_process");
const session=/^\d{4}-\d\d-\d\d_\d{2}-\d{2}-\d{2}_[a-f0-9]{12}$/;
const imageName=/^shot-[1-9]\d{0,7}\.jpg$/;

const Handout=require("../../public/handout");
function documentHtml(meta,rows,polished,guide){
  const date=meta.id.slice(0,10)+" "+meta.id.slice(11,19).replaceAll("-",":");
  const raw=Handout.html(rows,"source");
  const content=polished?.length ? '<section id="raw"><a href="#edited">查看整理稿</a><h2>原文</h2>'+raw+'</section><section id="edited"><a href="#raw">查看原文</a>'+Handout.polishedHtml(polished,guide)+'</section>' : raw;
  return Handout.page(meta.title,date+" · "+meta.shots+" 张截图",content);
}
async function atomic(file,data){
  const temp=file+"."+randomUUID()+".tmp";
  try{
    await fs.writeFile(temp,data,{flag:"wx"});
    await fs.rename(temp,file);
  }finally{await fs.rm(temp,{force:true});}
}
function createHistory(data,launch=spawn){
  const root=path.resolve(data,"live-notes");
  async function directory(id,create=false){
    if(id!==undefined && !session.test(id)) throw Error("笔记编号无效");
    await fs.mkdir(root,{recursive:true});
    if((await fs.lstat(root)).isSymbolicLink()) throw Error("笔记目录不能是链接");
    if(id===undefined) return root;
    const dir=path.join(root,id);
    if(create) await fs.mkdir(dir,{recursive:true});
    const stat=await fs.lstat(dir);
    if(!stat.isDirectory() || stat.isSymbolicLink()) throw Error("笔记目录无效");
    return dir;
  }
  async function read(dir,name){
    const file=path.join(dir,name);
    if(!(await fs.lstat(file)).isFile()) throw Error("笔记文件无效");
    return fs.readFile(file);
  }
  async function list(){
    const folders=await fs.readdir(await directory(),{withFileTypes:true});
    const notes=[];
    for(const folder of folders){
      if(!folder.isDirectory() || !session.test(folder.name)) continue;
      try{
        const meta=JSON.parse(await read(path.join(root,folder.name),"info.json"));
        notes.push({...meta,id:folder.name});
      }catch{ /* Skip pending uploads and unreadable records independently. */ }
    }
    return {root,notes:notes.sort((a,b)=>b.updated-a.updated)};
  }
  async function save(id,{title,rows,polished,guide,complete}){
    if(!Array.isArray(rows)||!rows.length||(polished!=null&&!Array.isArray(polished))) throw Error("笔记内容无效");
    const dir=await directory(id,true);
    const images=new Set();
    for(const e of rows.concat(polished||[])){
      if(!Number.isFinite(e.at) || e.at<0) throw Error("时间戳无效");
      if(e.image){
        if(typeof e.image!=="string" || !imageName.test(e.image)) throw Error("截图名称无效");
        images.add(e.image);
      }
    }
    const files=new Set(await fs.readdir(dir));
    if([...images].some(name=>!files.has(name))) throw Error("截图尚未保存");
    const meta={id,title:String(title||"视频学习笔记").slice(0,240),shots:images.size,
      updated:Date.now(),complete:!!complete,edited:!!polished,canRestore:true,memos:rows.filter(e=>e.kind).length};
    await atomic(path.join(dir,"笔记.html"),documentHtml(meta,rows,polished,guide));
    await atomic(path.join(dir,"record.json"),JSON.stringify({title:meta.title,rows,polished,guide}));
    await atomic(path.join(dir,"info.json"),JSON.stringify(meta));
    return {...meta,dir};
  }
  async function open(id){
    const dir=await directory(id);
    if(process.platform!=="win32") throw Error("请复制目录路径手动打开");
    await new Promise((resolve,reject)=>{
      const child=launch(path.join(process.env.SystemRoot,"explorer.exe"),[dir],{stdio:"ignore",windowsHide:false});
      child.once("error",reject);
      child.once("spawn",()=>{child.unref();resolve();});
    });
    return {dir};
  }
  async function route(req,res,url,body,json){
    const match=/^\/api\/history(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(url.pathname);
    res.setHeader("Cache-Control","no-store");
    if(!match) throw Error("无效请求");
    const [,id,action]=match;
    if(req.method==="POST"){
      if(req.headers.origin!=="http://"+req.headers.host) return json(res,403,{error:"请从本机页面操作"});
      if(id==="open" && !action) return json(res,200,await open());
      if(action==="open") return json(res,200,await open(id));
      if(imageName.test(action)){
        const data=await body(req);
        if(data.length<4 || data.readUInt16BE()!==0xffd8 || data.readUInt16BE(data.length-2)!==0xffd9) throw Error("截图格式无效");
        await atomic(path.join(await directory(id,true),action),data);
        return json(res,200,{ok:true});
      }
      if(id && !action) return json(res,200,await save(id,JSON.parse(await body(req))));
    }
    if(req.method==="GET"){
      if(!id) return json(res,200,await list());
      const dir=await directory(id);
      if(action==="record") return json(res,200,JSON.parse(await read(dir,"record.json")));
      if(action==="view" || action==="download"){
        // Reflow existing drafts on read without rewriting the user's archived files.
        let html;
        try{
          const record=JSON.parse(await read(dir,"record.json"));
          if(record.polished?.length){
            const meta=JSON.parse(await read(dir,"info.json"));
            html=documentHtml({...meta,id},record.rows,record.polished,record.guide);
          }
        }catch{ /* Older archives may only have the standalone HTML. */ }
        if(!html) html=(await read(dir,"笔记.html")).toString();
        if(action==="download"){
          const names=new Set([...html.matchAll(/src="(shot-\d+\.jpg)"/g)].map(m=>m[1]));
          for(const name of names) html=html.replaceAll('src="'+name+'"','src="data:image/jpeg;base64,'+(await read(dir,name)).toString("base64")+'"');
          res.setHeader("Content-Disposition",'attachment; filename="'+id+'.html"');
        }
        res.setHeader("Content-Security-Policy","sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'");
        res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
        return res.end(html);
      }
      if(imageName.test(action)){
        const data=await read(dir,action);
        res.writeHead(200,{"Content-Type":"image/jpeg","X-Content-Type-Options":"nosniff"});
        return res.end(data);
      }
    }
    return json(res,404,{error:"笔记不存在"});
  }
  return {route};
}
module.exports={createHistory};
