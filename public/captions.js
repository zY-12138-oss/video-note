const captionKey=s=>s.toLowerCase().replace(/[\s，。！？、,!?]/gu,"");
function sameCaption(a,b){
  a=captionKey(a);
  b=captionKey(b);
  if(a===b) return true;
  const numbers=s=>s.match(/[-+]?\d+(?:\.\d+)?%?/g)?.join();
  if(Math.min(a.length,b.length)<5 || numbers(a)!==numbers(b)) return false;
  const limit=Math.min(3,Math.floor(Math.max(a.length,b.length)*.23));
  if(Math.abs(a.length-b.length)>limit) return false;
  let prev=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    const next=[i];
    for(let j=1;j<=b.length;j++)
      next.push(Math.min(prev[j]+1,next[j-1]+1,prev[j-1]+Number(a[i-1]!==b[j-1])));
    prev=next;
  }
  return prev[b.length]<=limit;
}

// Give a repeated reading priority over a single uncertain frame.
function captionFilter(){
  let last, candidate;
  return (text,score,at,force)=>{
    if(!text || !/[\p{L}\p{N}]/u.test(text) || score<.76) return;
    const near=(entry)=>entry && Math.abs(at-entry.at)<3 && sameCaption(entry.text,text);
    if(near(last) && (captionKey(last.text)===captionKey(text) || score<.97 || last.score<.97)){
      candidate=null;
      last.at=at;
      if(score>last.score && text!==last.text){
        Object.assign(last,{text,score});
        return {replace:true,text};
      }
      last.score=Math.max(score,last.score);
      return;
    }
    const repeated=near(candidate);
    if(!repeated && score<(force ? .83 : .94)){
      candidate={text,score,at};
      return;
    }
    if(repeated && candidate.score>score) ({text,score}=candidate);
    last={text,score,at};
    candidate=null;
    return {text};
  };
}
if(typeof module!=="undefined") module.exports={captionFilter,sameCaption};
