const cursor=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?String(v):typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v)?v:null;
export function profilePageChain(pages,{limit=100}={}){
 const byCursor=new Map();let duplicates=0,invalid=0;for(const p of pages??[]){const k=cursor(p.requestCursor);if(k===null||!Array.isArray(p.workIds)){invalid++;continue;}if(byCursor.has(k)){duplicates++;continue;}byCursor.set(k,p);}
 const ordered=[],seen=new Set();let next='0',cycle=false;while(ordered.length<limit&&byCursor.has(next)){if(seen.has(next)){cycle=true;break;}seen.add(next);const p=byCursor.get(next);ordered.push(p);if(p.hasMore===false){next=null;break;}const n=cursor(p.nextCursor);if(n===null)break;next=n;}
 return{pages:ordered,workIds:[...new Set(ordered.flatMap(p=>p.workIds))],count:ordered.length,last:ordered.at(-1)??null,nextCursor:next,cycle,duplicates,invalid,orphanPages:byCursor.size-ordered.length,fullAccountCoverageVerified:false};
}
export function bindGoalRequest(url,tag,{contentKeyword}={}){
 if(!tag?.row||!['profile','content_search','metric_audit','content'].includes(tag.mode))return null;
 let u;try{u=new URL(url);if(u.protocol!=='https:'||u.hostname!=='www.douyin.com')return null;}catch{return null;}
 const row=tag.row,frame=tag.frameUrl?.split('?')[0].split('#')[0];
 if(tag.mode==='profile'&&frame===row.sourceUrl){if(u.pathname.includes('/user/profile/'))return{kind:'profile',sourcePath:u.pathname};if(u.pathname.endsWith('/aweme/post/')&&u.searchParams.get('sec_user_id')===row.creatorId&&cursor(u.searchParams.get('max_cursor'))!==null)return{kind:'post',sourcePath:u.pathname,requestCursor:u.searchParams.get('max_cursor')};}
 if(tag.mode==='content_search'&&frame===row.sourceUrl&&u.pathname.endsWith('/home/search/item/')&&typeof contentKeyword==='string'&&[...u.searchParams.values()].includes(contentKeyword))return{kind:'content_search',sourcePath:u.pathname};
 if(['metric_audit','content'].includes(tag.mode)&&/^\d{10,30}$/.test(tag.detailId??'')&&u.pathname.endsWith('/aweme/detail/')&&u.searchParams.get('aweme_id')===tag.detailId)return{kind:'detail',sourcePath:u.pathname,workId:tag.detailId};
 return null;
}
