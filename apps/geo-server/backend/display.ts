import { spawn } from 'node:child_process';
import type { Server } from 'node:http';
import { authorized } from '../../../packages/shared/config.js';

// An authenticated, one-connection inetd session. No VNC listening socket (even on localhost).
export function serveDisplay(server:Server, token:string, profiles:{
  liveIdentity(profile:string):object | undefined; endLive(profile:string):void;
}) {
  let active = false;
  server.on('connect',(req,socket,head)=>{
    socket.on('error',()=>socket.destroy());
    const profile = req.headers['x-live-profile'];
    const lease = typeof profile==='string' ? profiles.liveIdentity(profile) : undefined;
    if (req.url!=='display:5900' || head.length || active || !authorized(req.headers.authorization,token)
        || typeof profile!=='string' || !/^[a-f0-9]{64}$/.test(profile) || !lease) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const current = () => profiles.liveIdentity(profile)===lease;
    const finish = () => { if (current()) profiles.endLive(profile); };
    active = true;
    socket.pause();
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n', error=>{
      if (error || socket.destroyed) { active=false; socket.destroy(); finish(); return; }
      // Only the display is inherited. The worker token and browser environment stay private.
      const child=spawn('x11vnc',['-inetd','-nopw','-quiet','-nolookup','-noxdamage','-nosel','-noclipboard',
        '-display',process.env.DISPLAY!],{
        env:{DISPLAY:process.env.DISPLAY,PATH:process.env.PATH,HOME:process.env.HOME},
        stdio:[socket,socket,'ignore'],
      });
      const guard=setInterval(()=>{ if (!current()) child.kill(); },500);
      guard.unref();
      child.once('close',()=>{
        active=false;
        clearInterval(guard);
        socket.destroy();
        finish();
      });
      child.on('error',()=>socket.destroy());
      socket.once('close',()=>child.kill());
    });
  });
}
