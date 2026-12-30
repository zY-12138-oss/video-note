const test=require("node:test");
const assert=require("node:assert/strict");
const {runNotebook}=require("../public/notebook");
const {study}=require("../src/ai/study");
const handout=require("../public/handout");
test("整理稿按主题合并要点，保留截图、代码和引用，原文时间轴不变",()=>{
  const rows=[
    {at:61,text:"### 缓存\n- 降低延迟\n- 减少访问"},
    {at:65,text:"### 缓存\n- 减少访问\n- 过期后刷新"},
    {at:72,image:"shot-1.jpg",caption:"示意图"},
    {at:90,text:"### 示例\n~~~js\nconst ttl = 60;\n~~~"},
    {at:95,kind:"question",text:"<script>问题</script>",reply:"示例",references:[{at:61,text:"原句"}]}
  ];
  const guide={summary:"概览",quiz:[{q:"何时刷新",a:"过期后"}]};
  const html=handout.polishedHtml(rows,guide);
  assert.match(html,/<h3>1\. 缓存<\/h3><ul><li>降低延迟<\/li><li>减少访问<\/li><li>过期后刷新<\/li><\/ul>/);
  assert.match(html,/shot-1.jpg[\s\S]*示意图[\s\S]*<pre><code[\s\S]*原句/);
  assert.doesNotMatch(html,/复习题|何时刷新/);
  assert.doesNotMatch(html,/<script>|时间线|01:\d\d/);
  for(const markdown of [true,false]){
    const out=handout.text("测试",rows,guide,markdown,true,true);
    assert.doesNotMatch(out,/时间线|01:\d\d/);
    assert.match(out,/知识要点[\s\S]*const ttl = 60;[\s\S]*原句/);
    assert.doesNotMatch(out,/复习题|何时刷新/);
    assert.equal(out.match(/减少访问/g).length,1);
  }
  assert.match(handout.text("测试",rows,null,true),/时间线[\s\S]*01:01/);
});
test("旧稿按句拆成要点，保留句内时长和业务时间",()=>{
  const out=handout.text("旧笔记",[{at:65,text:"会议在 09:30 开始。每组发言 5 分钟。"}],null,true,false,true);
  assert.match(out,/- 会议在 09:30 开始。\n- 每组发言 5 分钟。/);
  assert.doesNotMatch(out,/01:05/);
});

const rows=[
  {at:1,source:"audio",text:"Redis 用键来查询值"},
  {at:2,kind:"private",text:"本机草稿"},
  {at:3,kind:"question",text:"键的作用是什么？"},
  {at:4,kind:"idea",text:"我想试试缓存"},
  {at:5,image:"data:image/jpeg;base64,YQ=="},
  {at:7,source:"ocr",text:"示例代码"}
];
const options={depth:"deep",title:"课",graphics:"ocr",terms:["Redis"]};
test("原文、校对、全篇总结、图片和问答互相隔离，保留个人原句",async()=>{
  for(const graphics of ["off","ocr","vision"]){
    const result=await runNotebook(rows,{...options,graphics},async input=>{
      assert.ok(!JSON.stringify(input).includes("本机草稿"));
      if(input.stage==="memo"){
        assert.ok(input.sources.every(s=>!s.text.includes("我想")));
        return study(input,async()=>({reply:"答复",refs:[0,999]}));
      }
      assert.ok(!JSON.stringify(input).includes("我想试试"));
      if(input.stage==="vision") return {caption:"画面"};
      if(input.stage==="study") return {summary:"摘要"};
      return {parts:input.items.map(t=>"内容"+t.id)};
    },async()=>"画面",()=>{});
    assert.deepEqual(result.warnings,[]);
    assert.equal(result.draft[2].text,rows[2].text);
    assert.equal(result.draft[2].reply,"答复");
    assert.equal(result.draft[2].references.length,1);
    assert.equal(result.draft[2].references[0].text,rows[0].text);
    assert.deepEqual(result.draft[3].references,[]);
    assert.equal(rows[2].reply,undefined);
  }
});
test("仅处理随记时不调用全文、不发送截图，错误引用不展示",async()=>{
  const stages=[];
  const result=await runNotebook(rows,{...options,depth:"personal"},async input=>{
    stages.push(input.stage);
    assert.ok(!JSON.stringify(input).includes("data:image"));
    return study(input,async()=>({reply:"补充",refs:[888]}));
  },null,()=>{});
  assert.deepEqual(stages,["memo","memo"]);
  assert.deepEqual(result.draft[2].references,[]);
  assert.match(handout.replyLabel(result.draft[2]),/依据不足/);
  await assert.rejects(study({stage:"memo",kind:"private",text:"不要发",sources:[]},()=>assert.fail()),/格式/);
});
test("原始问题、AI 回复、时间和截图导出，用户输入作为普通文本",()=>{
  const note={...rows[2],text:"<script>alert(1)</script>",reply:"按键查找",references:[rows[0]]};
  const output=[note,rows[4]];
  const html=handout.html(output,"row");
  assert.ok(!html.includes("<script>"));
  assert.match(html,/href="#row-0"/);
  assert.match(html,/原文 00:01/);
  const md=handout.text("课",output,null,true);
  assert.match(md,/按键查找/);
  assert.match(md,/data:image\/jpeg/);
  assert.doesNotMatch(handout.text("课",output,null,false),/data:image/);
  assert.doesNotMatch(handout.text("课",output,null,true,false),/data:image/);
});
