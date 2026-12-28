import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
test('title uses acknowledged palette on first paint, even after a missed notification',()=>{
  const fn=read('theme/verdant/ui/chrome.js').split('function ssWebTitle(gr)')[1].split('function drawTitleBar')[0]
  const ctx={ssWebTitleHeight:()=>32,W:1010,COL:{base:1,fsBase:3},ssPalette:mode=>({base:mode==='dark'?2:1,fsBase:3}),
    ssState:{theme:{appearance:'dark'},web_frontend:{visible:true}},drawWindowControls:()=>0,applyCaption(){}}
  vm.runInNewContext('function ssWebTitle(gr)'+fn,ctx)
  const fills=[],paint=()=>ctx.ssWebTitle({FillSolidRect(...a){fills.push(a[4])}})
  paint();ctx.ssState.web_frontend.immersive=true;paint()
  ctx.ssState.theme.appearance='light';ctx.ssState.web_frontend.immersive=false;paint()
  assert.deepEqual(fills,[2,3,1])
})
test('active temporary source survives idle cleanup, staging remains disposable',()=>{
  const guard=read('src/native.cpp').split('void cleanup_temporary_playlists(){')[1].split('if(pm->remove_playlist')[0]
  assert.ok(guard.includes('if(route&&guid==source)continue;'))
})
test('wheel dispatch checks the target again after focus callbacks',()=>{
  const code=read('src/hover_focus.hpp')
  assert.ok(code.includes('MEM_FREE')&&code.lastIndexOf('valid_target(target')>code.indexOf('SetFocus(target)'))
})
test('gain setting is explicit, preserves preamps and is distinct from the equalizer',()=>{
  const bridge=read('src/web_tools.inl')
  assert.ok(bridge.includes('get_core_settings')&&bridge.includes('processing_mode_gain_and_peak'))
  assert.ok(!bridge.includes('m_preamp_')&&read('web/src/ToolDetails.tsx').includes('音量均衡'))
})
