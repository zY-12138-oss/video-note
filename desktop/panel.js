const $=id=>document.getElementById(id);
const send=window.controls.send;
let active=false, marked=false;
window.controls.listen(state=>{
  active=state.active;
  $("status").textContent=state.status;
  $("toggle").textContent=state.label;
  for(const id of ["toggle","shot","stop","memo"]) $(id).disabled=!state[id];
  $("save").disabled=!state.memo;
  const log=$("lines");
  if(log.textContent!==state.lines){
    log.textContent=state.lines;
    log.scrollTop=log.scrollHeight;
  }
});
$("opacity").oninput=e=>document.body.style.backgroundColor="rgba(15,27,41,"+(1-e.target.value/100)+")";
$("close").onclick=()=>window.close();
$("toggle").onclick=()=>send(active?"pause":"resume");
for(const id of ["shot","stop","show"]) $(id).onclick=()=>send(id);
$("memo").oninput=()=>{
  if(!marked && $("memo").value.trim()) send("mark");
  marked=!!$("memo").value.trim();
};
$("memo").onkeydown=e=>{
  if(e.ctrlKey && e.key==="Enter"){e.preventDefault();$("save").click();}
};
$("save").onclick=()=>{
  const text=$("memo").value.trim();
  if(!text) return;
  send("memo:"+$("kind").value+":"+btoa(String.fromCharCode(...new TextEncoder().encode(text))));
  $("memo").value="";
  marked=false;
};
