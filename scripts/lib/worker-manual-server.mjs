import http from 'node:http';
import fs from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
const error=code=>Object.assign(Error(code),{code});
export function validateWorkerManualRequest(body){
 const review=body?.command?.startsWith('review-'),keys=review?['goalId','command',...(body.command==='review-start'?['requestId']:body.command==='review-results'?['offset','limit']:[])]:['goalId','command','gateId','event','trace'];
 if(!body||Object.keys(body).some(k=>!keys.includes(k))||!/^target_[a-f0-9]{32}$/.test(body.goalId??'')||!['status','open','native-open','frame','input','continue','cancel','review-start','review-state','review-results','review-stop'].includes(body.command)||body.trace!==undefined&&body.command!=='input')throw error('invalid_manual_request');
 if(body.command==='review-start'&&!/^[A-Za-z0-9_-]{3,150}$/.test(body.requestId??''))throw error('invalid_manual_request');
 if(body.command==='review-results'&&((body.offset!==undefined&&(!Number.isSafeInteger(body.offset)||body.offset<0))||(body.limit!==undefined&&(!Number.isSafeInteger(body.limit)||body.limit<1||body.limit>8))))throw error('invalid_manual_request');return body;
}
// Backend-only capability bridge. Token and input text never enter logs or
// model output. Existing owner-authenticated sidebar is the only UI endpoint.
export async function startWorkerManualServer({ref,workerNonce,execute}){
 const bearer=randomBytes(32).toString('hex');
 const server=http.createServer(async(req,res)=>{try{
  if(req.method!=='POST'||req.url!=='/rpc'||req.headers.origin||req.headers.authorization!=='Bearer '+bearer){res.writeHead(403);res.end();return;}
  const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>8192)throw error('manual_request_too_large');chunks.push(chunk);}const body=JSON.parse(Buffer.concat(chunks).toString());
  validateWorkerManualRequest(body);
  const value=await execute(body);if(body.command==='frame'){res.writeHead(200,{'content-type':'image/png','cache-control':'no-store'});res.end(value);}else{res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({ok:true,value}));}
 }catch(e){res.writeHead(409,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({ok:false,error:{code:e.code??'manual_operation_unavailable'}}));}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const descriptor={version:1,origin:'http://127.0.0.1:'+server.address().port,bearer,workerNonce};try{await fs.writeFile(ref+'.tmp',JSON.stringify(descriptor));await fs.rename(ref+'.tmp',ref);}catch(e){await new Promise(resolve=>server.close(resolve));throw e;}
 return {close:()=>new Promise(resolve=>server.close(resolve))};
}
