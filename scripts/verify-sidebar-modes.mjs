import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {parseOptions} from './lib/isolation.mjs';
const o=parseOptions(process.argv.slice(2),['--out-dir']);if(!path.isAbsolute(o['--out-dir']??''))throw Error('absolute output required');const out=o['--out-dir'];await fs.mkdir(out,{recursive:false});
const require=createRequire(import.meta.url),esbuild=require('E:/DEEPSEEKHARNESS/node_modules/.pnpm/esbuild@0.28.1/node_modules/esbuild/lib/main.js'),{chromium}=require('E:/DEEPSEEKHARNESS/node_modules/.pnpm/playwright@1.61.1/node_modules/playwright');
const b=await esbuild.build({stdin:{contents:`import React from'react';import{createRoot}from'react-dom/client';import{Panel}from'./src/search-sidebar-client.jsx';import css from'./src/search-sidebar.css';document.head.append(Object.assign(document.createElement('style'),{textContent:css}));const tab={visible:true,navigation:{params:{}}};createRoot(document.getElementById('root')).render(React.createElement(Panel,{sessionId:'synthetic-chat',useTabInfo:()=>({tab}),api:(c,i)=>window.fixtureCommand(c,i),openSource:()=>{}}));`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,format:'iife',platform:'browser',write:false,loader:{'.css':'text'},alias:{react:'E:/DEEPSEEKHARNESS/node_modules/.pnpm/react@18.3.1/node_modules/react','react-dom/client':'E:/DEEPSEEKHARNESS/node_modules/.pnpm/react-dom@18.3.1_react@18.3.1/node_modules/react-dom/client.js'},define:{'process.env.NODE_ENV':'"production"'}});
await fs.writeFile(path.join(out,'component.js'),b.outputFiles[0].text);const browser=await chromium.launch({channel:'msedge',headless:true}),checks=[],errors=[],calls=[];
try{
 const context=await browser.newContext({viewport:{width:800,height:1100}});await context.route('**/*',r=>r.abort());
 for(const mode of ['durable','legacy']){
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.exposeFunction('fixtureCommand',async(c,i)=>{calls.push({mode,c,i});if(c==='durable-list')return {enabled:mode==='durable',goals:[]};if(mode==='durable')throw Error('旧授权缺失（合成）');return {tasks:[],task:null,keywords:[],topics:[],manual:null,result:null};});
  await page.setContent('<meta charset="utf-8"><div id="root"></div>');await page.addScriptTag({content:b.outputFiles[0].text});
  if(mode==='durable'){
   await page.getByRole('heading',{name:'持续目标',exact:true}).waitFor();assert.equal(await page.getByRole('alert').count(),0);assert.equal(await page.getByText('这里将显示本聊天的搜索结果',{exact:true}).count(),0);checks.push('durable mode hides legacy grant error and empty-state instructions');
   await page.getByRole('button',{name:'查看旧版短批次结果'}).click();await page.getByRole('alert').waitFor();assert.match(await page.getByRole('alert').innerText(),/旧授权缺失/);checks.push('legacy entry remains explicitly accessible with its own grant boundary');
   await page.getByRole('button',{name:'收起旧版短批次入口'}).click();assert.equal(await page.getByRole('alert').count(),0);checks.push('returning to durable mode clears unrelated legacy error');
  }else{await page.getByRole('heading',{name:'这里将显示本聊天的搜索结果',exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'持续目标',exact:true}).count(),0);checks.push('legacy-only configuration retains original result entry');}
  await page.screenshot({path:path.join(out,mode+'.png'),fullPage:true});await page.close();
 }
 assert.equal(errors.length,0);checks.push('no component errors');await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify({passed:true,checks,errors,calls,sourceKind:'synthetic',boundary:'isolated component browser, all network blocked; no interaction with pending native consent'},null,2));console.log(JSON.stringify({passed:true,checks:checks.length,out}));
}catch(e){await fs.writeFile(path.join(out,'failure.json'),JSON.stringify({message:e.message,checks,errors,calls},null,2));throw e;}finally{await browser.close();}
