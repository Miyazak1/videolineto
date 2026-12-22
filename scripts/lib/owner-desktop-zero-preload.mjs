import fs from 'node:fs';import path from 'node:path';
import {denyOutboundNetwork} from './outbound-guard.mjs';
if(process.env.MEDIA_ZERO_DESKTOP_ONLY!=='1'||process.env.MEDIA_ZERO_PLATFORM_ONLY!=='1')throw Error('explicit zero desktop environment required');
// Native shell needs its real loopback host connection. Only Node-mode host is
// denied here. The shell wrapper separately blocks external Chromium requests.
if(process.env.ELECTRON_RUN_AS_NODE==='1'){
 const network=denyOutboundNetwork();process.zeroPlatformNetworkSnapshot=()=>network.snapshot();
 fs.writeFileSync(path.join(process.env.MEDIA_ZERO_PLATFORM_ROOT,'reports/desktop-network-guard-'+process.pid+'.json'),JSON.stringify({pid:process.pid,installed:true,policy:network.snapshot().policy}));
 process.on('exit',code=>fs.writeFileSync(path.join(process.env.MEDIA_ZERO_PLATFORM_ROOT,'reports/desktop-host-exit-'+process.pid+'.json'),JSON.stringify({pid:process.pid,bootId:process.env.MEDIA_ZERO_BOOT_ID??null,code,network:network.snapshot(),at:new Date().toISOString()})));
}
