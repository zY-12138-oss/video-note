const {contextBridge,ipcRenderer}=require("electron");
contextBridge.exposeInMainWorld("controls",{
  send:cmd=>ipcRenderer.send("panel-command",cmd),
  listen:fn=>ipcRenderer.on("state",(_,state)=>fn(state))
});
