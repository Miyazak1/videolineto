import {selectCompleteDouyinDescription} from '../../src/discovery/douyin-description.mjs';

export async function readDouyinNoteDescription(page, expectedTitle) {
  if (typeof expectedTitle !== 'string' || !expectedTitle.trim() || expectedTitle.length > 10000) throw new TypeError('full response title required');
  await page.locator('[data-e2e="note-detail"]').waitFor({timeout:10000});
  const prefix=expectedTitle.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D]/gu,'').trim().slice(0,8);
  if (!prefix) return {text:null,binding:null,candidates:[],reason:'no_text_anchor'};
  const anchor=page.getByText(prefix,{exact:false}).filter({visible:true}).first();
  await anchor.waitFor({timeout:10000});
  const expand=page.getByText('展开',{exact:true}).filter({visible:true});
  await expand.first().waitFor({timeout:5000}).catch(()=>{});
  const expandCount=await expand.count(); let expanded=false;
  if(expandCount===1){await expand.click();expanded=true;}
  const collapseControlVisible=await page.getByText('收起',{exact:true}).filter({visible:true}).count()===1;
  const candidates=await anchor.evaluate(e=>{
    const rows=[];for(let level=0;e&&level<8;level++,e=e.parentElement){
      const clone=e.cloneNode(true);for(const img of clone.querySelectorAll('img'))img.replaceWith(document.createTextNode(img.getAttribute('alt')??''));
      const text=clone.textContent?.trim()??'';if(text.length>10000)break;
      rows.push({level,tag:e.tagName,text,visibleHeight:e.getBoundingClientRect().height,lineClamp:getComputedStyle(e).webkitLineClamp});
    }return rows;
  });
  const match=selectCompleteDouyinDescription(candidates,expectedTitle,{collapseControlVisible});
  return {text:match?.text??null,candidates,binding:match?{method:'note_description_ancestor_with_image_alt',
    level:match.level,tag:match.tag,expandedByObservedControl:expanded,collapseControlVisible,
    visibleHeight:match.visibleHeight,lineClamp:match.lineClamp,removedObservedCollapseControl:match.removedObservedCollapseControl}:null,
    expandCount,reason:match?null:'complete_description_not_bound'};
}
