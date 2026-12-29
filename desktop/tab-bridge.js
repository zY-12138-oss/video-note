const {WebSocketServer,WebSocket}=require("ws");
const {randomBytes}=require("node:crypto");

// One short-lived listener per explicit pairing. No access to the HTTP API.
async function openBridge(send, timeout=300000){
  const token=randomBytes(16).toString("hex");
  const server=new WebSocketServer({
    host:"127.0.0.1",port:0,maxPayload:65536,perMessageDeflate:false,
    verifyClient:({origin,req})=>/^chrome-extension:\/\/[a-p]{32}$/.test(origin) &&
      req.url==="/"+token && req.headers.host==="127.0.0.1:"+server.address()?.port
  });
  await new Promise((resolve,reject)=>server.once("error",reject).once("listening",resolve));
  let client,closed=false;
  const timer=setTimeout(()=>close("配对码已过期，请重新连接"),timeout);
  function close(reason){
    if(closed) return;
    closed=true;
    clearTimeout(timer);
    client?.terminate();
    server.close();
    if(reason) send({type:"closed",reason});
  }
  server.on("error",()=>close("本机连接异常"));
  server.on("connection",socket=>{
    if(client || closed) return socket.terminate();
    client=socket;
    clearTimeout(timer);
    socket.on("close",()=>close("标签页共享已结束"));
    socket.on("error",()=>close("浏览器连接中断"));
    socket.on("message",(data,binary)=>{
      try{
        if(binary) throw Error();
        const msg=JSON.parse(data.toString());
        if(!["offer","ice","clock","stop","error"].includes(msg.type)) throw Error();
        send(msg);
      }catch{close("无效的浏览器消息");}
    });
    send({type:"connected"});
  });
  return {
    code:server.address().port+"-"+token,
    reply(msg){
      if(client?.readyState===WebSocket.OPEN) client.send(JSON.stringify(msg));
    },
    close
  };
}
module.exports={openBridge};
