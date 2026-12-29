const {contextBridge,ipcRenderer} = require("electron");
contextBridge.exposeInMainWorld("videoNoteDesktop",{
  pair:()=>ipcRenderer.invoke("tab-pair"),
  extensionFolder:()=>ipcRenderer.invoke("tab-folder"),
  signal:msg=>ipcRenderer.send("tab-signal",msg),
  onTab:fn=>ipcRenderer.on("tab-event",(_,msg)=>fn(msg)),
  open:()=>ipcRenderer.invoke("panel-open"),
  onOpenPanel:fn=>ipcRenderer.on("open-panel",()=>fn()),
  close:()=>ipcRenderer.send("panel-close"),
  update:state=>ipcRenderer.send("panel-state",state),
  listen:(command,closed)=>{
    const receive=(_,cmd)=>command(cmd);
    ipcRenderer.on("panel-command",receive);
    ipcRenderer.once("panel-closed",()=>{
      ipcRenderer.removeListener("panel-command",receive);
      closed();
    });
  }
});
