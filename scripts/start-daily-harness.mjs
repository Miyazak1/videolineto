import {spawn} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {readDeepSeekEnv} from './lib/deepseek-env.mjs';
const key=await readDeepSeekEnv(fileURLToPath(new URL('../.env',import.meta.url)));
const env={...process.env,DEEPSEEK_API_KEY:key};delete env.ELECTRON_RUN_AS_NODE;
// Launch the installed desktop app with its ordinary home and userData. No
// copied app, substitute host, profile migration, or persisted credential.
const child=spawn('E:/DSH/DeepSeek Harness.exe',[],{env,detached:true,windowsHide:false,stdio:'ignore'});
await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});child.unref();
console.log('已打开日常 DeepSeek Harness；模型密钥从本项目 .env 读取。');
