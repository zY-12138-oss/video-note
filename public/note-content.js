// Keep navigation metadata in the source video, outside the written note.
const NoteContent=(()=>{
  const exercise=/^(?:复习问题|复习题|课后练习|课后思考|随堂练习|练习题?|思考题|自测题?|提问|复习问答|拓展问题|思考问题|思考与练习|参考答案)(?:\s*\d+)?\s*(?:[：:、.．]|$)/;
  const prefix=/^(\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)、]\s+)?)\s*/;
  function isExercise(line){
    return exercise.test(line.replace(prefix,"").replaceAll("**","").trim());
  }
  function stripStamp(line){
    return line.replace(/^(\s*(?:#{1,6}\s+|[-*+]\s+)?)(?:\*{2})?(?:[\[【（(]\d{1,4}:\d\d(?::\d\d)?[\]】）)]|\d{1,4}:\d\d(?::\d\d)?(?=\s|$|\*\*))(?:\*{2})?\s*(?:[·|｜—-]\s*)?/,"$1")
      .replace(/\s*(?:[·|｜]\s*\d{1,4}:\d\d(?::\d\d)?|[\[【（(]\d{1,4}:\d\d(?::\d\d)?[\]】）)])\s*$/,"");
  }
  function clean(text){
    const output=[];
    let fence="",skip=0;
    for(const line of String(text||"").split(/\r?\n/)){
      const token=line.trimStart().match(/^(\x60{3,}|~{3,})/)?.[1];
      if(fence || token){
        if(!skip) output.push(line);
        if(!fence) fence=token;
        else if(token?.startsWith(fence)) fence="";
        continue;
      }
      const value=stripStamp(line);
      const level=value.match(/^(#{1,6})\s/)?.[1].length;
      if(level && level<=skip) skip=0;
      if(isExercise(value) || /^#{1,6}\s+(?:原始字幕|时间线)$/.test(value)){
        if(level) skip=level;
        continue;
      }
      if(!skip && !/^(?:#{1,6}|[-*+])\s*$/.test(value)) output.push(value);
    }
    return output.join("\n").trim();
  }
  function project(note){
    const list=items=>(items||[]).map(clean).filter(Boolean);
    return {...note,title:stripStamp(note.title||""),summary:clean(note.summary),
      concepts:list(note.concepts),examples:list(note.examples),
      actionItems:list(note.actionItems).filter(s=>!/[?？]$/.test(s)),
      chapters:(note.chapters||[]).filter(c=>!isExercise(c.title||"")).map(c=>({
        ...c,title:stripStamp(c.title||""),summary:clean(c.summary),points:list(c.points)
      }))};
  }
  return {project,clean,stripStamp,isExercise};
})();
if(typeof module!=="undefined") module.exports=NoteContent;
