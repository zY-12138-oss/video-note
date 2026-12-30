const test=require("node:test");
const assert=require("node:assert/strict");
const {once}=require("node:events");
const {WebSocket}=require("ws");
const {openBridge}=require("../desktop/tab-bridge");
const origin="chrome-extension://"+"a".repeat(32);
function connect(code,source=origin){
  return new WebSocket("ws://127.0.0.1:"+code.replace("-","/"),{origin:source});
}
test("标签页配对限制来源、令牌及并发连接，关闭后旧码失效",async t=>{
  const messages=[];
  const bridge=await openBridge(msg=>messages.push(msg));
  t.after(()=>bridge.close());
  await assert.rejects(once(connect(bridge.code,"https://example.com"),"open"));
  await assert.rejects(once(connect(bridge.code+"x"),"open"));
  const socket=connect(bridge.code);
  await once(socket,"open");
  assert.equal(messages[0].type,"connected");
  const other=connect(bridge.code);
  await once(other,"close");
  const answer=once(socket,"message");
  bridge.reply({type:"start",audio:false});
  assert.deepEqual(JSON.parse((await answer)[0]),{type:"start",audio:false});
  socket.send(JSON.stringify({type:"clock",data:{time:19}}));
  socket.send('{"type":"unexpected"}');
  await once(socket,"close");
  assert.equal(messages[1].data.time,19);
  assert.equal(messages[2].type,"closed");
  await assert.rejects(once(connect(bridge.code),"open"));
});
test("未使用的配对码超时自动失效",async()=>{
  let notify;
  const expired=new Promise(resolve=>{notify=resolve;});
  const bridge=await openBridge(notify,40);
  assert.match((await expired).reason,/过期/);
  await assert.rejects(once(connect(bridge.code),"open"));
});
