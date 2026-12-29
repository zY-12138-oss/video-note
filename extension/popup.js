const $=id=>document.getElementById(id);
async function refresh(){
  const {active,error}=await chrome.storage.session.get(["active","error"]);
  $("setup").hidden=!!active;
  $("active").hidden=!active;
  $("error").textContent=error||"";
}
chrome.storage.onChanged.addListener(refresh);
refresh();
$("start").onclick=async()=>{
  const code=$("code").value.trim();
  if(!/^\d{1,5}-[a-f0-9]{32}$/.test(code)) return $("error").textContent="请粘贴完整的配对码。";
  $("start").disabled=true;
  try{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    if(!/^https?:/.test(tab?.url||"")) throw Error("请在普通视频网页上打开此扩展。");
    const result=await chrome.runtime.sendMessage({type:"start",tab:tab.id,code});
    if(result.error) throw Error(result.error);
  }catch(e){$("error").textContent=e.message;}
  finally{$("start").disabled=false;}
};
$("stop").onclick=async()=>{
  try{await chrome.runtime.sendMessage({target:"capture",type:"stop"});}
  catch{
    await chrome.storage.session.set({active:null,error:""});
    await chrome.action.setBadgeText({text:""});
  }
};
