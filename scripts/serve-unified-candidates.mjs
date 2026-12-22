import fs from'node:fs/promises';import path from'node:path';import http from'node:http';
const root=process.argv[2];if(!path.isAbsolute(root??''))throw Error('absolute stage root required');
const assets=new Map();for(const[route,file,type]of[
 ['/','results/preview.html','text/html'],['/report.json','results/report.json','application/json'],['/human-review-template.json','results/human-review-template.json','application/json'],
 ['/holdout/results/preview.html','holdout/results/preview.html','text/html'],['/holdout/results/report.json','holdout/results/report.json','application/json'],['/holdout/results/human-review-template.json','holdout/results/human-review-template.json','application/json']
])assets.set(route,{body:await fs.readFile(path.join(root,file)),type});
const server=http.createServer((req,res)=>{const send=(status,body='',type='text/plain')=>{res.writeHead(status,{'content-type':type+'; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"});res.end(req.method==='HEAD'?undefined:body);};
 const origin='http://127.0.0.1:'+server.address().port;if(req.headers.host!==new URL(origin).host||req.headers.origin&&req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site')return send(403,'Loopback preview only');
 if(!['GET','HEAD'].includes(req.method))return send(405,'Read only');const asset=assets.get(req.url);if(!asset)return send(404,'Not found');send(200,asset.body,asset.type);
});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const info={url:'http://127.0.0.1:'+server.address().port,root,readOnly:true,startedAt:new Date().toISOString()};await fs.writeFile(path.join(root,'server.json'),JSON.stringify(info,null,2));console.log(JSON.stringify(info));
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>server.close());
