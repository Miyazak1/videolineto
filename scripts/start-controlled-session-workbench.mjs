import {startSessionWorkbench} from './lib/start-session-workbench.mjs';
const [root,pw,profile,ocrConfigFile]=process.argv.slice(2);let injected=false;
await startSessionWorkbench({root,pw,profile,ocrConfigFile,experimentLabel:'独立工作台本地读取硬截止演练，不是自然故障',
 experimentForAttempt:()=>{if(injected)return null;injected=true;return {kind:'delay_first_nonzero_post_read',delayMs:55000};}});
