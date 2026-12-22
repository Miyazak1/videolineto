import fs from 'node:fs';import path from 'node:path';
export function readDatabaseReference(ref){
 let value;try{if(!path.isAbsolute(ref)||fs.statSync(ref).size>16384)throw new Error();value=JSON.parse(fs.readFileSync(ref,'utf8'));}catch{throw new Error('explicit bounded database reference unavailable or malformed');}
 if(!value||!['host','database','user','password'].every(k=>typeof value[k]==='string'&&value[k].length>0)||!Number.isInteger(value.port)||value.port<1||value.port>65535)throw new Error('database reference requires explicit nonempty host, database, role, password and port');
 if(!['127.0.0.1','::1','localhost'].includes(value.host)&&(!value.ssl||value.ssl.rejectUnauthorized===false))throw new Error('remote database requires verified TLS');
 return {host:value.host,port:value.port,database:value.database,user:value.user,password:value.password,ssl:value.ssl,connectionTimeoutMillis:5000,max:6};
}
