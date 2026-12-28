import {useLayoutEffect,useRef,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {clamp} from './model'

type Origin={anchor:HTMLButtonElement;point?:{x:number;y:number};last?:boolean}
export function ActionMenu({origin,id,label,description,extra='',level='',close,children}:{
  origin:Origin;id:string;label:string;description?:string;extra?:string;level?:string;close:()=>void;children:ReactNode
}){
  const menu=useRef<HTMLDivElement>(null)
  const previous=useRef('')
  useLayoutEffect(()=>{
    const el=menu.current!, {anchor,point,last}=origin
    const buttons=()=>Array.from(el.querySelectorAll<HTMLButtonElement>('button:enabled'))
    const place=()=>{
      if(!anchor.isConnected){close();return}
      const rect=anchor.getBoundingClientRect()
      const group=anchor.closest('.feed .fastLists')
      const x=point?.x ?? (group?group.getBoundingClientRect().left:rect.right-el.offsetWidth)
      const below=(point?.y ?? rect.bottom)+6
      const above=(point?.y ?? rect.top)-el.offsetHeight-6
      const y=below+el.offsetHeight+8<=innerHeight||below<innerHeight-(point?.y??rect.top)?below:above
      el.style.left=clamp(x,8,innerWidth-el.offsetWidth-8)+'px'
      el.style.top=clamp(y,8,innerHeight-el.offsetHeight-8)+'px'
    }
    function focus(i:number){
      const items=buttons()
      if(!items.length)return
      const target=items[(i+items.length)%items.length]
      target.focus({preventScroll:true})
      target.scrollIntoView({block:'nearest',inline:'nearest'})
    }
    function keys(e:KeyboardEvent){
      if(e.isComposing)return
      const at=buttons().indexOf(document.activeElement as HTMLButtonElement)
      if((e.key==='Escape'||e.key==='ArrowLeft')&&level){
        el.querySelector<HTMLButtonElement>('[data-parent]')?.click()
      }else if(e.key==='ArrowRight'&&buttons()[at]?.hasAttribute('data-branch')){
        buttons()[at].click()
      }else if(e.key==='Tab'||e.key==='Escape'){
        if(anchor.isConnected)anchor.focus({preventScroll:true})
        close()
        if(e.key==='Tab')return
      }else if(e.key==='Home')focus(0)
      else if(e.key==='End')focus(-1)
      else if(e.key==='ArrowDown')focus(at+1)
      else if(e.key==='ArrowUp')focus(at-1)
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    function outside(e:Event){
      if(!el.contains(e.target as Node)&&!anchor.contains(e.target as Node))close()
    }
    place()
    const prior=previous.current
    const restore=prior&&!level?buttons().find(b=>b.dataset.branch===prior):null
    previous.current=level
    if(restore)restore.focus({preventScroll:true})
    else focus(level&&buttons().length>1?1:last?-1:0)
    const observer=new ResizeObserver(place)
    observer.observe(el)
    window.addEventListener('keydown',keys,true)
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('focusin',outside,true)
    document.addEventListener('scroll',outside,true)
    window.addEventListener('resize',close)
    window.addEventListener('blur',close)
    return ()=>{
      observer.disconnect()
      window.removeEventListener('keydown',keys,true)
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('focusin',outside,true)
      document.removeEventListener('scroll',outside,true)
      window.removeEventListener('resize',close)
      window.removeEventListener('blur',close)
    }
  },[origin,close,level])
  const content=<div id={id} ref={menu} className={'queueEntryMenu '+extra} role="menu" aria-label={label}
    aria-describedby={description} onContextMenu={e=>e.preventDefault()} onKeyDown={e=>e.stopPropagation()}>{children}</div>
  return typeof document==='undefined'?content:createPortal(content,document.body)
}
