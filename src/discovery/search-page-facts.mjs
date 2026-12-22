const integer=v=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:typeof v==='string'&&/^\d{1,16}$/.test(v)?v:null;
export function observedSearchFacts(requestUrl,pageUrl,data){
 let u,page;try{u=new URL(requestUrl);page=new URL(pageUrl);}catch{return null;}
 if(u.hostname!=='www.douyin.com'||!u.pathname.includes('/search/'))return null;
 const flag=data?.has_more??data?.data?.has_more;
 return {pageType:page.searchParams.get('type')==='video'?'video':'other',requestCursor:integer(u.searchParams.get('cursor')??u.searchParams.get('offset')),responseCursor:integer(data?.cursor??data?.data?.cursor),hasMore:flag===true||flag===1?true:flag===false||flag===0?false:null};
}
export function observedRangeStop(responses){
 const last=responses.filter(r=>r.works>0&&r.facts?.pageType==='video').at(-1);
 return last?.facts?.hasMore===false?'observed_video_range_end':'pagination_not_confirmed';
}
