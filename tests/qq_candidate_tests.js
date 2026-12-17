const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
test('QQ preflight checks actual lyric recording before ESLyric chooses a file',()=>{
 const c={};vm.createContext(c);
 vm.runInContext(fs.readFileSync(__dirname+'/../scripts/eslyric/qq_candidate.js','utf8'),c);
 const meta={title:'Test',artist:'Singer'},row='[00:01]<00:01>One <00:02>Two<00:03>';
 const valid='[ti:Test]\n[ar:Singer]\n'+row;
 assert.ok(c.ssQQMatches(meta,valid));
 for(const text of [valid.replace('Test','Test (Live)'),valid.replace('Singer','Guest'),valid.replace('Test','Test (54秒片段)'),row,'[ti:Test]\n[ar:Singer]\n[00:01]Plain'])
   assert.equal(c.ssQQMatches(meta,text),false);
});
