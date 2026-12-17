// Validate the decoded QRC before the plugin selects one candidate to save.
function ssQQMatches(meta,text){
    if(typeof text!=='string'||text.length>1048576)return false;
    function key(s){return String(s||'').trim().replace(/\s+/g,' ').toLowerCase();}
    const titles=text.match(/^\[ti:[^\]\r\n]*\]/gmi)||[];
    const artists=text.match(/^\[ar:[^\]\r\n]*\]/gmi)||[];
    return !!(titles.length&&artists.length&&key(meta.title)&&key(meta.artist)&&
        titles.every(t=>key(t.slice(4,-1))===key(meta.title))&&
        artists.every(a=>key(a.slice(4,-1))===key(meta.artist))&&
        /<\d+:\d+[^>]*>[^<\r\n]+<\d+:\d+[^>]*>[^<\r\n]+/.test(text));
}
