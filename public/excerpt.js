// 只补空白章节正文，保留原笔记和用户设置的时间点。
function excerptNote(note, transcript) {
  const draft=structuredClone(note);
  const chapters=draft.chapters;
  if (!chapters.length) {
    let next=0;
    for (const s of transcript) {
      if (s.startTime<next) continue;
      chapters.push({title:"字幕摘录 "+(chapters.length+1),startTime:s.startTime,summary:"",points:[]});
      next=s.startTime+180;
    }
  }
  const timeline=[...chapters].sort((a,b)=>a.startTime-b.startTime);
  let i=0;
  for (const [index,chapter] of timeline.entries()) {
    const end=timeline[index+1]?.startTime ?? Infinity;
    const lines=[];
    while (i<transcript.length && transcript[i].startTime<end) {
      const s=transcript[i++];
      if (s.endTime>chapter.startTime && lines.length<3) lines.push(s.text);
    }
    if (!chapter.summary.trim() && lines.length) chapter.summary="字幕摘录 · "+lines.join(" ");
  }
  return draft;
}
if (typeof module!=="undefined") module.exports=excerptNote;
