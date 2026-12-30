const test=require("node:test");
const assert=require("node:assert/strict");
const {captionFilter,sameCaption}=require("../public/captions");

test("不记录单帧低置信度噪声，稳定字幕只输出一次",()=>{
  const read=captionFilter();
  assert.equal(read("模糊残影",.80,0),undefined);
  assert.equal(read("服务器 Redis",.85,.5),undefined);
  assert.deepEqual(read("服务器 Redis",.85,1),{text:"服务器 Redis"});
  assert.equal(read("服务器 Redis",.99,1.5),undefined);
  assert.equal(read("服务器Redis",.98,2),undefined);
});
test("相邻误字被更清楚的结果原位替换",()=>{
  const read=captionFilter();
  read("数据就像字曲一样保存",.95,0);
  assert.deepEqual(read("数据就像字典一样保存",.99,.5),{replace:true,text:"数据就像字典一样保存"});
  assert.equal(read("数据就像字曲一样保存",.82,1),undefined);
});
test("数字和小数变化、新一段回放均保留",()=>{
  assert.equal(sameCaption("设置时长为10秒","设置时长为11秒"),false);
  assert.equal(sameCaption("设置时长为1.2秒","设置时长为12秒"),false);
  const read=captionFilter();
  read("Redis",.99,0);
  assert.ok(read("Redis",.99,8));
});
