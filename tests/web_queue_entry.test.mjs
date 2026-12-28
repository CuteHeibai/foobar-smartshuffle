import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { runInThisContext } from 'node:vm'

// Exercise the rendered React controls without a browser, WebView or SDK.
const require = createRequire(new URL('../web/package.json', import.meta.url))
const { createElement } = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { outputFiles } = await require('esbuild').build({
  absWorkingDir:fileURLToPath(new URL('../web/', import.meta.url)),
  stdin:{resolveDir:fileURLToPath(new URL('../web/',import.meta.url)),contents:"export * from './src/library';export * from './src/PlaylistActions';export * from './src/ToolDetails' "}, bundle:true, platform:'node', packages:'external',
  alias:{'player-source':'./src/demo.ts'}, write:false, format:'cjs', jsx:'automatic',
  plugins:[{name:'no-queue-writes',setup(build){
    build.onResolve({filter:/^\.\/queueActions$/},()=>({path:'queue',namespace:'test'}))
    build.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export function enqueue(){ throw Error("render side effect") }'}))
  }}]
})
const bundle = { exports:{} }
runInThisContext('(function(module,require){'+outputFiles[0].text+'\n})')(bundle,require)
const { Rows, QueueEntryMenu, PlaylistShortcuts, PlaylistActions, menuGroups } = bundle.exports
const render = (component,props) => renderToStaticMarkup(createElement(component,props))

test('home keeps creation direct, with guided secondary actions behind a disclosure',()=>{
  const html=render(PlaylistShortcuts,{s:{current:{id:'now'},playlists:[{count:3}]},home:true})
  assert.equal((html.match(/<button /g)||[]).length,2)
  assert.match(html,/新建歌单/)
  assert.match(html,/aria-haspopup="menu"/)
  assert.match(html,/aria-expanded="false"/)
  assert.match(html,/整单待播/)
  assert.match(html,/稍后听/)
  assert.doesNotMatch(html,/role="menuitem"/)
})

test('every song has a visible queue label, including repeated playlist occurrences',()=>{
  const item={id:'test|0',title:'曲目一',artist:'测试'}
  const html=render(Rows,{rows:[item,item],state:{playing:false},likes:new Set()})
  const triggers=[...html.matchAll(/<button[^>]*class="queueTrigger"[^>]*>(.*?)<\/button>/gs)]
  assert.equal(triggers.length,2)
  for(const [button,content] of triggers){
    assert.match(button,/aria-haspopup="menu"/)
    assert.match(button,/aria-expanded="false"/)
    assert.match(content,/待播与更多/)
    assert.match(button,/加入歌单/)
  }
})

test('secondary groups share the same menu as next and tail',()=>{
  const html=render(QueueEntryMenu,{entry:{ids:['a','b','a'],title:'已选 3 首'},state:{priorityCount:4},menuId:'queue-test'})
  assert.match(html,/role="menu"/)
  for(const text of ['下一首播放','加入队尾','已有 4 首','最前','重复','列表顺序','加入歌单','收藏与稍后听','文件与标签'])assert.ok(html.includes(text),text)
  assert.doesNotMatch(html,/歌单与转存/)
  assert.match(html,/aria-haspopup="dialog"[^>]*>.*?加入歌单/s)
})

test('playlist picker exposes creation and moving without another menu',()=>{
  const list={name:'来源',guid:'A',writable:true,count:1}
  const renderDialog=action=>render(PlaylistActions,{s:{playlists:[list]},request:{action,list,tracks:['song'],items:[0]}})
  const picker=renderDialog('copy')
  for(const key of ['新歌单名称','新建并加入','移动到','来源'])assert.ok(picker.includes(key),key)
  const manage=renderDialog('manage')
  for(const key of ['添加文件夹','添加文件','转为文件夹智能歌单'])assert.ok(manage.includes(key),key)
  const smart=render(PlaylistActions,{s:{playlists:[]},request:{action:'manage',list:{...list,automatic:true,writable:false}}})
  assert.match(smart,/更换同步文件夹/)
  assert.doesNotMatch(smart,/添加文件夹/)
})

test('nested commands preserve disabled parents, command ids and searchable group labels',()=>{
  const menu=[{label:'A',disabled:true,children:[{label:'B',children:[{label:'C',command:1}]}]},
    {label:'D',children:[{label:'C',command:2,checked:true}]}]
  const groups=menuGroups(menu,'')
  assert.equal(groups.length,2)
  assert.equal(groups[0].items[0].disabled,true)
  assert.equal(groups[1].items[0].command,2)
  assert.equal(menuGroups(menu,'B')[0].items[0].command,1)
  assert.equal(menuGroups(menu,'D')[0].items[0].checked,true)
  assert.equal(menuGroups(menu,'C').length,2)
  assert.deepEqual(menuGroups(menu,'missing'),[])
})
