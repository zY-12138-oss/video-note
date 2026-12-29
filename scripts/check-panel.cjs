// Compare only the two test windows. Electron's isAlwaysOnTop alone does not
// establish their relative ordering once another window becomes active.
const {execFileSync}=require("node:child_process");
const assert=require("node:assert/strict");
module.exports=function checkPanel(main,panel){
  assert.ok(panel.isVisible() && !panel.isMinimized(),"悬浮窗不可见");
  assert.ok(panel.isAlwaysOnTop(),"悬浮窗未置顶");
  if(process.platform!=="win32") return;
  const handle=win=>win.getNativeWindowHandle().readUInt32LE(0);
  const script=`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PanelOrder {
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h,int n);
  public static bool Above(IntPtr panel,IntPtr main) {
    if ((GetWindowLongW(panel,-20)&8)==0) return false;
    for(int i=0;i<4096 && main!=IntPtr.Zero;i++) {
      main=GetWindow(main,3);
      if(main==panel) return true;
    }
    return false;
  }
}
'@
if(![PanelOrder]::Above([IntPtr]${handle(panel)},[IntPtr]${handle(main)})){exit 1}
`;
  execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",script],{windowsHide:true,timeout:12000});
  console.log("Windows native panel order passed");
};
