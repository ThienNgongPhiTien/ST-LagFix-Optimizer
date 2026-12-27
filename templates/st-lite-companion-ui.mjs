// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

export const LITE_UI_MAX_BYTES = 60 * 1024;

/**
 * Escapes HTML special characters for safe interpolation into attributes and text nodes.
 * @param {unknown} raw
 * @returns {string}
 */
function escapeHtml(raw) {
    return String(raw ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const LITE_COMPANION_CSS = [
    ':root,html[data-theme="dark"]{',
    '--lt-bg:#0b111c;--lt-surface:#121a29;--lt-elev:#182336;--lt-border:#24344d;',
    '--lt-text:#edf2f9;--lt-muted:#94a6bf;--lt-accent:#38bdf8;',
    '--lt-ok:#10b981;--lt-warn:#f59e0b;--lt-danger:#ef4444;',
    '--lt-vv-height:100dvh;',
    '}',
    'html[data-theme="light"]{',
    '--lt-bg:#f1f5f9;--lt-surface:#ffffff;--lt-elev:#e8eef6;--lt-border:#cbd5e1;',
    '--lt-text:#0f172a;--lt-muted:#475569;--lt-accent:#0284c7;',
    '--lt-ok:#059669;--lt-warn:#d97706;--lt-danger:#dc2626;',
    '}',
    '*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}',
    'html,body{margin:0;padding:0;height:100%;background:var(--lt-bg);color:var(--lt-text);font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:15px;line-height:1.5;overflow:hidden;}',
    '.lt-app{display:flex;flex-direction:column;height:var(--lt-vv-height,100dvh);width:100%;max-width:100vw;overflow:hidden;background:var(--lt-bg);}',
    '.lt-topbar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:8px;min-height:calc(52px + env(safe-area-inset-top));padding:env(safe-area-inset-top) 8px 0 10px;background:var(--lt-surface);border-bottom:1px solid var(--lt-border);flex-shrink:0;}',
    '.lt-status-dot{width:10px;height:10px;border-radius:50%;flex-shrink:0;background:var(--lt-warn);}',
    '.lt-status-dot[data-state="online"]{background:var(--lt-ok);}',
    '.lt-status-dot[data-state="sleeping"]{background:var(--lt-warn);}',
    '.lt-status-dot[data-state="offline"]{background:var(--lt-danger);}',
    '.lt-avatar{width:32px;height:32px;border-radius:50%;object-fit:cover;background:var(--lt-elev);border:1px solid var(--lt-border);flex-shrink:0;}',
    '.lt-title-wrap{min-width:0;flex:1;display:flex;flex-direction:column;}',
    '.lt-char-name{font-weight:600;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.lt-status-text{font-size:11px;color:var(--lt-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.lt-top-actions{display:flex;align-items:center;gap:2px;flex-shrink:0;}',
    '.lt-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:44px;min-height:44px;padding:0 10px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-elev);color:var(--lt-text);font:inherit;font-size:14px;font-weight:500;cursor:pointer;touch-action:manipulation;text-decoration:none;white-space:nowrap;}',
    '.lt-btn:active{opacity:.82;}',
    '.lt-btn:disabled{opacity:.45;cursor:default;}',
    '.lt-btn-ghost{background:transparent;border-color:transparent;}',
    '.lt-btn-accent{background:var(--lt-accent);border-color:var(--lt-accent);color:#08121f;font-weight:600;}',
    '.lt-btn-danger{background:var(--lt-danger);border-color:var(--lt-danger);color:#fff;font-weight:600;}',
    '.lt-menu{position:fixed;top:calc(54px + env(safe-area-inset-top));right:8px;z-index:40;min-width:220px;padding:6px;background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:12px;box-shadow:0 10px 28px rgba(0,0,0,.38);display:flex;flex-direction:column;gap:4px;}',
    '.lt-menu[hidden]{display:none;}',
    '.lt-menu-item{justify-content:flex-start;width:100%;min-height:44px;padding:0 12px;border:none;background:transparent;text-align:left;}',
    '.lt-menu-item:active{background:var(--lt-elev);}',
    '.lt-banner{padding:8px 12px;font-size:13px;background:var(--lt-elev);border-bottom:1px solid var(--lt-border);color:var(--lt-warn);flex-shrink:0;}',
    '.lt-banner[data-tone="danger"]{color:var(--lt-danger);}',
    '.lt-banner[hidden]{display:none;}',
    '.lt-main{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;padding:10px 10px 14px;display:flex;flex-direction:column;gap:10px;}',
    '.lt-older-btn{align-self:center;min-height:44px;padding:0 16px;font-size:13px;}',
    '.lt-older-btn[hidden]{display:none;}',
    '.lt-feed{display:flex;flex-direction:column;gap:10px;width:100%;max-width:780px;margin:0 auto;}',
    '.lt-empty{text-align:center;color:var(--lt-muted);padding:32px 12px;font-size:14px;}',
    '.lt-msg{background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:14px;padding:10px 12px;max-width:100%;overflow-wrap:anywhere;}',
    '.lt-msg[data-role="user"]{background:var(--lt-elev);border-color:var(--lt-border);}',
    '.lt-msg[data-role="system"]{background:transparent;border-style:dashed;color:var(--lt-muted);font-size:13px;}',
    '.lt-msg-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;font-size:12px;color:var(--lt-muted);}',
    '.lt-msg-name{font-weight:600;color:var(--lt-accent);font-size:13px;}',
    '.lt-msg[data-role="user"] .lt-msg-name{color:var(--lt-text);}',
    '.lt-msg-body{font-size:15px;line-height:1.6;word-break:break-word;}',
    '.lt-msg-body p{margin:0 0 8px;}',
    '.lt-msg-body p:last-child{margin-bottom:0;}',
    '.lt-msg-body img{max-width:100%;height:auto;border-radius:8px;display:block;margin:6px 0;}',
    '.lt-msg-body a{color:var(--lt-accent);text-decoration:underline;}',
    '.lt-msg-body blockquote{margin:6px 0;padding:4px 10px;border-left:3px solid var(--lt-accent);color:var(--lt-muted);}',
    '.lt-msg-body pre{margin:6px 0;padding:8px 10px;background:var(--lt-bg);border:1px solid var(--lt-border);border-radius:8px;overflow-x:auto;font-size:13px;}',
    '.lt-msg-body code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;}',
    '.lt-table-scroll{width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;margin:6px 0;}',
    '.lt-table-scroll table{border-collapse:collapse;width:100%;font-size:13px;}',
    '.lt-table-scroll th,.lt-table-scroll td{border:1px solid var(--lt-border);padding:6px 8px;text-align:left;}',
    '.lt-table-scroll th{background:var(--lt-elev);}',
    '.lt-reasoning{margin-bottom:8px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-bg);padding:6px 10px;font-size:13px;color:var(--lt-muted);}',
    '.lt-reasoning summary{cursor:pointer;font-weight:600;min-height:44px;display:flex;align-items:center;}',
    '.lt-iframe-chip{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0;padding:8px 10px;border:1px dashed var(--lt-border);border-radius:10px;background:var(--lt-bg);font-size:13px;color:var(--lt-muted);}',
    '.lt-ext-img-badge{display:inline-flex;align-items:center;min-height:44px;padding:6px 12px;margin:6px 0;border:1px dashed var(--lt-border);border-radius:10px;background:var(--lt-bg);color:var(--lt-accent);text-decoration:none;font-size:13px;}',
    '.lt-msg-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px;padding-top:8px;border-top:1px solid var(--lt-border);min-height:44px;}',
    '.lt-msg-actions .lt-btn{min-height:44px;padding:0 10px;font-size:13px;}',
    '.lt-swipe-counter{font-size:12px;color:var(--lt-muted);padding:0 4px;}',
    '.lt-edit-box{display:flex;flex-direction:column;gap:8px;margin-top:8px;}',
    '.lt-edit-area{width:100%;min-height:110px;padding:10px;border:1px solid var(--lt-accent);border-radius:10px;background:var(--lt-bg);color:var(--lt-text);font:inherit;font-size:16px;resize:vertical;}',
    '.lt-edit-row{display:flex;gap:8px;justify-content:flex-end;}',
    '.lt-qr-wrap{flex-shrink:0;background:var(--lt-surface);border-top:1px solid var(--lt-border);padding:4px 8px;}',
    '.lt-qr-wrap[hidden]{display:none;}',
    '.lt-qr-head{display:flex;align-items:center;justify-content:space-between;gap:6px;}',
    '.lt-qr-toggle{min-height:44px;padding:0 10px;border:none;background:transparent;color:var(--lt-muted);font:inherit;font-size:12px;cursor:pointer;touch-action:manipulation;}',
    '.lt-qr-strip{display:flex;align-items:center;gap:6px;overflow-x:auto;-webkit-overflow-scrolling:touch;padding:2px 0;}',
    '.lt-qr-strip[hidden]{display:none;}',
    '.lt-chip{flex-shrink:0;min-height:44px;padding:0 12px;border-radius:999px;border:1px solid var(--lt-border);background:var(--lt-elev);color:var(--lt-text);font:inherit;font-size:13px;cursor:pointer;touch-action:manipulation;}',
    '.lt-chip[data-chip="choice"]{border-color:var(--lt-accent);color:var(--lt-accent);}',
    '.lt-composer{flex-shrink:0;display:flex;align-items:flex-end;gap:8px;padding:8px 8px calc(8px + env(safe-area-inset-bottom));background:var(--lt-surface);border-top:1px solid var(--lt-border);}',
    '#lt_input{flex:1;min-width:0;min-height:44px;max-height:140px;padding:10px 12px;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-bg);color:var(--lt-text);font:inherit;font-size:16px;line-height:1.4;resize:none;overflow-y:auto;}',
    '#lt_input:focus{outline:1px solid var(--lt-accent);border-color:var(--lt-accent);}',
    '#lt_send_btn{min-width:52px;min-height:44px;padding:0 14px;flex-shrink:0;}',
    '.lt-backdrop{position:fixed;inset:0;z-index:50;background:rgba(4,8,16,.66);opacity:0;pointer-events:none;transition:opacity 180ms ease;}',
    '.lt-backdrop.is-open{opacity:1;pointer-events:auto;}',
    '.lt-sheet{position:fixed;left:0;right:0;bottom:0;z-index:60;max-height:84dvh;display:flex;flex-direction:column;background:var(--lt-surface);border-top:1px solid var(--lt-border);border-radius:16px 16px 0 0;padding-bottom:env(safe-area-inset-bottom);transform:translate3d(0,100%,0);transition:transform 200ms ease;overscroll-behavior:contain;visibility:hidden;}',
    '.lt-sheet.is-open{transform:translate3d(0,0,0);visibility:visible;}',
    '.lt-sheet-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid var(--lt-border);flex-shrink:0;}',
    '.lt-sheet-title{font-weight:600;font-size:15px;}',
    '.lt-sheet-body{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:10px 12px 16px;overscroll-behavior:contain;}',
    '.lt-search{width:100%;min-height:44px;padding:8px 12px;margin-bottom:10px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-bg);color:var(--lt-text);font:inherit;font-size:16px;}',
    '.lt-tabs{display:flex;gap:6px;margin-bottom:10px;}',
    '.lt-tab{flex:1;min-height:44px;}',
    '.lt-tab.is-active{background:var(--lt-accent);border-color:var(--lt-accent);color:#08121f;font-weight:600;}',
    '.lt-switch-list{display:flex;flex-direction:column;gap:6px;}',
    '.lt-switch-item{display:flex;align-items:center;gap:10px;width:100%;min-height:52px;padding:8px 10px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-elev);color:var(--lt-text);text-align:left;cursor:pointer;touch-action:manipulation;font:inherit;}',
    '.lt-switch-meta{min-width:0;flex:1;display:flex;flex-direction:column;}',
    '.lt-switch-name{font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.lt-switch-sub{font-size:12px;color:var(--lt-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.lt-mvu-group{border:1px solid var(--lt-border);border-radius:10px;margin-bottom:8px;padding:6px 10px;background:var(--lt-bg);}',
    '.lt-mvu-group summary{cursor:pointer;font-weight:600;font-size:14px;min-height:44px;display:flex;align-items:center;}',
    '.lt-mvu-row{display:flex;flex-direction:column;gap:4px;padding:6px 0;border-top:1px solid var(--lt-border);font-size:13px;}',
    '.lt-mvu-row:first-child{border-top:none;}',
    '.lt-mvu-kv{display:flex;justify-content:space-between;gap:8px;}',
    '.lt-mvu-k{color:var(--lt-muted);font-weight:500;}',
    '.lt-mvu-v{color:var(--lt-text);word-break:break-word;text-align:right;}',
    '.lt-mvu-bar{width:100%;height:7px;border-radius:999px;background:var(--lt-elev);overflow:hidden;}',
    '.lt-mvu-fill{height:100%;background:var(--lt-accent);border-radius:999px;}',
    '.lt-pair-box{display:flex;flex-direction:column;gap:10px;}',
    '.lt-pair-help{font-size:13px;color:var(--lt-muted);margin:0;}',
    '.lt-pair-err{font-size:13px;color:var(--lt-danger);min-height:18px;margin:0;}',
    '.lt-pin-input{width:100%;min-height:48px;padding:10px 12px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-bg);color:var(--lt-text);font:inherit;font-size:16px;letter-spacing:2px;}',
    '@media (prefers-reduced-motion:reduce){*{transition-duration:.01ms!important;animation-duration:.01ms!important;scroll-behavior:auto!important;}}',
].join('');

const LITE_CLIENT_SCRIPT = `'use strict';
(function(){
var API='/api/plugins/st-lagfix-server';
var THEME_KEY='st_lite_theme';
var EXT_IMG_KEY='st_lite_hide_ext_img';
var DRAFT_PREFIX='st_lite_draft:';
var ALLOWED_TAGS={p:1,div:1,br:1,hr:1,blockquote:1,pre:1,code:1,h1:1,h2:1,h3:1,h4:1,h5:1,h6:1,ul:1,ol:1,li:1,dl:1,dt:1,dd:1,section:1,article:1,header:1,footer:1,aside:1,figure:1,figcaption:1,details:1,summary:1,span:1,strong:1,b:1,em:1,i:1,u:1,s:1,del:1,ins:1,mark:1,small:1,sub:1,sup:1,q:1,abbr:1,cite:1,kbd:1,samp:1,var:1,time:1,ruby:1,rt:1,rp:1,wbr:1,table:1,thead:1,tbody:1,tfoot:1,tr:1,th:1,td:1,caption:1,colgroup:1,col:1,a:1,img:1};
var DROP_SUBTREE={script:1,style:1,iframe:1,frame:1,frameset:1,object:1,embed:1,applet:1,svg:1,math:1,noscript:1,template:1,head:1,title:1,meta:1,link:1,base:1,form:1,input:1,button:1,select:1,option:1,textarea:1,audio:1,video:1,source:1,canvas:1,portal:1};
var SAFE_CSS_PROPS={color:1,'background-color':1,'font-weight':1,'font-style':1,'text-decoration':1,'text-align':1,'font-size':1,'line-height':1,opacity:1,'border-color':1,'border-radius':1,padding:1,margin:1,'max-width':1,display:1};
var SAFE_DISPLAY={inline:1,block:1,'inline-block':1,flex:1,grid:1,none:1};
var LOCAL_IMG_PREFIXES=[API+'/img-proxy',API+'/lite-media','/thumbnail','/characters/','/user/images/','/User%20Avatars/','/User Avatars/','/backgrounds/','/img/'];

var state={
    csrfToken:'',
    pairToken:'',
    pinRequired:false,
    needsPairing:false,
    probingAuth:false,
    hiddenAt:0,
    sending:false,
    es:null,
    connectedOnce:false,
    hostOnline:false,
    chatId:'',
    charId:null,
    charName:'ST-LagFix Lite',
    charAvatar:'',
    hasOlder:false,
    oldestId:0,
    loadingOlder:false,
    isGenerating:false,
    messages:[],
    deltaSeq:{},
    mvu:null,
    quickReplies:[],
    choices:[],
    chars:[],
    chats:[],
    switchTab:'chars',
    activeSheet:'',
    editingId:null,
    deleteConfirmId:null,
    isComposing:false,
    draftTimer:null,
    vvRaf:false,
    reqSeq:0,
    hideExtImg:false,
    qrCollapsed:false,
    theme:'dark'
};

function hasOwn(o,k){return Object.prototype.hasOwnProperty.call(o,k);}
function isBlockedKey(k){return k==='__proto__'||k==='constructor'||k==='prototype';}
function $(id){return document.getElementById(id);}
function sa(n,k,v){n.setAttribute(k,v);}
function on(n,t,f){if(n)n.addEventListener(t,f);}
function el(tag,cls,txt){
    var n=document.createElement(tag);
    if(cls)n.className=cls;
    if(txt!==undefined&&txt!==null)n.textContent=String(txt);
    return n;
}
function lsGet(k){try{return localStorage.getItem(k);}catch(_){return null;}}
function lsSet(k,v){try{localStorage.setItem(k,v);}catch(_){}}
function lsDel(k){try{localStorage.removeItem(k);}catch(_){}}
function nextReqId(){state.reqSeq+=1;return 'r'+state.reqSeq+'_'+Date.now().toString(36);}
function stripCtrl(s){
    var out='';
    var str=String(s||'');
    for(var i=0;i<str.length;i++){
        var c=str.charCodeAt(i);
        if(c>31&&c!==127)out+=str[i];
    }
    return out.trim();
}
function isLocalImgSrc(url){
    for(var i=0;i<LOCAL_IMG_PREFIXES.length;i++){
        if(url.indexOf(LOCAL_IMG_PREFIXES[i])===0)return true;
    }
    return false;
}
function sanitizeHref(raw){
    var u=stripCtrl(raw);
    if(!u)return '';
    if(u[0]==='#')return u;
    if(u[0]==='/'&&u[1]!=='/'&&u[1]!=='\\\\')return u;
    if(/^https?:\\/\\/[^\\s<>]+$/i.test(u))return u;
    if(/^mailto:[^\\s<>]+$/i.test(u))return u;
    return '';
}
function sanitizeImgSrc(raw){
    var u=stripCtrl(raw);
    if(!u)return {ok:false,url:'',external:false};
    if(isLocalImgSrc(u))return {ok:true,url:u,external:false};
    if(/^data:image\\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+\\/=\\s]+$/i.test(u)){
        return {ok:true,url:u,external:false};
    }
    if(/^https?:\\/\\/[^\\s<>]+$/i.test(u))return {ok:true,url:u,external:true};
    return {ok:false,url:'',external:false};
}
function sanitizeStyle(raw){
    var parts=String(raw||'').split(';');
    var kept=[];
    for(var i=0;i<parts.length;i++){
        var decl=parts[i];
        var colon=decl.indexOf(':');
        if(colon===-1)continue;
        var prop=decl.slice(0,colon).trim().toLowerCase();
        var val=decl.slice(colon+1).trim();
        if(!hasOwn(SAFE_CSS_PROPS,prop)||!val)continue;
        if(/expression\\s*\\(|javascript:|vbscript:|data:|url\\s*\\(|@import|behavior\\s*:|-moz-binding|[\\\\{}<>]|\\/\\*/i.test(val))continue;
        if(prop==='display'&&!hasOwn(SAFE_DISPLAY,val.toLowerCase()))continue;
        kept.push(prop+':'+val);
    }
    return kept.join(';');
}
function makeIframeChip(){
    var chip=el('div','lt-iframe-chip');
    chip.appendChild(el('span','','\u229e Khung t\u01b0\u01a1ng t\u00e1c n\u1eb7ng \u2014 m\u1edf tr\u00ean PC ho\u1eb7c ST \u0111\u1ea7y \u0111\u1ee7'));
    var link=el('a','','M\u1edf ST \u0111\u1ea7y \u0111\u1ee7');
    sa(link,'href','/');
    sa(link,'target','_blank');
    sa(link,'rel','noopener noreferrer');
    chip.appendChild(link);
    return chip;
}
function sanitizeNodeList(nodes,outParent,depth,meta){
    if(depth>32)return;
    for(var i=0;i<nodes.length;i++){
        var n=nodes[i];
        if(n.nodeType===3){
            if(n.nodeValue)outParent.appendChild(document.createTextNode(n.nodeValue));
            continue;
        }
        if(n.nodeType!==1)continue;
        var tag=String(n.tagName||'').toLowerCase();
        if(n.getAttribute&&n.getAttribute('data-st-lite-stripped')==='iframe'){
            meta.renderedIframeChip=true;
            outParent.appendChild(makeIframeChip());
            continue;
        }
        if(hasOwn(DROP_SUBTREE,tag))continue;
        if(!hasOwn(ALLOWED_TAGS,tag)){
            sanitizeNodeList(n.childNodes||[],outParent,depth+1,meta);
            continue;
        }
        if(tag==='img'){
            var rawSrc=n.getAttribute('src')||'';
            var check=sanitizeImgSrc(rawSrc);
            if(!check.ok)continue;
            if(check.external&&state.hideExtImg){
                var badge=el('a','lt-ext-img-badge','[\u1ea2nh ngo\u00e0i \u2014 ch\u1ea1m \u0111\u1ec3 m\u1edf]');
                sa(badge,'href',check.url);
                sa(badge,'target','_blank');
                sa(badge,'rel','noopener noreferrer');
                outParent.appendChild(badge);
                continue;
            }
            var img=document.createElement('img');
            sa(img,'src',check.url);
            sa(img,'loading','lazy');
            sa(img,'decoding','async');
            var alt=n.getAttribute('alt');
            if(alt)sa(img,'alt',alt);
            var w=n.getAttribute('width');
            if(w&&/^\\d{1,4}$/.test(w))sa(img,'width',w);
            var h=n.getAttribute('height');
            if(h&&/^\\d{1,4}$/.test(h))sa(img,'height',h);
            outParent.appendChild(img);
            continue;
        }
        var clean=document.createElement(tag);
        var title=n.getAttribute('title');
        if(title)sa(clean,'title',title);
        var dir=n.getAttribute('dir');
        if(dir==='ltr'||dir==='rtl'||dir==='auto')sa(clean,'dir',dir);
        var rawStyle=n.getAttribute('style');
        if(rawStyle){
            var safeCss=sanitizeStyle(rawStyle);
            if(safeCss)sa(clean,'style',safeCss);
        }
        var rawCls=n.getAttribute('class');
        if(rawCls){
            var toks=rawCls.split(/\\s+/);
            var safeToks=[];
            for(var t=0;t<toks.length;t++){
                var tk=toks[t];
                if(tk&&/^[a-zA-Z0-9_-]{1,40}$/.test(tk)&&tk.indexOf('lt-')!==0)safeToks.push(tk);
            }
            if(safeToks.length)sa(clean,'class',safeToks.join(' '));
        }
        if(tag==='a'){
            var safeHref=sanitizeHref(n.getAttribute('href')||'');
            if(safeHref){
                sa(clean,'href',safeHref);
                if(safeHref[0]!=='#'){
                    sa(clean,'target','_blank');
                    sa(clean,'rel','noopener noreferrer');
                }
            }
        }else if(tag==='td'||tag==='th'){
            var cs=parseInt(n.getAttribute('colspan')||'',10);
            if(cs>=1&&cs<=20)sa(clean,'colspan',String(cs));
            var rs=parseInt(n.getAttribute('rowspan')||'',10);
            if(rs>=1&&rs<=20)sa(clean,'rowspan',String(rs));
        }else if(tag==='details'){
            if(n.hasAttribute&&n.hasAttribute('open'))sa(clean,'open','');
        }else if(tag==='ol'){
            var st=parseInt(n.getAttribute('start')||'',10);
            if(isFinite(st))sa(clean,'start',String(st));
        }
        sanitizeNodeList(n.childNodes||[],clean,depth+1,meta);
        if(tag==='table'){
            var wrap=el('div','lt-table-scroll');
            wrap.appendChild(clean);
            outParent.appendChild(wrap);
        }else{
            outParent.appendChild(clean);
        }
    }
}
function renderSanitizedHtml(target,html,strippedCount){
    target.replaceChildren();
    var frag=document.createDocumentFragment();
    var meta={renderedIframeChip:false};
    if(html){
        var doc=new DOMParser().parseFromString(String(html),'text/html');
        if(doc&&doc.body){
            sanitizeNodeList(doc.body.childNodes||[],frag,0,meta);
        }
    }
    if(strippedCount>0&&!meta.renderedIframeChip){
        frag.appendChild(makeIframeChip());
    }
    target.appendChild(frag);
}

function applyTheme(theme){
    var next=theme==='light'?'light':'dark';
    state.theme=next;
    document.documentElement.dataset.theme=next;
    lsSet(THEME_KEY,next);
    var btn=$('lt_toggle_theme');
    if(btn)btn.textContent=next==='light'?'Giao di\u1ec7n: S\u00e1ng (chuy\u1ec3n T\u1ed1i)':'Giao di\u1ec7n: T\u1ed1i (chuy\u1ec3n S\u00e1ng)';
}
function applyExtImgPref(hide){
    state.hideExtImg=Boolean(hide);
    lsSet(EXT_IMG_KEY,state.hideExtImg?'1':'0');
    var btn=$('lt_toggle_ext_img');
    if(btn)btn.textContent=state.hideExtImg?'\u1ea8n \u1ea3nh ngo\u00e0i: \u0110ang b\u1eadt':'\u1ea8n \u1ea3nh ngo\u00e0i: \u0110ang t\u1eaft';
}

function setHostStatus(mode,message){
    var dot=$('lt_status_dot');
    var txt=$('lt_status_text');
    var banner=$('lt_banner');
    state.hostOnline=mode==='online';
    if(dot)dot.dataset.state=mode;
    if(txt){
        if(mode==='online')txt.textContent='K\u1ebft n\u1ed1i PC';
        else if(mode==='sleeping')txt.textContent='Tab PC \u0111ang ng\u1ee7 n\u1ec1n';
        else txt.textContent='PC ngo\u1ea1i tuy\u1ebfn';
    }
    if(banner){
        if(mode==='online'){
            banner.hidden=true;
            banner.textContent='';
        }else{
            banner.hidden=false;
            banner.dataset.tone=mode==='offline'?'danger':'warn';
            banner.textContent=message||'Tab SillyTavern tr\u00ean PC \u0111ang ngo\u1ea1i tuy\u1ebfn';
        }
    }
}

function closeAllSheets(){
    state.activeSheet='';
    var ids=['lt_mvu_sheet','lt_switch_sheet','lt_pair_sheet'];
    for(var i=0;i<ids.length;i++){
        var s=$(ids[i]);
        if(s)s.classList.remove('is-open');
    }
    var bd=$('lt_backdrop');
    if(bd)bd.classList.remove('is-open');
}
function openSheet(sheetId){
    closeMenu();
    closeAllSheets();
    state.activeSheet=sheetId;
    var s=$(sheetId);
    if(s)s.classList.add('is-open');
    var bd=$('lt_backdrop');
    if(bd)bd.classList.add('is-open');
}
function closeMenu(){
    var m=$('lt_menu');
    if(m)m.hidden=true;
}

function showPairSheet(errMsg){
    state.needsPairing=true;
    var errEl=$('lt_pair_error');
    if(errEl)errEl.textContent=errMsg||'';
    var tokWrap=$('lt_token_wrap');
    if(tokWrap)tokWrap.hidden=Boolean(state.pairToken);
    var pClose=$('lt_pair_close');
    if(pClose)pClose.hidden=true;
    openSheet('lt_pair_sheet');
}

function updateSendButton(){
    var btn=$('lt_send_btn');
    if(!btn)return;
    if(state.isGenerating){
        btn.dataset.mode='stop';
        btn.textContent='D\u1eebng';
        btn.className='lt-btn lt-btn-danger';
    }else{
        btn.dataset.mode='send';
        btn.textContent='G\u1eedi';
        btn.className='lt-btn lt-btn-accent';
    }
}

function updateTopBar(){
    var nameEl=$('lt_char_name');
    if(nameEl)nameEl.textContent=state.charName||'ST-LagFix Lite';
    var av=$('lt_avatar');
    if(av){
        var check=sanitizeImgSrc(state.charAvatar);
        if(check.ok&&!(check.external&&state.hideExtImg)){
            sa(av,'src',check.url);
            av.hidden=false;
        }else{
            av.hidden=true;
        }
    }
    var mvuBtn=$('lt_btn_mvu');
    if(mvuBtn){
        mvuBtn.textContent=state.mvu&&state.mvu.data?'\ud83d\udcca MVU\u2022':'\ud83d\udcca MVU';
    }
}

function renderQrStrip(){
    var wrap=$('lt_qr_wrap');
    var strip=$('lt_qr_strip');
    var toggle=$('lt_qr_toggle');
    if(!wrap||!strip)return;
    strip.replaceChildren();
    var choices=Array.isArray(state.choices)?state.choices:[];
    var qrs=Array.isArray(state.quickReplies)?state.quickReplies:[];
    if(choices.length===0&&qrs.length===0){
        wrap.hidden=true;
        return;
    }
    wrap.hidden=false;
    strip.hidden=state.qrCollapsed;
    if(toggle){
        var count=choices.length+qrs.length;
        toggle.textContent=state.qrCollapsed?('\u25b8 G\u1ee3i \u00fd & QR ('+count+')'):('\u25be G\u1ee3i \u00fd & QR ('+count+')');
    }
    for(var i=0;i<choices.length;i++){
        (function(c){
            var b=el('button','lt-chip',c.label||('L\u1ef1a ch\u1ecdn '+(c.idx+1)));
            b.setAttribute('type','button');
            b.dataset.chip='choice';
            b.addEventListener('click',function(){sendCmd('choice_click',{idx:c.idx,label:c.label});});
            strip.appendChild(b);
        })(choices[i]);
    }
    for(var j=0;j<qrs.length;j++){
        (function(q){
            var b=el('button','lt-chip',q.label||q.title||('QR '+(q.idx+1)));
            b.setAttribute('type','button');
            b.dataset.chip='qr';
            if(q.title)b.setAttribute('title',q.title);
            b.addEventListener('click',function(){sendCmd('qr_click',{idx:q.idx,label:q.label});});
            strip.appendChild(b);
        })(qrs[j]);
    }
}

function buildMessageCard(msg,isLatest){
    var role=msg.isSystem?'system':(msg.isUser?'user':'ai');
    var card=el('article','lt-msg');
    card.dataset.mesId=String(msg.id);
    card.dataset.role=role;

    var head=el('div','lt-msg-head');
    head.appendChild(el('span','lt-msg-name',msg.name||(msg.isUser?'B\u1ea1n':'AI')));
    if(msg.sendDate)head.appendChild(el('span','',msg.sendDate));
    card.appendChild(head);

    if(msg.reasoningHtml){
        var det=el('details','lt-reasoning');
        det.appendChild(el('summary','','Suy lu\u1eadn'));
        var rBody=el('div','lt-reasoning-body');
        renderSanitizedHtml(rBody,msg.reasoningHtml,0);
        det.appendChild(rBody);
        card.appendChild(det);
    }

    var body=el('div','lt-msg-body');
    renderSanitizedHtml(body,msg.html||'',msg.strippedIframes||0);
    card.appendChild(body);

    if(isLatest&&!msg.isSystem){
        if(state.editingId===msg.id){
            var eBox=el('div','lt-edit-box');
            var ta=el('textarea','lt-edit-area');
            ta.value=body.textContent||'';
            eBox.appendChild(ta);
            var eRow=el('div','lt-edit-row');
            var cancelBtn=el('button','lt-btn','H\u1ee7y');
            cancelBtn.setAttribute('type','button');
            cancelBtn.dataset.act='edit-cancel';
            cancelBtn.addEventListener('click',function(){state.editingId=null;renderFeed(false);});
            var saveBtn=el('button','lt-btn lt-btn-accent','L\u01b0u');
            saveBtn.setAttribute('type','button');
            saveBtn.dataset.act='edit-save';
            saveBtn.addEventListener('click',function(){
                var nextText=ta.value;
                state.editingId=null;
                renderFeed(false);
                sendCmd('edit_last',{id:msg.id,text:nextText});
            });
            eRow.appendChild(cancelBtn);
            eRow.appendChild(saveBtn);
            eBox.appendChild(eRow);
            card.appendChild(eBox);
        }else{
            var bar=el('div','lt-msg-actions');
            if(!msg.isUser){
                var prevBtn=el('button','lt-btn','\u25c0');
                prevBtn.setAttribute('type','button');
                prevBtn.setAttribute('aria-label','Swipe tr\u01b0\u1edbc');
                prevBtn.dataset.act='swipe-prev';
                prevBtn.addEventListener('click',function(){sendCmd('swipe',{direction:'left'});});
                bar.appendChild(prevBtn);

                var sCount=Math.max(1,Number(msg.swipeCount)||1);
                var sId=Math.max(0,Number(msg.swipeId)||0);
                bar.appendChild(el('span','lt-swipe-counter',(sId+1)+'/'+sCount));

                var nextBtn=el('button','lt-btn','\u25b6');
                nextBtn.setAttribute('type','button');
                nextBtn.setAttribute('aria-label','Swipe sau');
                nextBtn.dataset.act='swipe-next';
                nextBtn.addEventListener('click',function(){sendCmd('swipe',{direction:'right'});});
                bar.appendChild(nextBtn);

                var regenBtn=el('button','lt-btn','\u21bb T\u1ea1o l\u1ea1i');
                regenBtn.setAttribute('type','button');
                regenBtn.dataset.act='regen';
                regenBtn.addEventListener('click',function(){sendCmd('regenerate',{});});
                bar.appendChild(regenBtn);
            }
            var editBtn=el('button','lt-btn','\u270e S\u1eeda');
            editBtn.setAttribute('type','button');
            editBtn.dataset.act='edit';
            editBtn.addEventListener('click',function(){
                state.editingId=msg.id;
                state.deleteConfirmId=null;
                renderFeed(false);
            });
            bar.appendChild(editBtn);

            var isConfirm=state.deleteConfirmId===msg.id;
            var delBtn=el('button',isConfirm?'lt-btn lt-btn-danger':'lt-btn',isConfirm?'X\u00e1c nh\u1eadn x\u00f3a?':'\ud83d\uddd1 X\u00f3a');
            delBtn.setAttribute('type','button');
            delBtn.dataset.act='delete';
            delBtn.addEventListener('click',function(){
                if(state.deleteConfirmId!==msg.id){
                    state.deleteConfirmId=msg.id;
                    delBtn.textContent='X\u00e1c nh\u1eadn x\u00f3a?';
                    delBtn.className='lt-btn lt-btn-danger';
                    return;
                }
                state.deleteConfirmId=null;
                sendCmd('delete_last',{id:msg.id});
            });
            bar.appendChild(delBtn);
            card.appendChild(bar);
        }
    }
    return card;
}

function renderFeed(scrollToBottom){
    var feed=$('lt_feed');
    var main=$('lt_main');
    var olderBtn=$('lt_load_older');
    if(!feed)return;
    if(olderBtn){
        olderBtn.hidden=!state.hasOlder;
        olderBtn.disabled=state.loadingOlder;
        olderBtn.textContent=state.loadingOlder?'\u0110ang t\u1ea3i...':'\u2191 T\u1ea3i th\u00eam tin c\u0169';
    }
    var nearBottom=scrollToBottom||(main&&(main.scrollHeight-main.scrollTop-main.clientHeight<120));
    feed.replaceChildren();
    if(state.messages.length===0){
        feed.appendChild(el('div','lt-empty','Ch\u01b0a c\u00f3 tin nh\u1eafn trong cu\u1ed9c tr\u00f2 chuy\u1ec7n n\u00e0y.'));
        return;
    }
    var frag=document.createDocumentFragment();
    var lastIdx=state.messages.length-1;
    for(var i=0;i<state.messages.length;i++){
        frag.appendChild(buildMessageCard(state.messages[i],i===lastIdx));
    }
    feed.appendChild(frag);
    if(nearBottom&&main)main.scrollTop=main.scrollHeight;
}

function parseProgress(val){
    if(typeof val==='number'&&isFinite(val)&&val>=0&&val<=100){
        return {pct:val,label:String(val)+'%'};
    }
    if(typeof val==='string'){
        var m=val.trim().match(/^(-?\\d+(?:\\.\\d+)?)\\s*\\/\\s*(\\d+(?:\\.\\d+)?)$/);
        if(m){
            var cur=Number(m[1]);
            var mx=Number(m[2]);
            if(mx>0)return {pct:Math.max(0,Math.min(100,(cur/mx)*100)),label:val.trim()};
        }
    }
    if(val&&typeof val==='object'&&!Array.isArray(val)){
        if(typeof val.current==='number'&&typeof val.max==='number'&&val.max>0){
            return {pct:Math.max(0,Math.min(100,(val.current/val.max)*100)),label:val.current+'/'+val.max};
        }
    }
    return null;
}
function safeKeys(obj){
    if(!obj||typeof obj!=='object')return [];
    var raw=Object.keys(obj);
    var out=[];
    for(var i=0;i<raw.length;i++){
        var k=raw[i];
        if(isBlockedKey(k))continue;
        if(hasOwn(obj,k))out.push(k);
    }
    return out;
}
function isObjArray(arr){
    if(!Array.isArray(arr)||arr.length===0)return false;
    for(var i=0;i<arr.length;i++){
        if(!arr[i]||typeof arr[i]!=='object'||Array.isArray(arr[i]))return false;
    }
    return true;
}
function matchesFilter(key,val,q){
    if(!q)return true;
    if(String(key).toLowerCase().indexOf(q)!==-1)return true;
    if(val===null||val===undefined)return false;
    if(typeof val!=='object')return String(val).toLowerCase().indexOf(q)!==-1;
    if(Array.isArray(val)){
        for(var i=0;i<val.length;i++){
            if(matchesFilter('',val[i],q))return true;
        }
        return false;
    }
    var ks=safeKeys(val);
    for(var j=0;j<ks.length;j++){
        if(matchesFilter(ks[j],val[ks[j]],q))return true;
    }
    return false;
}
function appendMvuNodes(parent,obj,query,depth){
    if(depth>5)return;
    var ks=safeKeys(obj);
    for(var i=0;i<ks.length;i++){
        var k=ks[i];
        var v=obj[k];
        if(!matchesFilter(k,v,query))continue;
        var prog=parseProgress(v);
        if(prog){
            var row=el('div','lt-mvu-row');
            var kv=el('div','lt-mvu-kv');
            kv.appendChild(el('span','lt-mvu-k',k));
            kv.appendChild(el('span','lt-mvu-v',prog.label));
            row.appendChild(kv);
            var bar=el('div','lt-mvu-bar');
            var fill=el('div','lt-mvu-fill');
            fill.style.width=Math.round(prog.pct)+'%';
            bar.appendChild(fill);
            row.appendChild(bar);
            parent.appendChild(row);
            continue;
        }
        if(isObjArray(v)){
            var detA=el('details','lt-mvu-group');
            detA.setAttribute('open','');
            detA.appendChild(el('summary','',k+' ('+v.length+')'));
            var cols=[];
            var colSeen={};
            for(var r=0;r<v.length;r++){
                var rks=safeKeys(v[r]);
                for(var c=0;c<rks.length;c++){
                    if(!hasOwn(colSeen,rks[c])){colSeen[rks[c]]=1;cols.push(rks[c]);}
                }
            }
            var wrap=el('div','lt-table-scroll');
            var tbl=el('table','');
            var thead=el('thead','');
            var htr=el('tr','');
            for(var ci=0;ci<cols.length;ci++)htr.appendChild(el('th','',cols[ci]));
            thead.appendChild(htr);
            tbl.appendChild(thead);
            var tbody=el('tbody','');
            for(var ri=0;ri<v.length;ri++){
                if(query&&!matchesFilter('',v[ri],query))continue;
                var tr=el('tr','');
                for(var cj=0;cj<cols.length;cj++){
                    var cellVal=v[ri][cols[cj]];
                    tr.appendChild(el('td','',cellVal===undefined||cellVal===null?'':String(cellVal)));
                }
                tbody.appendChild(tr);
            }
            tbl.appendChild(tbody);
            wrap.appendChild(tbl);
            detA.appendChild(wrap);
            parent.appendChild(detA);
            continue;
        }
        if(v&&typeof v==='object'&&!Array.isArray(v)){
            var det=el('details','lt-mvu-group');
            det.setAttribute('open','');
            det.appendChild(el('summary','',k));
            appendMvuNodes(det,v,query,depth+1);
            parent.appendChild(det);
            continue;
        }
        var sRow=el('div','lt-mvu-row');
        var sKv=el('div','lt-mvu-kv');
        sKv.appendChild(el('span','lt-mvu-k',k));
        var displayVal=Array.isArray(v)?v.map(function(x){return String(x);}).join(', '):(v===null||v===undefined?'':String(v));
        sKv.appendChild(el('span','lt-mvu-v',displayVal));
        sRow.appendChild(sKv);
        parent.appendChild(sRow);
    }
}
function renderMvuSheet(){
    var body=$('lt_mvu_body');
    if(!body)return;
    body.replaceChildren();
    var data=state.mvu&&state.mvu.data;
    if(!data||typeof data!=='object'){
        body.appendChild(el('div','lt-empty','Ch\u01b0a c\u00f3 d\u1eef li\u1ec7u MVU cho cu\u1ed9c tr\u00f2 chuy\u1ec7n n\u00e0y.'));
        return;
    }
    var searchEl=$('lt_mvu_search');
    var q=String(searchEl?searchEl.value:'').trim().toLowerCase();
    var frag=document.createDocumentFragment();
    appendMvuNodes(frag,data,q,0);
    if(frag.childNodes.length===0){
        body.appendChild(el('div','lt-empty','Kh\u00f4ng t\u00ecm th\u1ea5y ch\u1ec9 s\u1ed1 ph\u00f9 h\u1ee3p.'));
    }else{
        body.appendChild(frag);
    }
}
function safeMergeObj(target,patch,depth){
    if(!target||!patch||typeof target!=='object'||typeof patch!=='object'||depth>5)return;
    var ks=safeKeys(patch);
    for(var i=0;i<ks.length;i++){
        var k=ks[i];
        var v=patch[k];
        if(v&&typeof v==='object'&&!Array.isArray(v)&&target[k]&&typeof target[k]==='object'&&!Array.isArray(target[k])){
            safeMergeObj(target[k],v,depth+1);
        }else{
            target[k]=v;
        }
    }
}

function renderSwitchSheet(){
    var list=$('lt_switch_list');
    var tChars=$('lt_tab_chars');
    var tChats=$('lt_tab_chats');
    if(tChars)tChars.classList.toggle('is-active',state.switchTab==='chars');
    if(tChats)tChats.classList.toggle('is-active',state.switchTab==='chats');
    if(!list)return;
    list.replaceChildren();
    var searchEl=$('lt_switch_search');
    var q=String(searchEl?searchEl.value:'').trim().toLowerCase();
    var frag=document.createDocumentFragment();
    if(state.switchTab==='chars'){
        var items=state.chars||[];
        for(var i=0;i<items.length;i++){
            (function(ch){
                var name=String(ch.name||'');
                var tags=Array.isArray(ch.tags)?ch.tags.join(', '):'';
                if(q&&name.toLowerCase().indexOf(q)===-1&&tags.toLowerCase().indexOf(q)===-1)return;
                var btn=el('button','lt-switch-item');
                btn.setAttribute('type','button');
                var avCheck=sanitizeImgSrc(ch.avatar||'');
                if(avCheck.ok&&!(avCheck.external&&state.hideExtImg)){
                    var img=el('img','lt-avatar');
                    sa(img,'src',avCheck.url);
                    sa(img,'loading','lazy');
                    sa(img,'decoding','async');
                    sa(img,'alt',name);
                    btn.appendChild(img);
                }
                var meta=el('div','lt-switch-meta');
                meta.appendChild(el('span','lt-switch-name',name));
                if(tags)meta.appendChild(el('span','lt-switch-sub',tags));
                btn.appendChild(meta);
                btn.addEventListener('click',function(){
                    closeAllSheets();
                    sendCmd('switch_char',{charId:ch.id});
                });
                frag.appendChild(btn);
            })(items[i]);
        }
    }else{
        var chats=state.chats||[];
        for(var j=0;j<chats.length;j++){
            (function(ct){
                var fn=String(ct.fileName||'');
                var last=String(ct.lastMes||'');
                if(q&&fn.toLowerCase().indexOf(q)===-1&&last.toLowerCase().indexOf(q)===-1)return;
                var btn=el('button','lt-switch-item');
                btn.setAttribute('type','button');
                var meta=el('div','lt-switch-meta');
                meta.appendChild(el('span','lt-switch-name',fn));
                var sub=(ct.mesCount!==undefined?(ct.mesCount+' tin'):'')+(last?(' \u2022 '+last):'');
                if(sub)meta.appendChild(el('span','lt-switch-sub',sub));
                btn.appendChild(meta);
                btn.addEventListener('click',function(){
                    closeAllSheets();
                    sendCmd('switch_chat',{fileName:fn});
                });
                frag.appendChild(btn);
            })(chats[j]);
        }
    }
    if(frag.childNodes.length===0){
        list.appendChild(el('div','lt-empty','Kh\u00f4ng c\u00f3 m\u1ee5c n\u00e0o ph\u00f9 h\u1ee3p.'));
    }else{
        list.appendChild(frag);
    }
}

function getDraftKey(){
    return DRAFT_PREFIX+(state.chatId||'default');
}
function restoreDraft(){
    var inp=$('lt_input');
    if(!inp||state.isComposing)return;
    var saved=lsGet(getDraftKey());
    if(typeof saved==='string'&&saved.length>0&&!inp.value){
        inp.value=saved;
        autoGrowInput();
    }
}
function scheduleDraftSave(){
    if(state.draftTimer)clearTimeout(state.draftTimer);
    state.draftTimer=setTimeout(function(){
        state.draftTimer=null;
        var inp=$('lt_input');
        if(!inp)return;
        if(inp.value)lsSet(getDraftKey(),inp.value);
        else lsDel(getDraftKey());
    },250);
}
function autoGrowInput(){
    var inp=$('lt_input');
    if(!inp)return;
    inp.style.height='auto';
    var h=Math.min(140,Math.max(44,inp.scrollHeight||44));
    inp.style.height=h+'px';
}

function refreshCsrf(){
    return fetch('/csrf-token',{credentials:'same-origin',cache:'no-store'})
        .then(function(r){return r.ok?r.json():{};})
        .then(function(d){
            if(d&&typeof d.token==='string')state.csrfToken=d.token;
            return state.csrfToken;
        })
        .catch(function(){return state.csrfToken;});
}

function sendCmd(type,payload,isRetry){
    var reqId=nextReqId();
    return fetch(API+'/lite-cmd',{
        method:'POST',
        credentials:'same-origin',
        headers:{'Content-Type':'application/json','X-CSRF-Token':state.csrfToken},
        body:JSON.stringify({reqId:reqId,type:type,payload:payload||{}})
    }).then(function(res){
        if(res.status===403&&!isRetry){
            return refreshCsrf().then(function(){return sendCmd(type,payload,true);});
        }
        if(res.status===503){
            setHostStatus('offline','Tab SillyTavern tr\u00ean PC \u0111ang ngo\u1ea1i tuy\u1ebfn');
            return {ok:false,status:503};
        }
        if(res.status===401){
            closeStream();
            showPairSheet('Phi\u00ean \u0111\u00e3 h\u1ebft h\u1ea1n \u2014 qu\u00e9t l\u1ea1i m\u00e3 QR tr\u00ean PC');
            return {ok:false,status:401};
        }
        return {ok:res.ok,status:res.status,reqId:reqId};
    }).catch(function(){
        setHostStatus('offline','M\u1ea5t k\u1ebft n\u1ed1i t\u1edbi m\u00e1y ch\u1ee7 SillyTavern');
        return {ok:false,status:0};
    });
}

function closeStream(){
    if(state.es){
        try{state.es.close();}catch(_){}
        state.es=null;
    }
}

function connectStream(force){
    if(state.needsPairing)return;
    if(state.es){
        if(!force&&state.es.readyState!==2)return;
        closeStream();
    }
    var es=new EventSource(API+'/lite-stream');
    state.es=es;

    es.addEventListener('snapshot',function(ev){
        if(state.es!==es)return;
        var d;
        try{d=JSON.parse(ev.data);}catch(_){return;}
        state.connectedOnce=true;
        var prevChatId=state.chatId;
        var nextChatId=String(d.chatId||'');
        if(prevChatId&&prevChatId!==nextChatId&&!state.isComposing){
            if(state.draftTimer){clearTimeout(state.draftTimer);state.draftTimer=null;}
            var inp=$('lt_input');
            if(inp){
                if(inp.value)lsSet(DRAFT_PREFIX+prevChatId,inp.value);
                else lsDel(DRAFT_PREFIX+prevChatId);
                inp.value=lsGet(DRAFT_PREFIX+nextChatId)||'';
                autoGrowInput();
            }
        }
        state.chatId=nextChatId;
        state.charId=d.charId;
        state.charName=String(d.charName||'ST-LagFix Lite');
        state.charAvatar=String(d.charAvatar||'');
        state.hasOlder=Boolean(d.hasOlder);
        state.oldestId=Number(d.oldestId)||0;
        state.loadingOlder=false;
        state.isGenerating=Boolean(d.isGenerating);
        state.messages=Array.isArray(d.messages)?d.messages.slice(-25):[];
        state.deltaSeq={};
        state.mvu=d.mvu||null;
        state.quickReplies=Array.isArray(d.quickReplies)?d.quickReplies:[];
        state.choices=Array.isArray(d.choices)?d.choices:[];
        state.editingId=null;
        state.deleteConfirmId=null;
        setHostStatus('online');
        updateTopBar();
        updateSendButton();
        renderQrStrip();
        renderFeed(true);
        if(!prevChatId||prevChatId===nextChatId)restoreDraft();
        if(state.activeSheet==='lt_mvu_sheet')renderMvuSheet();
    });

    es.addEventListener('delta',function(ev){
        if(state.es!==es)return;
        var d;
        try{d=JSON.parse(ev.data);}catch(_){return;}
        if(d.chatId&&state.chatId&&d.chatId!==state.chatId)return;
        var mid=d.mesId;
        var midKey=String(mid);
        var prevSeq=hasOwn(state.deltaSeq,midKey)?state.deltaSeq[midKey]:undefined;
        if(typeof d.seq==='number'&&typeof prevSeq==='number'&&d.seq<=prevSeq)return;
        if(typeof d.seq==='number')state.deltaSeq[midKey]=d.seq;

        var target=null;
        for(var i=state.messages.length-1;i>=0;i--){
            if(state.messages[i].id===mid){target=state.messages[i];break;}
        }
        var isNew=!target;
        if(!target){
            target={id:mid,name:state.charName,isUser:false,isSystem:false,sendDate:'',swipeId:0,swipeCount:1,html:'',reasoningHtml:'',strippedIframes:0};
            state.messages.push(target);
        }
        if(typeof d.html==='string')target.html=d.html;
        if(typeof d.reasoningHtml==='string')target.reasoningHtml=d.reasoningHtml;
        state.isGenerating=Boolean(d.isStreaming);
        if(d.mvuPatch&&typeof d.mvuPatch==='object'){
            if(!state.mvu)state.mvu={floorIndex:mid,data:{}};
            if(!state.mvu.data||typeof state.mvu.data!=='object')state.mvu.data={};
            safeMergeObj(state.mvu.data,d.mvuPatch,0);
            if(state.activeSheet==='lt_mvu_sheet')renderMvuSheet();
        }
        updateSendButton();

        var updatedInPlace=false;
        if(!isNew){
            var feed=$('lt_feed');
            var main=$('lt_main');
            var existingCard=null;
            if(feed){
                var cards=feed.children;
                for(var ci=cards.length-1;ci>=0;ci--){
                    if(cards[ci].dataset&&cards[ci].dataset.mesId===midKey){
                        existingCard=cards[ci];
                        break;
                    }
                }
            }
            if(existingCard){
                var nearBottom=main&&(main.scrollHeight-main.scrollTop-main.clientHeight<120);
                var bodyEl=existingCard.querySelector('.lt-msg-body');
                if(typeof d.reasoningHtml==='string'&&d.reasoningHtml){
                    var rBody=existingCard.querySelector('.lt-reasoning-body');
                    if(!rBody){
                        var det=el('details','lt-reasoning');
                        det.appendChild(el('summary','','Suy lu\u1eadn'));
                        rBody=el('div','lt-reasoning-body');
                        det.appendChild(rBody);
                        if(bodyEl)existingCard.insertBefore(det,bodyEl);
                        else existingCard.appendChild(det);
                    }
                    renderSanitizedHtml(rBody,target.reasoningHtml,0);
                }
                if(bodyEl)renderSanitizedHtml(bodyEl,target.html||'',target.strippedIframes||0);
                if(nearBottom&&main)main.scrollTop=main.scrollHeight;
                updatedInPlace=true;
            }
        }
        if(!updatedInPlace)renderFeed(false);
    });

    es.addEventListener('page_resp',function(ev){
        if(state.es!==es)return;
        var d;
        try{d=JSON.parse(ev.data);}catch(_){return;}
        state.loadingOlder=false;
        if(d.chatId&&state.chatId&&d.chatId!==state.chatId)return;
        var older=Array.isArray(d.messages)?d.messages:[];
        var existingIds={};
        for(var i=0;i<state.messages.length;i++)existingIds[String(state.messages[i].id)]=1;
        var prepend=[];
        for(var j=0;j<older.length;j++){
            if(!hasOwn(existingIds,String(older[j].id)))prepend.push(older[j]);
        }
        var main=$('lt_main');
        var prevHeight=main?main.scrollHeight:0;
        state.messages=prepend.concat(state.messages);
        state.hasOlder=Boolean(d.hasOlder);
        if(typeof d.oldestId==='number')state.oldestId=d.oldestId;
        renderFeed(false);
        if(main){
            var diff=main.scrollHeight-prevHeight;
            if(diff>0)main.scrollTop+=diff;
        }
    });

    es.addEventListener('chars_resp',function(ev){
        if(state.es!==es)return;
        var d;
        try{d=JSON.parse(ev.data);}catch(_){return;}
        state.chars=Array.isArray(d.items)?d.items:[];
        if(state.activeSheet==='lt_switch_sheet')renderSwitchSheet();
    });

    es.addEventListener('chats_resp',function(ev){
        if(state.es!==es)return;
        var d;
        try{d=JSON.parse(ev.data);}catch(_){return;}
        state.chats=Array.isArray(d.items)?d.items:[];
        if(state.activeSheet==='lt_switch_sheet')renderSwitchSheet();
    });

    es.addEventListener('cmd_ack',function(ev){
        if(state.es!==es)return;
        var d;
        try{d=JSON.parse(ev.data);}catch(_){return;}
        if(d&&d.ok===false&&d.error){
            var b=$('lt_banner');
            if(b){
                b.hidden=false;
                b.dataset.tone='warn';
                b.textContent=String(d.error);
            }
        }
    });

    es.addEventListener('host_status',function(ev){
        if(state.es!==es)return;
        var d;
        try{d=JSON.parse(ev.data);}catch(_){return;}
        state.connectedOnce=true;
        if(d.online){
            setHostStatus('online');
        }else if(d.reason&&/sleep|hidden|bg/i.test(String(d.reason))){
            setHostStatus('sleeping','Tab PC \u0111ang ng\u1ee7 n\u1ec1n \u2014 s\u1ebd t\u1ef1 n\u1ed1i l\u1ea1i');
        }else{
            setHostStatus('offline','Tab SillyTavern tr\u00ean PC \u0111ang ngo\u1ea1i tuy\u1ebfn');
        }
    });

    es.addEventListener('revoked',function(){
        if(state.es!==es)return;
        closeStream();
        state.pairToken='';
        setHostStatus('offline','Phi\u00ean \u0111\u00e3 b\u1ecb ng\u1eaft t\u1eeb PC \u2014 qu\u00e9t l\u1ea1i m\u00e3 QR');
        showPairSheet('Phi\u00ean \u0111\u00e3 b\u1ecb ng\u1eaft t\u1eeb PC \u2014 qu\u00e9t l\u1ea1i m\u00e3 QR');
    });

    es.addEventListener('error',function(){
        if(state.es!==es)return;
        if((!state.connectedOnce||es.readyState===2)&&!state.needsPairing&&!state.probingAuth){
            state.probingAuth=true;
            sendCmd('ping',{}).then(function(){state.probingAuth=false;},function(){state.probingAuth=false;});
        }else if(state.hostOnline){
            setHostStatus('sleeping','\u0110ang k\u1ebft n\u1ed1i l\u1ea1i v\u1edbi m\u00e1y ch\u1ee7...');
        }
    });
}

function submitPair(pairToken,pin,isRetry){
    var body={pairToken:pairToken};
    if(pin)body.pin=pin;
    return fetch(API+'/lite-pair',{
        method:'POST',
        credentials:'same-origin',
        headers:{'Content-Type':'application/json','X-CSRF-Token':state.csrfToken},
        body:JSON.stringify(body)
    }).then(function(res){
        if(res.status===403&&!isRetry){
            state.pairToken=pairToken;
            return refreshCsrf().then(function(){return submitPair(pairToken,pin,true);});
        }
        return res.json().catch(function(){return {};}).then(function(data){
            if(res.ok&&data.ok){
                state.needsPairing=false;
                state.pinRequired=false;
                state.pairToken='';
                var pClose=$('lt_pair_close');
                if(pClose)pClose.hidden=false;
                closeAllSheets();
                setHostStatus(data.hostOnline?'online':'offline');
                connectStream(true);
                return;
            }
            if(res.status===429){
                var waitSec=data.retryAfter?(' ('+data.retryAfter+'s)'):'';
                showPairSheet('Th\u1eed sai qu\u00e1 nhi\u1ec1u l\u1ea7n \u2014 vui l\u00f2ng th\u1eed l\u1ea1i sau'+waitSec+'.');
                return;
            }
            if(data.error==='PIN_REQUIRED'||data.pinRequired){
                state.pinRequired=true;
                state.pairToken=pairToken;
                var msg=data.error==='PIN_REQUIRED'
                    ?'PC y\u00eau c\u1ea7u m\u00e3 PIN 6 s\u1ed1 hi\u1ec3n th\u1ecb tr\u00ean SillyTavern.'
                    :'M\u00e3 PIN kh\u00f4ng \u0111\u00fang \u2014 ki\u1ec3m tra l\u1ea1i 6 ch\u1eef s\u1ed1 tr\u00ean PC.';
                showPairSheet(msg);
                return;
            }
            state.pairToken='';
            showPairSheet('M\u00e3 gh\u00e9p \u0111\u00f4i kh\u00f4ng h\u1ee3p l\u1ec7 ho\u1eb7c \u0111\u00e3 h\u1ebft h\u1ea1n \u2014 qu\u00e9t l\u1ea1i m\u00e3 QR tr\u00ean PC.');
        });
    }).catch(function(){
        showPairSheet('Kh\u00f4ng th\u1ec3 k\u1ebft n\u1ed1i t\u1edbi m\u00e1y ch\u1ee7 \u0111\u1ec3 gh\u00e9p \u0111\u00f4i.');
    });
}

function handleSendAction(){
    if(state.isGenerating){
        sendCmd('stop',{});
        return;
    }
    var inp=$('lt_input');
    if(!inp||state.isComposing||state.sending)return;
    var text=inp.value;
    if(!text||!text.trim())return;
    state.sending=true;
    sendCmd('send',{text:text}).then(function(res){
        state.sending=false;
        if(res&&res.ok){
            if(state.draftTimer){clearTimeout(state.draftTimer);state.draftTimer=null;}
            inp.value='';
            lsDel(getDraftKey());
            autoGrowInput();
        }
    },function(){
        state.sending=false;
    });
}

function syncViewport(){
    if(state.vvRaf||!window.visualViewport)return;
    state.vvRaf=true;
    requestAnimationFrame(function(){
        state.vvRaf=false;
        var h=Math.round(window.visualViewport.height||0);
        if(h>200)document.documentElement.style.setProperty('--lt-vv-height',h+'px');
    });
}

function wireEvents(){
    on($('lt_btn_mvu'),'click',function(){
        renderMvuSheet();
        openSheet('lt_mvu_sheet');
    });
    on($('lt_btn_switch'),'click',function(){
        openSheet('lt_switch_sheet');
        renderSwitchSheet();
        if(state.switchTab==='chars')sendCmd('list_chars',{});
        else sendCmd('list_chats',{});
    });
    on($('lt_btn_menu'),'click',function(ev){
        ev.stopPropagation();
        var m=$('lt_menu');
        if(m)m.hidden=!m.hidden;
    });
    on(document,'click',function(ev){
        var m=$('lt_menu');
        if(m&&!m.hidden&&ev.target&&ev.target.closest&&!ev.target.closest('#lt_menu')&&!ev.target.closest('#lt_btn_menu')){
            closeMenu();
        }
    });
    on($('lt_toggle_theme'),'click',function(){
        applyTheme(state.theme==='dark'?'light':'dark');
        closeMenu();
    });
    on($('lt_toggle_ext_img'),'click',function(){
        applyExtImgPref(!state.hideExtImg);
        updateTopBar();
        renderFeed(false);
        if(state.activeSheet==='lt_switch_sheet')renderSwitchSheet();
        closeMenu();
    });
    on($('lt_btn_disconnect'),'click',function(){
        closeMenu();
        closeStream();
        state.pairToken='';
        showPairSheet('\u0110\u00e3 ng\u1eaft k\u1ebft n\u1ed1i \u2014 qu\u00e9t m\u00e3 QR tr\u00ean PC \u0111\u1ec3 k\u1ebft n\u1ed1i l\u1ea1i.');
    });
    on($('lt_load_older'),'click',function(){
        if(!state.hasOlder||state.loadingOlder)return;
        state.loadingOlder=true;
        renderFeed(false);
        sendCmd('load_older',{beforeId:state.oldestId});
    });
    on($('lt_backdrop'),'click',function(){
        if(state.activeSheet!=='lt_pair_sheet')closeAllSheets();
    });
    var closes=document.querySelectorAll('[data-close-sheet]');
    for(var i=0;i<closes.length;i++)on(closes[i],'click',function(){
        if(state.activeSheet==='lt_pair_sheet'&&state.needsPairing)return;
        closeAllSheets();
    });
    on($('lt_mvu_search'),'input',renderMvuSheet);
    on($('lt_switch_search'),'input',renderSwitchSheet);
    on($('lt_tab_chars'),'click',function(){
        state.switchTab='chars';
        renderSwitchSheet();
        sendCmd('list_chars',{});
    });
    on($('lt_tab_chats'),'click',function(){
        state.switchTab='chats';
        renderSwitchSheet();
        sendCmd('list_chats',{});
    });
    on($('lt_pair_submit'),'click',function(){
        var pinInp=$('lt_pin_input');
        var tokInp=$('lt_token_input');
        var tok=state.pairToken||(tokInp?tokInp.value.trim():'');
        var pin=pinInp?pinInp.value.trim():'';
        if(!tok){
            showPairSheet('Vui l\u00f2ng qu\u00e9t m\u00e3 QR ho\u1eb7c nh\u1eadp m\u00e3 gh\u00e9p \u0111\u00f4i t\u1eeb PC.');
            return;
        }
        submitPair(tok,pin);
    });
    on($('lt_qr_toggle'),'click',function(){
        state.qrCollapsed=!state.qrCollapsed;
        renderQrStrip();
    });
    var inp=$('lt_input');
    on(inp,'compositionstart',function(){state.isComposing=true;});
    on(inp,'compositionend',function(){
        state.isComposing=false;
        autoGrowInput();
        scheduleDraftSave();
    });
    on(inp,'input',function(ev){
        if(state.isComposing||(ev&&ev.isComposing))return;
        autoGrowInput();
        scheduleDraftSave();
    });
    on(inp,'keydown',function(ev){
        if(state.isComposing||ev.isComposing)return;
        if(ev.key==='Enter'&&!ev.shiftKey){
            ev.preventDefault();
            handleSendAction();
        }
    });
    on($('lt_send_btn'),'click',handleSendAction);
    if(window.visualViewport){
        on(window.visualViewport,'resize',syncViewport);
        on(window.visualViewport,'scroll',syncViewport);
        syncViewport();
    }
    on(document,'visibilitychange',function(){
        if(document.visibilityState==='hidden'){
            state.hiddenAt=Date.now();
            return;
        }
        if(document.visibilityState==='visible'){
            var hiddenDur=state.hiddenAt?(Date.now()-state.hiddenAt):0;
            state.hiddenAt=0;
            if(!state.needsPairing){
                if(!state.es||state.es.readyState===2||hiddenDur>=5000)connectStream(true);
            }
        }
    });
    on(window,'pageshow',function(ev){
        if(!state.needsPairing){
            if((ev&&ev.persisted)||!state.es||state.es.readyState===2)connectStream(true);
        }
    });
}

function boot(){
    applyTheme(lsGet(THEME_KEY)==='light'?'light':'dark');
    applyExtImgPref(lsGet(EXT_IMG_KEY)==='1');
    wireEvents();

    var hash=String(location.hash||'');
    var m=hash.match(/(?:^|[#&])t=([^&]+)/);
    var token='';
    if(m){
        try{token=decodeURIComponent(m[1]);}catch(_){token=m[1];}
    }
    if(token&&history&&typeof history.replaceState==='function'){
        history.replaceState(null,'',location.pathname);
    }
    refreshCsrf().then(function(){
        if(token){
            state.pairToken=token;
            submitPair(token,'');
        }else{
            connectStream(false);
        }
    });
}

boot();
})();`.split('\n').map((line) => line.trim()).filter(Boolean).join('\n');

/**
 * Returns the raw client script source embedded in the /lite Companion Web App.
 * @returns {string}
 */
export function getLiteClientScriptSource() {
    return LITE_CLIENT_SCRIPT;
}

/**
 * Renders the self-contained < 60 KB /lite Companion HTML document with strict CSP nonce attributes.
 * @param {{ nonce?: string, version?: string }} [options]
 * @returns {string}
 */
export function renderLiteCompanionPage({ nonce = '', version = '15.0.0' } = {}) {
    const safeNonce = escapeHtml(nonce);
    const safeVersion = escapeHtml(version);
    return [
        '<!doctype html>',
        `<html lang="vi" data-theme="dark" data-lite-version="${safeVersion}">`,
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
        '<title>ST-LagFix Lite Companion</title>',
        `<style nonce="${safeNonce}">${LITE_COMPANION_CSS}</style>`,
        '</head>',
        '<body>',
        '<div class="lt-app">',
        '<header class="lt-topbar">',
        '<span id="lt_status_dot" class="lt-status-dot" data-state="sleeping" aria-label="Trạng thái PC"></span>',
        '<img id="lt_avatar" class="lt-avatar" width="32" height="32" loading="lazy" decoding="async" alt="" hidden>',
        '<div class="lt-title-wrap">',
        '<span id="lt_char_name" class="lt-char-name">ST-LagFix Lite</span>',
        '<span id="lt_status_text" class="lt-status-text">Đang kết nối...</span>',
        '</div>',
        '<div class="lt-top-actions">',
        '<button id="lt_btn_mvu" class="lt-btn lt-btn-ghost" type="button">📊 MVU</button>',
        '<button id="lt_btn_switch" class="lt-btn lt-btn-ghost" type="button">⇄ Đổi</button>',
        '<button id="lt_btn_menu" class="lt-btn lt-btn-ghost" type="button" aria-label="Menu">⋯</button>',
        '</div>',
        '</header>',
        '<div id="lt_menu" class="lt-menu" hidden>',
        '<button id="lt_toggle_theme" class="lt-btn lt-menu-item" type="button">Giao diện: Tối (chuyển Sáng)</button>',
        '<button id="lt_toggle_ext_img" class="lt-btn lt-menu-item" type="button">Ẩn ảnh ngoài: Đang tắt</button>',
        '<a class="lt-btn lt-menu-item" href="/" target="_blank" rel="noopener noreferrer">Mở SillyTavern đầy đủ</a>',
        '<button id="lt_btn_disconnect" class="lt-btn lt-menu-item" type="button">Ngắt kết nối</button>',
        '</div>',
        '<div id="lt_banner" class="lt-banner" hidden></div>',
        '<main id="lt_main" class="lt-main">',
        '<button id="lt_load_older" class="lt-btn lt-older-btn" type="button" hidden>↑ Tải thêm tin cũ</button>',
        '<div id="lt_feed" class="lt-feed"></div>',
        '</main>',
        '<div id="lt_qr_wrap" class="lt-qr-wrap" hidden>',
        '<div class="lt-qr-head"><button id="lt_qr_toggle" class="lt-qr-toggle" type="button">▾ Gợi ý & QR</button></div>',
        '<div id="lt_qr_strip" class="lt-qr-strip"></div>',
        '</div>',
        '<footer class="lt-composer">',
        '<textarea id="lt_input" rows="1" placeholder="Nhập tin nhắn..." autocomplete="off"></textarea>',
        '<button id="lt_send_btn" class="lt-btn lt-btn-accent" type="button" data-mode="send">Gửi</button>',
        '</footer>',
        '</div>',
        '<div id="lt_backdrop" class="lt-backdrop"></div>',
        '<section id="lt_mvu_sheet" class="lt-sheet" aria-label="Bảng chỉ số MVU">',
        '<div class="lt-sheet-head">',
        '<span class="lt-sheet-title">📊 Chỉ số MVU</span>',
        '<button class="lt-btn lt-btn-ghost" type="button" data-close-sheet="1">Đóng</button>',
        '</div>',
        '<div class="lt-sheet-body">',
        '<input id="lt_mvu_search" class="lt-search" type="search" placeholder="Tìm chỉ số MVU...">',
        '<div id="lt_mvu_body"></div>',
        '</div>',
        '</section>',
        '<section id="lt_switch_sheet" class="lt-sheet" aria-label="Đổi thẻ nhân vật và lịch sử chat">',
        '<div class="lt-sheet-head">',
        '<span class="lt-sheet-title">⇄ Đổi Thẻ / Chat</span>',
        '<button class="lt-btn lt-btn-ghost" type="button" data-close-sheet="1">Đóng</button>',
        '</div>',
        '<div class="lt-sheet-body">',
        '<div class="lt-tabs">',
        '<button id="lt_tab_chars" class="lt-btn lt-tab is-active" type="button">Nhân vật</button>',
        '<button id="lt_tab_chats" class="lt-btn lt-tab" type="button">Lịch sử Chat</button>',
        '</div>',
        '<input id="lt_switch_search" class="lt-search" type="search" placeholder="Tìm nhân vật hoặc đoạn chat...">',
        '<div id="lt_switch_list" class="lt-switch-list"></div>',
        '</div>',
        '</section>',
        '<section id="lt_pair_sheet" class="lt-sheet" aria-label="Ghép đôi thiết bị">',
        '<div class="lt-sheet-head">',
        '<span class="lt-sheet-title">Ghép đôi với PC</span>',
        '<button id="lt_pair_close" class="lt-btn lt-btn-ghost" type="button" data-close-sheet="1">Đóng</button>',
        '</div>',
        '<div class="lt-sheet-body">',
        '<div class="lt-pair-box">',
        '<p class="lt-pair-help">Mở SillyTavern trên PC, bật Lite Companion và quét mã QR hoặc nhập mã PIN 6 chữ số.</p>',
        '<p id="lt_pair_error" class="lt-pair-err"></p>',
        '<div id="lt_token_wrap">',
        '<input id="lt_token_input" class="lt-search" type="text" placeholder="Mã ghép đôi thủ công (nếu không quét QR)">',
        '</div>',
        '<input id="lt_pin_input" class="lt-pin-input" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="Mã PIN 6 số (nếu PC bật PIN)">',
        '<button id="lt_pair_submit" class="lt-btn lt-btn-accent" type="button">Kết nối ngay</button>',
        '</div>',
        '</div>',
        '</section>',
        `<script nonce="${safeNonce}">${LITE_CLIENT_SCRIPT}</script>`,
        '</body>',
        '</html>',
    ].join('');
}

/**
 * Returns the UTF-8 byte size of the rendered /lite Companion Web App.
 * @returns {number}
 */
export function getLiteCompanionAssetBytes() {
    return Buffer.byteLength(
        renderLiteCompanionPage({ nonce: '0123456789abcdef0123456789abcdef', version: '15.0.0' }),
        'utf8',
    );
}
