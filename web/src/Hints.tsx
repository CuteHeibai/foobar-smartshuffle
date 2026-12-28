import {useEffect} from 'react'
import {clamp} from './model'

// One visual hint for the whole player, including rows recycled during scrolling.
// The control itself supplies its accessible name and keyboard instructions.
export function Hints(){
  useEffect(()=>{
    const tip=document.createElement('div')
    tip.className='controlHint'
    tip.setAttribute('aria-hidden','true')
    let timer=0, target:HTMLElement|undefined
    function hide(){
      clearTimeout(timer)
      target=undefined
      tip.remove()
    }
    function show(e:Event){
      const node=e.target instanceof Element?e.target.closest<HTMLElement>('[data-tip]'):null
      if(node!==target)hide()
      if(!node||node===target||node.matches(':disabled,[aria-expanded=true]'))return
      const keyboard=e.type==='focusin'
      if(keyboard&&!node.matches(':focus-visible'))return
      if(e instanceof PointerEvent&&e.pointerType==='touch')return
      target=node
      timer=window.setTimeout(()=>{
        if(!node.isConnected||!node.dataset.tip||!node.matches(keyboard?':focus-visible':':hover')||
          node.matches(':disabled,[aria-expanded=true]')||!node.getClientRects().length)return hide()
        tip.textContent=node.dataset.tip
        document.body.append(tip)
        const rect=node.getBoundingClientRect()
        const x=(rect.left+rect.right-tip.offsetWidth)/2
        const y=rect.top>tip.offsetHeight+12?rect.top-tip.offsetHeight-7:rect.bottom+7
        tip.style.left=clamp(x,6,innerWidth-tip.offsetWidth-6)+'px'
        tip.style.top=clamp(y,6,innerHeight-tip.offsetHeight-6)+'px'
        timer=window.setTimeout(hide,3200)
      },keyboard?180:540)
    }
    function leave(e:PointerEvent){
      if(target&&(!(e.relatedTarget instanceof Node)||!target.contains(e.relatedTarget)))hide()
    }
    const dismiss=['pointerdown','keydown','scroll','resize','blur','focusout']
    document.addEventListener('pointerover',show)
    document.addEventListener('pointerout',leave)
    document.addEventListener('focusin',show)
    for(const event of dismiss)window.addEventListener(event,hide,true)
    return ()=>{
      hide()
      document.removeEventListener('pointerover',show)
      document.removeEventListener('pointerout',leave)
      document.removeEventListener('focusin',show)
      for(const event of dismiss)window.removeEventListener(event,hide,true)
    }
  },[])
  return null
}
