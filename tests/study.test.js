const test=require("node:test");
const assert=require("node:assert/strict");
const {study}=require("../src/ai/study");
test("长视频多轮归纳包含最后一段",async()=>{
  const {reduceSummaries}=require("../public/notebook");
  const texts=Array.from({length:100},(_,i)=>"章节".repeat(1500)+"尾部"+i);
  let count=0;
  const reduced=await reduceSummaries(texts,async batch=>{
    count++;
    assert.ok(JSON.stringify(batch).length<15000);
    return batch.at(-1).slice(-700);
  });
  assert.ok(count>25);
  assert.ok(reduced.at(-1).endsWith("尾部99"));
});
test("标记新增数字，不改写原文",async()=>{
  const raw=[{at:0,text:"过期时间为30秒"}];
  const result=await runNotebook(raw,{...options,depth:"clean"},async()=>({parts:["过期时间为60秒"]}),null,()=>{});
  assert.match(result.draft[0].check,/60/);
  assert.equal(raw[0].text,"过期时间为30秒");
});
const {runNotebook,prepareNotebook,glossary}=require("../public/notebook");
const entries=[
  {at:1,text:"瑞迪斯",source:"audio",end:4},
  {at:1.3,text:"redis",score:.98,source:"ocr"},
  {at:4,image:"data:image/jpeg;base64,YQ=="},
  {at:4.2,text:"读取键值",source:"ocr"}
];
const options={title:"课程",depth:"deep",graphics:"off",terms:glossary("java","Codex、Redis")};
test("语音和字幕按时段对齐，保留截图边界和原始读法",()=>{
  const {draft,items}=prepareNotebook(entries,options.terms);
  assert.equal(draft[1].image,entries[2].image);
  assert.equal(items.length,2);
  assert.equal(items[0].evidence[0].audio,"瑞迪斯");
  assert.equal(items[0].evidence[0].captions[0].text,"Redis");
  assert.equal(entries[1].text,"redis");
  assert.ok(options.terms.includes("Codex"));
});
test("响应乱序时匹配原始编号，缺失和重复编号不写入",async()=>{
  const input={stage:"clean",items:[{id:0},{id:1}]};
  const ask=async()=>({items:[{id:1,text:"乙"},{id:0,text:"甲"}]});
  assert.deepEqual((await study(input,ask)).parts,["甲","乙"]);
  await assert.rejects(study(input,async()=>({items:[{id:1,text:"乙"},{id:1,text:"甲"}]})),/编号/);
  await assert.rejects(study(input,async()=>({items:[]})),/数量/);
});
test("深度整理保留主题和摘要，无需复习题，不向纯文字接口发送图片",async()=>{
  const calls=[];
  const result=await runNotebook(entries,options,async input=>{
    assert.ok(!JSON.stringify(input).includes("data:image"));
    calls.push(input.stage);
    if(input.stage==="study") return study(input,async()=>({summary:"概览",topics:[{name:"主题",points:["要点"]}]}));
    return {parts:input.items.map(t=>input.stage+t.id)};
  },null,()=>{});
  assert.deepEqual(calls,["clean","refine","audit","study"]);
  assert.equal(result.draft[2].text,"audit1");
  assert.equal(result.overview.topics[0].points[0],"要点");
  assert.equal(result.overview.quiz,undefined);
});
test("截图 OCR 仅传提取文字，核对失败保留提炼稿",async()=>{
  const result=await runNotebook(entries,{...options,graphics:"ocr"},async input=>{
    assert.ok(!JSON.stringify(input).includes("data:image"));
    if(input.stage==="audit") throw Error("断网");
    if(input.stage==="study") return {summary:"摘要"};
    assert.match(input.items[0].figures[0].caption,/画面文字/);
    return {parts:["第一段","第二段"]};
  },async()=>"Redis",()=>{});
  assert.equal(result.draft[0].text,"第一段");
  assert.equal(result.warnings.length,1);
});
test("仅视觉步骤接收 JPEG，返回图注",async()=>{
  const {caption}=await study({stage:"vision",image:entries[2].image},async prompt=>{
    assert.equal(prompt[1].image_url.url,entries[2].image);
    return {caption:"结构示意图"};
  });
  assert.equal(caption,"结构示意图");
  await assert.rejects(study({stage:"quick",image:entries[2].image}),/不接受图片/);
});
test("跨批参考前后文，原始截图不跨段",async()=>{
  const rows=Array.from({length:9},(_,at)=>[{at,text:"内容"+at},{at,image:"fake"}]).flat();
  const calls=[];
  const result=await runNotebook(rows,{...options,depth:"quick"},async data=>{
    calls.push(data);
    return {parts:data.items.map(x=>"笔记"+x.id)};
  },null,()=>{});
  assert.equal(calls[0].after,"内容6");
  assert.equal(calls[1].before,"笔记5");
  assert.equal(result.draft.length,18);
});
