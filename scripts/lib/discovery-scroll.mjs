// Read actual visible-card ancestors before a normal wheel gesture. A missing
// network response is not proof that the scroll surface has reached its end.
export async function readDiscoveryScroll(page){
 return page.locator('a[href*="/video/"],a[href*="/note/"]').evaluateAll(es=>{
  const visible=es.filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight;}),surfaces=new Map();
  for(const card of visible.slice(0,80))for(let p=card.parentElement;p;p=p.parentElement){const style=getComputedStyle(p);if(!/auto|scroll/.test(style.overflowY)||p.scrollHeight<=p.clientHeight+2)continue;surfaces.set(p,(surfaces.get(p)??0)+1);break;}
  const documentRoot=document.scrollingElement;
  // BODY may report overflow:auto and a scrollHeight while the browser actually
  // scrolls HTML. Its rectangle moves above the viewport but its scrollTop stays
  // zero. Prefer the viewport's actual scrollingElement when it can scroll.
  // A real nested feed owns its own scrolling even when the outer document
  // also scrolls. BODY/HTML are not independent feed containers.
  const nested=[...surfaces.entries()].filter(([el])=>!['BODY','HTML'].includes(el.tagName)).sort((a,b)=>b[1]-a[1]);
  const scroller=nested[0]?.[0]??documentRoot,r=scroller?.getBoundingClientRect(),root=scroller===documentRoot;
  const candidates=[...surfaces.entries()].map(([el,cards])=>({tag:el.tagName,document:el===documentRoot,cards,scrollTop:el.scrollTop,clientHeight:el.clientHeight,scrollHeight:el.scrollHeight,top:el.getBoundingClientRect().top}));
  const left=root?0:Math.max(0,r?.left??0),right=root?innerWidth:Math.min(innerWidth,r?.right??innerWidth),top=root?0:Math.max(0,r?.top??0),bottom=root?innerHeight:Math.min(innerHeight,r?.bottom??innerHeight),height=scroller?.clientHeight??innerHeight,scrollTop=scroller?.scrollTop??0,scrollHeight=scroller?.scrollHeight??height;
  return {kind:root?'document':'visible_card_ancestor',scrollTop,clientHeight:height,scrollHeight,remaining:Math.max(0,scrollHeight-height-scrollTop),visibleCards:visible.length,candidates,bounds:{left,right,top,bottom},point:{x:(left+right)/2,y:Math.max(top+1,Math.min(bottom-40,(top+bottom)/2))}};
 });
}
export async function wheelDiscoverySurface(page,surface){
 const {left,right,top,bottom}=surface.bounds;if(right<=left||bottom<=top||!surface.visibleCards)throw Error('recent_search_scroll_surface_unbound');
 await page.mouse.move(surface.point.x,surface.point.y);await page.mouse.wheel(0,Math.max(300,Math.min(1000,Math.floor(surface.clientHeight*.9))));
}
