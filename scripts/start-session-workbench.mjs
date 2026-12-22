import {startSessionWorkbench} from './lib/start-session-workbench.mjs';
const [root,pw,profile,ocrConfigFile]=process.argv.slice(2);
if(process.argv.slice(2).length>4)throw Error('unknown startup options');
await startSessionWorkbench({root,pw,profile,ocrConfigFile});
