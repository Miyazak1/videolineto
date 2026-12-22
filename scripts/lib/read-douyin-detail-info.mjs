import {normalizeDouyinEvidenceText as norm} from '../../src/discovery/douyin-description.mjs';
export async function readDouyinDetailInfo(page,expectedTitle){
 const loc=page.locator('[data-e2e="detail-video-info"]').first();if(!await loc.count())return{rawText:'',text:'',semanticTitleBound:false};
 const snapshot=await loc.evaluate(el=>({rawText:el.innerText,candidates:[...el.querySelectorAll('*')].slice(0,250).map(e=>{const c=e.cloneNode(true);for(const img of c.querySelectorAll('img'))img.replaceWith(document.createTextNode(img.getAttribute('alt')??''));return c.textContent?.trim()??'';}).filter(t=>t&&t.length<=10000)})).catch(()=>({rawText:'',candidates:[]}));
 const bound=typeof expectedTitle==='string'?snapshot.candidates.find(t=>norm(t)===norm(expectedTitle)):null;
 const before=snapshot.rawText.split(/举报|发布时间/)[0],lines=before.split(/\n/).map(t=>t.trim()).filter(Boolean),tail=lines.slice(-4);
 // innerText drops emoji rendered as images. Restore only a complete title
 // independently recovered from this same visible detail container, never by
 // deleting emoji or copying an unbound response title into the DOM evidence.
 const text=bound&&tail.length===4?bound+'\n'+tail.join('\n')+'\n举报':snapshot.rawText;
 return{rawText:snapshot.rawText,text,semanticTitleBound:Boolean(bound)};
}
