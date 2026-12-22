import fs from 'node:fs/promises';
import path from 'node:path';
import {parseEnv} from 'node:util';

// Import only the provider credential, never all .env entries into the process.
export async function readDeepSeekEnv(file){
 if(!path.isAbsolute(file??''))throw Error('explicit absolute model .env reference required');
 const stat=await fs.stat(file);
 if(!stat.isFile()||stat.size>16384)throw Error('model .env must be a file of at most 16 KiB');
 const source=await fs.readFile(file,'utf8');let parsed;
 try{parsed=parseEnv(source);}catch{throw Error('model .env format is invalid');}
 const key=parsed.DEEPSEEK_API_KEY?.trim();
 if(!key||/\s/.test(key))throw Error('DEEPSEEK_API_KEY in model .env is empty or malformed');
 return key;
}
