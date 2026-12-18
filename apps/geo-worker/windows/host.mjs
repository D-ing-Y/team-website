// Separate browser process. Its only IPC commands are focus and shutdown.
import { adapters, chromePage, startChrome } from '../browser/chrome.mjs';
import { windowsChrome } from '../quark/windows.mjs';
const platform=process.argv[2];
const attach=process.argv[3]==='attach';
if(!process.send || (!attach && (process.env.SSH_CONNECTION || process.env.SESSIONNAME?.toLowerCase()==='services')))
  throw Error('Interactive desktop required');
const server=await startChrome(platform,!attach);
const profile=windowsChrome(process.env,platform).profile;
const current=chromePage(profile,adapters[platform].url);
async function stop(){await server.close();process.exit(0);}
process.once('disconnect',stop);
process.on('message',async cmd=>{
  if(cmd==='close')return stop();
  if(cmd==='focus') {
    try {
      const page=await current();
      if(!page)throw Error();
      await page.bringToFront();
      const cdp=await page.context().newCDPSession(page);
      try {
        const info=await cdp.send('Browser.getWindowForTarget');
        if(info.bounds.windowState==='minimized')await cdp.send('Browser.setWindowBounds',{windowId:info.windowId,bounds:{windowState:'normal'}});
      } finally {await cdp.detach();}
    } catch {process.send({missing:true});}
  }
});
process.send({started:true});
