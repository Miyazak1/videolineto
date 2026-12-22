import fs from 'node:fs/promises';
import {zstdDecompressSync} from 'node:zlib';

// Harness appends concatenated frames. Some bundled Node releases stop after
// the first frame; treating the header alone as the whole log loses tool events.
export function decodeNativeSession(buffer){
 let offset=0;const chunks=[];while(offset<buffer.length){const result=zstdDecompressSync(buffer.subarray(offset),{info:true}),used=result.engine.bytesWritten;if(!Number.isSafeInteger(used)||used<=0||used>buffer.length-offset)throw Error('native_session_frame_progress_invalid');chunks.push(result.buffer);offset+=used;}
 return Buffer.concat(chunks).toString('utf8').split('\n').filter(s=>s.trim()).map(s=>JSON.parse(s));
}
export async function readNativeSession(file){return decodeNativeSession(await fs.readFile(file));}
