// Drag to reorder. Grab an item by its handle ([data-sort-handle]) and drag it up or down:
// the item follows the finger 1:1, its neighbours slide out of the way, and the list scrolls
// when you drag near the top or bottom. On the handle, the arrow keys move the item too.
//
// Items are the elements with [data-sort="<group>"]; siblings with the same group form a list.
// onMove(group, from, to, item) does the actual reorder (and re-renders).
import {haptic,reduced} from './motion.js';

export function sortable(root,onMove){
  root.addEventListener('pointerdown',e=>{
    const handle=e.target.closest('[data-sort-handle]');
    if(!handle||e.button>0||!root.contains(handle))return;
    const item=handle.closest('[data-sort]');if(!item)return;
    const group=item.dataset.sort;
    const items=[...item.parentElement.children].filter(n=>n.dataset?.sort===group);
    const from=items.indexOf(item);if(items.length<2)return;
    e.preventDefault();
    const scroller=scrollParent(item),startScroll=scroller.scrollTop;
    const rects=items.map(n=>n.getBoundingClientRect());
    const next=rects[from+1]??rects[from-1];
    const gap=from+1<rects.length?next.top-rects[from].bottom:rects[from].top-next.bottom;
    const size=rects[from].height+Math.max(0,gap);
    const startY=e.clientY;let lastY=e.clientY,to=from,frame=0,scrollTimer=0,moved=false;

    try{handle.setPointerCapture(e.pointerId);}catch{}
    item.classList.add('sorting');root.classList.add('is-sorting');
    for(const n of items)if(n!==item)n.style.transition=reduced()?'none':'transform .22s cubic-bezier(.2,.8,.2,1)';
    haptic(6);

    const update=()=>{
      const dy=lastY-startY+(scroller.scrollTop-startScroll);
      if(Math.abs(dy)>3)moved=true;
      item.style.transform=`translateY(${dy}px)`;
      const center=rects[from].top+rects[from].height/2+dy;
      let target=from;
      rects.forEach((r,i)=>{
        const mid=r.top+r.height/2;
        if(i<from&&center<mid)target=Math.min(target,i);
        if(i>from&&center>mid)target=Math.max(target,i);
      });
      if(target!==to){to=target;haptic(4);}
      items.forEach((n,i)=>{
        if(i===from)return;
        const shift=from<to&&i>from&&i<=to?-size:from>to&&i<from&&i>=to?size:0;
        n.style.transform=shift?`translateY(${shift}px)`:'';
      });
    };
    // Scroll while the finger is near the top or bottom edge.
    const edgeScroll=()=>{
      const box=scroller===document.scrollingElement?{top:0,bottom:innerHeight}:scroller.getBoundingClientRect();
      const zone=70,speed=lastY<box.top+zone?-(box.top+zone-lastY)/4:lastY>box.bottom-zone?(lastY-(box.bottom-zone))/4:0;
      if(speed){scroller.scrollTop+=speed;update();}
      scrollTimer=requestAnimationFrame(edgeScroll);
    };
    scrollTimer=requestAnimationFrame(edgeScroll);
    const move=ev=>{lastY=ev.clientY;cancelAnimationFrame(frame);frame=requestAnimationFrame(update);};
    const end=ev=>{
      cancelAnimationFrame(frame);cancelAnimationFrame(scrollTimer);
      handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',end);handle.removeEventListener('pointercancel',end);
      const cancelled=ev.type==='pointercancel';
      for(const n of items){n.style.transition='';n.style.transform='';}
      item.classList.remove('sorting');root.classList.remove('is-sorting');
      if(!cancelled&&to!==from)onMove(group,from,to,item);
      else if(!moved)handle.focus({preventScroll:true});
    };
    handle.addEventListener('pointermove',move);
    handle.addEventListener('pointerup',end);
    handle.addEventListener('pointercancel',end);
  });

  root.addEventListener('keydown',e=>{
    if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;
    const handle=e.target.closest('[data-sort-handle]');if(!handle)return;
    const item=handle.closest('[data-sort]');if(!item)return;
    const group=item.dataset.sort,items=[...item.parentElement.children].filter(n=>n.dataset?.sort===group);
    const from=items.indexOf(item),to=from+(e.key==='ArrowUp'?-1:1);
    e.preventDefault();
    if(to<0||to>=items.length)return;
    onMove(group,from,to,item,{keyboard:true});
  });
}

function scrollParent(el){
  for(let n=el.parentElement;n;n=n.parentElement){
    const o=getComputedStyle(n).overflowY;
    if((o==='auto'||o==='scroll')&&n.scrollHeight>n.clientHeight)return n;
  }
  return document.scrollingElement;
}

export const GRIP='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
