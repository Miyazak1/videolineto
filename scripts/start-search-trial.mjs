import fs from 'node:fs/promises';import path from 'node:path';import http from 'node:http';import {randomBytes} from 'node:crypto';
import {validateSearchNeed} from '../src/discovery/search-run.mjs';
import {runDouyinSearchTrial} from './lib/douyin-search-trial.mjs';
import {searchTrialPage} from './lib/search-trial-page.mjs';
const[out,playwrightModule,profile,cohortFile]=process.argv.slice(2);if(![out,playwrightModule,profile].every(p=>path.isAbsolute(p??'')))throw Error('absolute out, playwright module and authorized profile required');
await fs.mkdir(out,{recursive:true});const token=randomBytes(24).toString('hex');let active=false,run=null,controller=null;
const index=path.join(out,'latest.json');try{run=JSON.parse(await fs.readFile(index,'utf8'));if(!run.finishedAt){run.state='interrupted';run.stopReason='process_interrupted_no_automatic_retry';}}catch(e){if(e.code!=='ENOENT')throw e;}
const excludeCreatorIds=cohortFile?JSON.parse(await fs.readFile(cohortFile,'utf8')).samples.map(r=>r.creatorId).filter(Boolean):[];
const save=async r=>{run=structuredClone(r);const raw=JSON.stringify(run,null,2),name=path.join(out,run.scope.runId+'.json');await fs.writeFile(name+'.tmp',raw);await fs.rename(name+'.tmp',name);await fs.writeFile(index+'.tmp',raw);await fs.rename(index+'.tmp',index);};
const server=http.createServer(async(req,res)=>{const send=(code,data,type='application/json')=>{res.writeHead(code,{'content-type':type+'; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'"});res.end(type==='application/json'?JSON.stringify(data):data);};
try{
 if(req.headers.host!==`127.0.0.1:${server.address().port}`)return send(403,{error:'invalid host'});
 if(req.method==='GET'&&req.url==='/')return send(200,searchTrialPage(token),'text/html');
 if(req.method==='GET'&&req.url==='/status')return send(200,{active,run});
 if(req.method==='GET'&&req.url==='/run.json')return send(run?200:404,run??{error:'no run'});
 if(req.method!=='POST'||!['/runs','/cancel'].includes(req.url))return send(404,{error:'not found'});
 if(req.headers['x-trial-token']!==token||req.headers.origin!==`http://${req.headers.host}`||req.headers['content-type']!=='application/json')return send(403,{error:'invalid request origin/token'});
 let body='';for await(const chunk of req){body+=chunk;if(body.length>16000)return send(413,{error:'request too large'});}const value=JSON.parse(body);
 if(req.url==='/cancel'){controller?.abort();return send(200,{stopping:active});}
 if(active)return send(409,{error:'当前已有运行，请等待结束或先停止'});const need=validateSearchNeed(value);
 active=true;controller=new AbortController();const runId='trial_'+Date.now()+'_'+randomBytes(4).toString('hex');
 run=null;runDouyinSearchTrial({need,runId,profile,playwrightModule,excludeCreatorIds,save,signal:controller.signal}).catch(error=>{console.error('trial_failed',error.message);}).finally(()=>{active=false;controller=null;});return send(202,{runId});
}catch(error){send(400,{error:error.message});}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const info={url:`http://127.0.0.1:${server.address().port}`,out,excludeHistoricalCreators:excludeCreatorIds.length};await fs.writeFile(path.join(out,'server.json'),JSON.stringify(info,null,2));console.log(JSON.stringify(info));
for(const event of ['SIGINT','SIGTERM'])process.on(event,()=>{controller?.abort();server.close();});
