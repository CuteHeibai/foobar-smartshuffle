import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const tools=read('web/src/Tools.tsx')
test('rendered utility tabs, file picker and compact bar have no legacy navigation',async()=>{
  // Render the actual React trees in memory. No browser and no system input.
  const require=createRequire(new URL('../web/package.json',import.meta.url))
  const {build}=require('esbuild')
  const result=await build({
    absWorkingDir:fileURLToPath(new URL('../web/',import.meta.url)),
    platform:'node',format:'cjs',jsx:'automatic',bundle:true,write:false,
    external:['react','react/jsx-runtime','react-dom','react-dom/server'],
    alias:{'player-source':'./src/demo.ts'},
    stdin:{loader:'tsx',resolveDir:fileURLToPath(new URL('../web/',import.meta.url)),contents:`
      import {renderToStaticMarkup as render} from 'react-dom/server'
      import {Tools,MiniBar} from './src/Tools'
      const state={tools:true,current:{id:'sample',title:'示例'},enabled:true,strategy:'round',playing:true}
      export function tab(page,initialMenu){
        return render(<Tools {...{state,page,initialMenu}}/>)
      }
      export const compact=render(<MiniBar state={state}/>)
    `},
  })
  const compiled={exports:{}}
  Function('module','require',result.outputFiles[0].text)(compiled,require)
  const {tab,compact}=compiled.exports
  const primary=tab('常用'),config=tab('设置'),menus=tab('菜单')
  assert.equal((config.match(/class="toolItem"/g)||[]).length,8)
  for(const label of ['智能合集','聆听统计','迷你播放器','稍后听'])assert.ok(primary.includes(label))
  for(const label of ['文件','编辑','视图','播放','音乐库','帮助','新建歌单'])assert.ok(menus.includes(label))
  assert.match(tab('菜单','file'),/class="toolDetail" data-panel="menu:file"/)
  assert.match(tab('设置','settings:desktop_lyrics'),/class="toolDetail" data-panel="settings:desktop_lyrics"/)
  const details=read('web/src/ToolDetails.tsx')
  for(const key of ['experimental_lyrics','opacity','width','reset_position'])assert.ok(details.includes("patch('"+key+"')"),key)
  assert.match(compact,/aria-label="还原窗口"/)
  assert.match(compact,/aria-label="暂停"/)
  assert.doesNotMatch(primary+config+menus+compact,/经典界面|返回旧版/)
})
test('all player tools stay inside the current WebView',()=>{
  assert.doesNotMatch(tools,/show_panel|send\('close'|经典界面/)
  assert.match(tools,/data-panel=/)
  assert.match(tools,/onCancel=/)
  for(const tab of ['appearance','playback','desktop_lyrics','shortcuts','personal','duplicates','advanced','updates']){
    assert.ok(tools.includes('settings:'+tab))
  }
})
test('opening a settings page cannot write settings or pass raw commands through the bridge',()=>{
  const bridge=read('src/web_tools.inl')
  const info=bridge.slice(bridge.indexOf('if(op=="tool_read")'),bridge.indexOf('if(op=="tool_change")'))
  assert.match(info,/outputs/)
  assert.doesNotMatch(info,/update_check|update_install|set_output|dsp_update|open_settings|web_close/)
  assert.doesNotMatch(bridge,/dispatch\(f,|web_close\(|cmd\s*=\s*f;/)
  assert.match(bridge,/start_stats/)
  assert.match(bridge,/start_library_duplicates/)
  assert.match(bridge,/menu_execute/)
})
