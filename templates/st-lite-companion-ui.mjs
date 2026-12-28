// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

export const LITE_UI_MAX_BYTES = 72 * 1024;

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
    ':root,html[data-theme="dark"]{--lt-bg:#0b111c;--lt-surface:#121a29;--lt-elev:#182336;--lt-border:#24344d;--lt-text:#edf2f9;--lt-muted:#94a6bf;--lt-accent:#38bdf8;--lt-em:#a8b7ce;--lt-underline:#bce7cf;--lt-quote:#e18a24;--lt-bot-bg:var(--lt-surface);--lt-user-bg:var(--lt-elev);--lt-scrim:transparent;--lt-ok:#10b981;--lt-warn:#f59e0b;--lt-danger:#ef4444;--lt-vv-height:100dvh;}',
    'html[data-theme="light"]{--lt-bg:#f1f5f9;--lt-surface:#ffffff;--lt-elev:#e8eef6;--lt-border:#cbd5e1;--lt-text:#0f172a;--lt-muted:#475569;--lt-accent:#0284c7;--lt-em:#475569;--lt-underline:#0369a1;--lt-quote:#b45309;--lt-bot-bg:var(--lt-surface);--lt-user-bg:var(--lt-elev);--lt-scrim:transparent;--lt-ok:#059669;--lt-warn:#d97706;--lt-danger:#dc2626;}',
    '*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}',
    'html,body{margin:0;padding:0;height:100%;background:var(--lt-bg);color:var(--lt-text);font-family:var(--lt-font,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif);font-size:var(--lt-font-size,15px);line-height:1.5;overflow:hidden;}',
    '.lt-bg-layer{position:absolute;top:0;left:0;right:0;height:calc(52px + env(safe-area-inset-top));z-index:0;pointer-events:none;background-color:var(--lt-bg);background-position:center;background-repeat:no-repeat;background-size:cover;opacity:.45;}',
    'body[data-full-bg="1"] .lt-bg-layer{position:fixed;bottom:0;height:auto;opacity:.42;}',
    '.lt-app{position:relative;z-index:1;display:flex;flex-direction:column;height:var(--lt-vv-height,100dvh);width:100%;max-width:100vw;overflow:hidden;background:transparent;}',
    '.lt-topbar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:8px;min-height:calc(52px + env(safe-area-inset-top));padding:env(safe-area-inset-top) 8px 0 10px;background:var(--lt-surface);border-bottom:1px solid var(--lt-border);flex-shrink:0;}',
    'body[data-has-bg="1"] .lt-topbar{background:transparent;}',
    '.lt-status-dot{width:10px;height:10px;border-radius:50%;flex-shrink:0;background:var(--lt-warn);}',
    '.lt-status-dot[data-state="online"]{background:var(--lt-ok);}',
    '.lt-status-dot[data-state="offline"]{background:var(--lt-danger);}',
    '.lt-avatar,.lt-msg-avatar{border-radius:50%;object-fit:cover;background:var(--lt-elev);border:1px solid var(--lt-border);flex-shrink:0;}',
    '.lt-avatar{width:32px;height:32px;}',
    '.lt-msg-avatar{width:36px;height:36px;}',
    '.lt-title-wrap,.lt-switch-meta{min-width:0;flex:1;display:flex;flex-direction:column;}',
    '.lt-char-name,.lt-status-text,.lt-switch-name,.lt-switch-sub,.lt-sheet-title{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.lt-char-name,.lt-sheet-title{font-weight:600;font-size:15px;}',
    '.lt-sheet-title{min-width:0;flex:1;}',
    '.lt-status-text,.lt-msg-floor,.lt-msg-time{font-size:11px;color:var(--lt-muted);}',
    '.lt-top-actions,.lt-mirror-head-actions{display:flex;align-items:center;gap:2px;flex-shrink:0;}',
    '.lt-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:44px;min-height:44px;padding:0 10px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-elev);color:var(--lt-text);font:inherit;font-size:14px;font-weight:500;cursor:pointer;touch-action:manipulation;text-decoration:none;white-space:nowrap;}',
    '.lt-btn:active{opacity:.82;}',
    '.lt-btn:disabled,.lt-btn[data-busy="1"],.lt-chip:disabled,.lt-chip[data-busy="1"]{opacity:.45;cursor:default;}',
    '.lt-btn-ghost{background:transparent;border-color:transparent;}',
    '.lt-btn-accent,.lt-tab.is-active{background:var(--lt-accent);border-color:var(--lt-accent);color:#08121f;font-weight:600;}',
    '.lt-btn-danger{background:var(--lt-danger);border-color:var(--lt-danger);color:#fff;font-weight:600;}',
    '.lt-menu{position:fixed;top:calc(54px + env(safe-area-inset-top));right:8px;z-index:40;min-width:220px;padding:6px;background:var(--lt-surface);border:1px solid var(--lt-border);border-radius:12px;box-shadow:0 10px 28px rgba(0,0,0,.38);display:flex;flex-direction:column;gap:4px;}',
    '.lt-menu-item{justify-content:flex-start;width:100%;min-height:44px;padding:0 12px;border:none;background:transparent;text-align:left;}',
    '.lt-menu-item:active{background:var(--lt-elev);}',
    '.lt-banner{padding:8px 12px;font-size:13px;background:var(--lt-elev);border-bottom:1px solid var(--lt-border);color:var(--lt-warn);flex-shrink:0;}',
    '.lt-banner[data-tone="danger"],.lt-mirror-status[data-tone="danger"]{color:var(--lt-danger);}',
    '[hidden]{display:none!important;}',
    '.lt-main{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;padding:10px 10px 14px;display:flex;flex-direction:column;gap:10px;background:var(--lt-bg);}',
    'body[data-full-bg="1"] .lt-main{background:transparent;}',
    '.lt-older-btn{align-self:center;min-height:44px;padding:0 16px;font-size:13px;}',
    '.lt-feed{display:flex;flex-direction:column;gap:10px;width:100%;max-width:780px;margin:0 auto;}',
    'body[data-bubblechat="0"] .lt-feed{gap:2px;}',
    '.lt-empty{text-align:center;color:var(--lt-muted);padding:32px 12px;font-size:14px;}',
    '.lt-msg{background:var(--lt-bot-solid,var(--lt-bot-bg,var(--lt-surface)));border:1px solid var(--lt-border);border-radius:14px;padding:10px 12px;max-width:100%;overflow-wrap:anywhere;contain:layout style;transition:opacity 160ms ease;}',
    '.lt-msg[data-role="user"]{background:var(--lt-user-solid,var(--lt-user-bg,var(--lt-elev)));}',
    'body[data-full-bg="1"] .lt-msg{background:var(--lt-bot-bg,var(--lt-surface));}',
    'body[data-full-bg="1"] .lt-msg[data-role="user"]{background:var(--lt-user-bg,var(--lt-elev));}',
    '.lt-msg[data-role="system"]{background:transparent;border-style:dashed;color:var(--lt-muted);font-size:13px;}',
    'body[data-bubblechat="0"] .lt-msg{border-radius:4px;border:none;border-bottom:1px solid var(--lt-border);padding:10px 8px;}',
    '.lt-msg[data-optimistic="1"],.lt-msg[data-busy="1"]{opacity:.78;}',
    '.lt-msg[data-pending-delete="1"]{opacity:.45;}',
    '.lt-msg-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;font-size:12px;color:var(--lt-muted);}',
    '.lt-msg-head-left{display:flex;align-items:center;gap:8px;min-width:0;flex:1;}',
    '.lt-msg-meta{min-width:0;display:flex;flex-direction:column;gap:1px;}',
    '.lt-msg-meta-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}',
    '.lt-msg-name{font-weight:600;color:var(--lt-accent);font-size:13px;}',
    '.lt-msg[data-role="user"] .lt-msg-name{color:var(--lt-text);}',
    '.lt-msg-floor,.lt-swipe-counter{font-variant-numeric:tabular-nums;}',
    '.lt-opt-dot{width:7px;height:7px;border-radius:50%;background:var(--lt-accent);display:inline-block;}',
    '.lt-opt-badge{font-size:11px;color:var(--lt-accent);font-weight:500;}',
    '.lt-copy-btn{min-width:44px;min-height:44px;padding:0;flex-shrink:0;font-size:15px;}',
    '.lt-msg-body{position:relative;overflow-x:hidden;font-size:var(--lt-font-size,15px);line-height:1.6;word-break:break-word;}',
    '.lt-msg-body p{margin:0 0 8px;}',
    '.lt-msg-body p:last-child{margin-bottom:0;}',
    '.lt-msg-body em,.lt-msg-body i{color:var(--lt-em,#a8b7ce);}',
    '.lt-msg-body u{color:var(--lt-underline,#bce7cf);}',
    '.lt-msg-body q{color:var(--lt-quote,#e18a24);}',
    '.lt-msg-body q em,.lt-msg-body q i{color:inherit;}',
    '.lt-msg-body img{max-width:100%;height:auto;border-radius:8px;display:block;margin:6px 0;}',
    '.lt-msg-body a{color:var(--lt-accent);text-decoration:underline;}',
    '.lt-msg-body blockquote{margin:6px 0;padding:4px 10px;border-left:3px solid var(--lt-quote,var(--lt-accent));background:rgba(0,0,0,.24);color:var(--lt-muted);}',
    '.lt-msg-body pre{margin:6px 0;padding:8px 10px;background:var(--lt-bg);border:1px solid var(--lt-border);border-radius:8px;overflow-x:auto;font-size:13px;}',
    '.lt-msg-body code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;}',
    '.lt-table-scroll{width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;margin:6px 0;}',
    '.lt-table-scroll table{border-collapse:collapse;width:100%;font-size:13px;}',
    '.lt-table-scroll th,.lt-table-scroll td{border:1px solid var(--lt-border);padding:6px 8px;text-align:left;}',
    '.lt-table-scroll th{background:var(--lt-elev);}',
    '.lt-reasoning{margin-bottom:8px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-bg);padding:6px 10px;font-size:13px;color:var(--lt-muted);}',
    '.lt-reasoning summary{cursor:pointer;font-weight:600;min-height:44px;display:flex;align-items:center;}',
    '.lt-iframe-chip{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:44px;min-height:44px;margin:8px 0;padding:8px 12px;border:1px dashed var(--lt-border);border-radius:10px;background:var(--lt-bg);font:inherit;font-size:13px;color:var(--lt-muted);}',
    'button.lt-iframe-chip{width:100%;justify-content:flex-start;text-align:left;color:var(--lt-accent);border-color:var(--lt-accent);cursor:pointer;touch-action:manipulation;}',
    '.lt-ext-img-badge{display:inline-flex;align-items:center;min-height:44px;padding:6px 12px;margin:6px 0;border:1px dashed var(--lt-border);border-radius:10px;background:var(--lt-bg);color:var(--lt-accent);text-decoration:none;font-size:13px;}',
    '.lt-msg-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px;padding-top:8px;border-top:1px solid var(--lt-border);min-height:44px;}',
    '.lt-msg-actions .lt-btn{min-height:44px;padding:0 10px;font-size:13px;}',
    '.lt-swipe-counter{font-size:12px;color:var(--lt-muted);padding:0 4px;}',
    '.lt-edit-box{display:flex;flex-direction:column;gap:8px;margin-top:8px;}',
    '.lt-edit-area{width:100%;min-height:110px;padding:10px;border:1px solid var(--lt-accent);border-radius:10px;background:var(--lt-bg);color:var(--lt-text);font:inherit;font-size:16px;resize:vertical;}',
    '.lt-edit-row{display:flex;gap:8px;justify-content:flex-end;}',
    '.lt-qr-wrap{flex-shrink:0;background:var(--lt-surface);border-top:1px solid var(--lt-border);padding:4px 8px;}',
    '.lt-qr-head{display:flex;align-items:center;justify-content:space-between;gap:6px;}',
    '.lt-qr-toggle{min-height:44px;padding:0 10px;border:none;background:transparent;color:var(--lt-muted);font:inherit;font-size:12px;cursor:pointer;touch-action:manipulation;}',
    '.lt-qr-strip{display:flex;align-items:center;gap:6px;overflow-x:auto;-webkit-overflow-scrolling:touch;padding:2px 0;}',
    '.lt-chip{flex-shrink:0;min-height:44px;padding:0 12px;border-radius:999px;border:1px solid var(--lt-border);background:var(--lt-elev);color:var(--lt-text);font:inherit;font-size:13px;cursor:pointer;touch-action:manipulation;}',
    '.lt-chip[data-chip="choice"]{border-color:var(--lt-accent);color:var(--lt-accent);}',
    '.lt-composer{flex-shrink:0;display:flex;align-items:flex-end;gap:8px;padding:8px 8px calc(8px + env(safe-area-inset-bottom));background:var(--lt-surface);border-top:1px solid var(--lt-border);}',
    '#lt_input{flex:1;min-width:0;min-height:44px;max-height:140px;padding:10px 12px;border:1px solid var(--lt-border);border-radius:12px;background:var(--lt-bg);color:var(--lt-text);font:inherit;font-size:16px;line-height:1.4;resize:none;overflow-y:auto;}',
    '#lt_input:focus{outline:1px solid var(--lt-accent);border-color:var(--lt-accent);}',
    '#lt_send_btn{min-width:52px;min-height:44px;padding:0 14px;flex-shrink:0;}',
    '.lt-toast{position:fixed;left:50%;bottom:calc(74px + env(safe-area-inset-bottom));z-index:80;max-width:min(92vw,420px);padding:10px 16px;border-radius:12px;background:var(--lt-elev);border:1px solid var(--lt-border);color:var(--lt-text);font-size:13px;font-weight:500;box-shadow:0 8px 24px rgba(0,0,0,.4);opacity:0;pointer-events:none;transform:translate3d(-50%,12px,0);transition:opacity 180ms ease,transform 180ms ease;}',
    '.lt-toast.is-show{opacity:1;transform:translate3d(-50%,0,0);}',
    '.lt-toast[data-tone="danger"]{border-color:var(--lt-danger);background:var(--lt-danger);color:#fff;}',
    '.lt-backdrop{position:fixed;inset:0;z-index:50;background:rgba(4,8,16,.66);opacity:0;pointer-events:none;transition:opacity 180ms ease;}',
    '.lt-backdrop.is-open{opacity:1;pointer-events:auto;}',
    '.lt-sheet{position:fixed;left:0;right:0;bottom:0;z-index:60;max-height:84dvh;display:flex;flex-direction:column;background:var(--lt-surface);border-top:1px solid var(--lt-border);border-radius:16px 16px 0 0;padding-bottom:env(safe-area-inset-bottom);transform:translate3d(0,100%,0);transition:transform 200ms ease;overscroll-behavior:contain;visibility:hidden;}',
    '.lt-sheet.is-open{transform:translate3d(0,0,0);visibility:visible;}',
    '.lt-sheet-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid var(--lt-border);flex-shrink:0;}',
    '.lt-sheet-body{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:10px 12px 16px;overscroll-behavior:contain;}',
    '.lt-search{width:100%;min-height:44px;padding:8px 12px;margin-bottom:10px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-bg);color:var(--lt-text);font:inherit;font-size:16px;}',
    '.lt-tabs{display:flex;gap:6px;margin-bottom:10px;}',
    '.lt-tab{flex:1;min-height:44px;}',
    '.lt-chats-bar{margin-bottom:10px;}',
    '.lt-new-chat-btn{width:100%;min-height:44px;}',
    '.lt-switch-list{display:flex;flex-direction:column;gap:6px;}',
    '.lt-switch-item{display:flex;align-items:center;gap:10px;width:100%;min-height:52px;padding:8px 10px;border:1px solid var(--lt-border);border-radius:10px;background:var(--lt-elev);color:var(--lt-text);text-align:left;cursor:pointer;touch-action:manipulation;font:inherit;}',
    '.lt-switch-name{font-weight:600;font-size:14px;}',
    '.lt-switch-sub{font-size:12px;color:var(--lt-muted);}',
    '.lt-mirror-status{padding:6px 12px;font-size:12px;color:var(--lt-muted);background:var(--lt-elev);border-bottom:1px solid var(--lt-border);flex-shrink:0;}',
    '.lt-mirror-root{position:relative;overflow-x:auto;font-size:14px;line-height:1.5;}',
    '.lt-mirror-root button,.lt-mirror-root input,.lt-mirror-root select,.lt-mirror-root textarea{font:inherit;min-height:36px;touch-action:manipulation;}',
    '.lt-mirror-root [data-busy="1"]{opacity:.55;}',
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
var D=document,W=window;
var THEME_KEY='st_lite_theme',MODE_KEY='st_lite_theme_mode',EXT_KEY='st_lite_hide_ext_img',FBG_KEY='st_lite_full_bg',DRAFT_PRE='st_lite_draft:';
var OFF_MSG='Tab SillyTavern tr\u00ean PC \u0111ang ngo\u1ea1i tuy\u1ebfn',NET_MSG='M\u1ea5t k\u1ebft n\u1ed1i t\u1edbi m\u00e1y ch\u1ee7 SillyTavern',MIR_HINT=' \u2014 ch\u1ea1m "M\u1edf ST g\u1ed1c".';
function mkSet(s){var o={},a=s.split(' ');for(var i=0;i<a.length;i++)o[a[i]]=1;return o;}
var ALLOWED=mkSet('p div br hr blockquote pre code h1 h2 h3 h4 h5 h6 ul ol li dl dt dd section article header footer aside figure figcaption details summary span strong b em i u s del ins mark small sub sup q abbr cite kbd samp var time ruby rt rp wbr table thead tbody tfoot tr th td caption colgroup col a img');
var DROP=mkSet('script style iframe frame frameset object embed applet svg math noscript template head title meta link base form input button select option textarea audio video source canvas portal');
var M_TAGS=mkSet('button input select option textarea label');
var SAFE_IN=mkSet('text number search checkbox radio range button submit');
var SAFE_CSS=mkSet('color background-color font-weight font-style text-decoration text-align font-size line-height opacity border-color border-radius padding margin max-width display');
var SAFE_DISP=mkSet('inline block inline-block flex grid none');
var LOCAL_IMG=[API+'/img-proxy',API+'/lite-media','/thumbnail','/characters/','/user/images/','/User%20Avatars/','/User Avatars/','/backgrounds/','/img/'];
var CSS_BAD=/@import\\b|expression\\s*\\(|javascript:|vbscript:|data:|backdrop[-]filter|behavior\\s*:|-moz-binding|image-set\\s*\\(|position\\s*:\\s*(?:fixed|sticky)\\b/i;
var HEX_RE=/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
var CFN_RE=/^(?:rgba?|hsla?)\\([0-9.,%\\s\\/]+(?:(?:deg|rad|grad|turn)[0-9.,%\\s\\/]*)?\\)$/i;
var S={csrf:'',pairTok:'',pinReq:false,needPair:false,probing:false,hidAt:0,sending:false,es:null,connOnce:false,online:false,chatId:'',charId:null,charName:'ST-LagFix Lite',charAv:'',hasOlder:false,oldestId:0,loadingOlder:false,gen:false,msgs:[],dSeq:{},mvu:null,qrs:[],choices:[],chars:[],chats:[],tab:'chars',sheet:'',editId:null,delId:null,comp:false,mComp:false,dTimer:null,tTimer:null,vvRaf:false,reqSeq:0,hideExt:false,fullBg:false,qrCol:false,mode:'st',pcTheme:null,ops:{},mir:{open:false,mesId:-1,idx:0,title:'',reqId:'',iTimer:null}};
function hasOwn(o,k){return Object.prototype.hasOwnProperty.call(o,k);}
function isBadKey(k){return k==='__proto__'||k==='constructor'||k==='prototype';}
function $(id){return D.getElementById(id);}
function qs(p,s){return p?p.querySelector(s):null;}
function qsa(p,s){return p?p.querySelectorAll(s):[];}
function ga(n,k){return n&&n.getAttribute?n.getAttribute(k):null;}
function ha(n,k){return Boolean(n&&n.hasAttribute&&n.hasAttribute(k));}
function sa(n,k,v){n.setAttribute(k,v);}
function on(n,t,f){if(n)n.addEventListener(t,f);}
function add(p,c){p.appendChild(c);return c;}
function ce(t){return D.createElement(t);}
function df(){return D.createDocumentFragment();}
function el(tag,cls,t){var n=ce(tag);if(cls)n.className=cls;if(t!==undefined&&t!==null)n.textContent=String(t);return n;}
function btnEl(cls,t,act,fn){var b=el('button',cls,t);sa(b,'type','button');if(act)b.dataset.act=act;if(fn)on(b,'click',fn);return b;}
function lsGet(k){try{return localStorage.getItem(k);}catch(_){return null;}}
function lsSet(k,v){try{localStorage.setItem(k,v);}catch(_){}}
function lsDel(k){try{localStorage.removeItem(k);}catch(_){}}
function nextReq(){S.reqSeq+=1;return 'r'+S.reqSeq+'_'+Date.now().toString(36);}
function stripCtrl(s){var out='',str=String(s||'');for(var i=0;i<str.length;i++){var c=str.charCodeAt(i);if(c>31&&c!==127)out+=str[i];}return out.trim();}
function isLocalImg(u){for(var i=0;i<LOCAL_IMG.length;i++)if(u.indexOf(LOCAL_IMG[i])===0)return true;return false;}
function safeHref(r){var u=stripCtrl(r);if(!u)return '';if(u[0]==='#')return u;if(u[0]==='/'&&u[1]!=='/'&&u[1]!=='\\\\')return u;return /^(?:https?:\\/\\/|mailto:)[^\\s<>]+$/i.test(u)?u:'';}
function safeImg(r){var u=stripCtrl(r);if(!u)return {ok:false,url:'',ext:false};if(isLocalImg(u))return {ok:true,url:u,ext:false};if(/^data:image\\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+\\/=\\s]+$/i.test(u))return {ok:true,url:u,ext:false};return /^https?:\\/\\/[^\\s<>]+$/i.test(u)?{ok:true,url:u,ext:true}:{ok:false,url:'',ext:false};}
function safeStyle(r){var ps=String(r||'').split(';'),k=[];for(var i=0;i<ps.length;i++){var p=ps[i],c=p.indexOf(':');if(c===-1)continue;var pr=p.slice(0,c).trim().toLowerCase(),v=p.slice(c+1).trim();if(!hasOwn(SAFE_CSS,pr)||!v)continue;if(/expression\\s*\\(|javascript:|vbscript:|data:|url\\s*\\(|@import\\b|behavior\\s*:|-moz-binding|backdrop[-]filter|[\\\\{}<>]|\\/\\*/i.test(v))continue;if(pr==='display'&&!hasOwn(SAFE_DISP,v.toLowerCase()))continue;k.push(pr+':'+v);}return k.join(';');}
function safeCol(r){var s=stripCtrl(r);if(!s||s.length>64||/[;{}<>\\\\]|url\\s*\\(|expression|javascript:|vbscript:|data:|@import\\b|backdrop[-]filter/i.test(s))return '';return(HEX_RE.test(s)||CFN_RE.test(s))?s:'';}
function safeFont(r){var s=stripCtrl(r);if(!s||s.length>200||/[;{}<>\\\\()]|url\\b|expression|javascript:|vbscript:|data:|@import\\b|backdrop[-]filter/i.test(s))return '';return /^[a-zA-Z0-9\\s,"'_-]+$/.test(s)?s:'';}
function safeBg(r){var u=stripCtrl(r);if(!u||u.length>512||/[;{}<>\\\\"'()\\s]|javascript:|vbscript:|data:|@import\\b|expression|\\.\\./i.test(u)||/\\.svgz?(?:[?#]|$)/i.test(u))return '';return(isLocalImg(u)||(u[0]==='/'&&u[1]!=='/'))?u:'';}
function okScopeSel(pre,mode){var ps=String(pre||'').split(',');if(!ps.length)return false;for(var i=0;i<ps.length;i++){var sl=ps[i].trim();if(!sl||/\\b(?:html|body|:root)\\b/i.test(sl))return false;if(mode==='mirror'){if(!/^#lt_mirror_root(?=$|[\\s.#:[>])/.test(sl)||/^#lt_mirror_root\\s*[+~]/.test(sl))return false;}else{if(!/^(?:#lt_feed\\s+)?\\.lt-msg\\[data-mes-id="[0-9]+"\\]/.test(sl)||/^(?:#lt_feed\\s+)?\\.lt-msg\\[data-mes-id="[0-9]+"\\]\\s*[+~]/.test(sl))return false;}}return true;}
function safeClientCss(r,mode,dp){var lv=dp||0;if(lv>3)return '';var s=String(r||'');if(!s||/[<>\\\\]/.test(s))return '';s=s.replace(/\\/\\*[\\s\\S]*?\\*\\//g,'');var out=[],i=0,len=s.length;while(i<len){while(i<len&&/\\s/.test(s[i]))i++;if(i>=len)break;var st=i,q='',br=-1,sm=-1;while(i<len){var ch=s[i];if(q){if(ch===q)q='';i++;continue;}if(ch==='"'||ch==="'"){q=ch;i++;continue;}if(ch===';'||ch==='}'){sm=i;break;}if(ch==='{'){br=i;break;}i++;}if(sm!==-1){i=sm+1;continue;}if(br===-1)break;var d=1,j=br+1;q='';while(j<len&&d>0){var c2=s[j];if(q){if(c2===q)q='';j++;continue;}if(c2==='"'||c2==="'"){q=c2;j++;continue;}if(c2==='{')d++;else if(c2==='}')d--;j++;}if(d!==0)break;var pre=s.slice(st,br).trim(),body=s.slice(br+1,j-1),blk=s.slice(st,j);i=j;if(pre[0]==='@'){if(!/^@media\\b/i.test(pre)||CSS_BAD.test(pre))continue;var inn=safeClientCss(body,mode,lv+1);if(inn)out.push(pre+'{'+inn+'}');continue;}if(!okScopeSel(pre,mode))continue;if(CSS_BAD.test(blk)||/\\burl\\s*\\(\\s*['"]?\\s*(?:https?:|\\/\\/|data:|javascript:|vbscript:)/i.test(blk))continue;out.push(blk);}return out.join('');}
function showToast(m,tone){var t=$('lt_toast');if(!t||!m)return;t.textContent=String(m);t.dataset.tone=tone||'info';t.hidden=false;t.classList.add('is-show');if(S.tTimer)clearTimeout(S.tTimer);S.tTimer=setTimeout(function(){S.tTimer=null;t.classList.remove('is-show');t.hidden=true;},3200);}
function fallbackCopy(s){var ok=false;try{var ta=ce('textarea');ta.value=s;sa(ta,'readonly','');ta.style.position='fixed';ta.style.opacity='0';add(D.body,ta);if(typeof ta.select==='function')ta.select();if(typeof D.execCommand==='function')ok=Boolean(D.execCommand('copy'));ta.remove();}catch(_){}showToast(ok?'\u0110\u00e3 sao ch\u00e9p tin nh\u1eafn':'Kh\u00f4ng th\u1ec3 sao ch\u00e9p',ok?'info':'danger');}
function copyText(t){var s=String(t||'');if(typeof navigator!=='undefined'&&navigator&&navigator.clipboard&&typeof navigator.clipboard.writeText==='function'){navigator.clipboard.writeText(s).then(function(){showToast('\u0110\u00e3 sao ch\u00e9p tin nh\u1eafn');},function(){fallbackCopy(s);});return;}fallbackCopy(s);}
function makeIframeChip(n){var ms=ga(n,'data-st-iframe-mes'),ix=ga(n,'data-st-iframe-idx'),ti=stripCtrl(ga(n,'data-st-iframe-title')||'');if(ms&&/^\\d+$/.test(ms)&&ix&&/^\\d+$/.test(ix)){var b=btnEl('lt-iframe-chip','\u229e '+(ti||'M\u1edf khung t\u01b0\u01a1ng t\u00e1c t\u1eeb PC'),'mirror-open',function(){openMirror(parseInt(ms,10),parseInt(ix,10),ti);});b.dataset.mesId=ms;b.dataset.iframeIdx=ix;return b;}var c=el('div','lt-iframe-chip');add(c,el('span','','\u229e Khung t\u01b0\u01a1ng t\u00e1c n\u1eb7ng \u2014 m\u1edf tr\u00ean PC ho\u1eb7c ST \u0111\u1ea7y \u0111\u1ee7'));var a=el('a','','M\u1edf ST \u0111\u1ea7y \u0111\u1ee7');sa(a,'href','/');sa(a,'target','_blank');sa(a,'rel','noopener noreferrer');add(c,a);return c;}
function sanNodes(nodes,out,depth,meta,mir){if(depth>32)return;for(var i=0;i<nodes.length;i++){var n=nodes[i];if(n.nodeType===3){if(n.nodeValue)add(out,D.createTextNode(n.nodeValue));continue;}if(n.nodeType!==1)continue;var tag=String(n.tagName||'').toLowerCase();if(!mir&&ga(n,'data-st-lite-stripped')==='iframe'){meta.ic=true;add(out,makeIframeChip(n));continue;}var isM=Boolean(mir&&hasOwn(M_TAGS,tag));if(!isM&&hasOwn(DROP,tag))continue;if(!isM&&!hasOwn(ALLOWED,tag)){sanNodes(n.childNodes||[],out,depth+1,meta,mir);continue;}if(tag==='img'){var ck=safeImg(ga(n,'src')||'');if(!ck.ok)continue;if(ck.ext&&S.hideExt){var bg=el('a','lt-ext-img-badge','[\u1ea2nh ngo\u00e0i \u2014 ch\u1ea1m \u0111\u1ec3 m\u1edf]');sa(bg,'href',ck.url);sa(bg,'target','_blank');sa(bg,'rel','noopener noreferrer');add(out,bg);continue;}var im=ce('img');sa(im,'src',ck.url);sa(im,'loading','lazy');sa(im,'decoding','async');var alt=ga(n,'alt'),w=ga(n,'width'),h=ga(n,'height');if(alt)sa(im,'alt',alt);if(w&&/^\\d{1,4}$/.test(w))sa(im,'width',w);if(h&&/^\\d{1,4}$/.test(h))sa(im,'height',h);add(out,im);continue;}var inT='';if(isM&&tag==='input'){inT=stripCtrl(ga(n,'type')||'text').toLowerCase()||'text';if(!hasOwn(SAFE_IN,inT))continue;}var cl=ce(tag),ti=ga(n,'title'),dr=ga(n,'dir'),rs=ga(n,'style'),rc=ga(n,'class');if(ti)sa(cl,'title',ti);if(dr==='ltr'||dr==='rtl'||dr==='auto')sa(cl,'dir',dr);if(rs){var sc=safeStyle(rs);if(sc)sa(cl,'style',sc);}if(rc){var tks=rc.split(/\\s+/),st=[];for(var t=0;t<tks.length;t++){var tk=tks[t];if(tk&&/^[a-zA-Z0-9_-]{1,40}$/.test(tk)&&tk.indexOf('lt-')!==0)st.push(tk);}if(st.length)sa(cl,'class',st.join(' '));}if(mir){var md=stripCtrl(ga(n,'data-st-m-id')||''),al=stripCtrl(ga(n,'aria-label')||''),rl=stripCtrl(ga(n,'role')||'').toLowerCase();if(md&&/^m\\d{1,3}$/.test(md))sa(cl,'data-st-m-id',md);if(al)sa(cl,'aria-label',al);if(rl==='button'||rl==='tab'||rl==='tabpanel'||rl==='status')sa(cl,'role',rl);}if(tag==='a'){var sh=safeHref(ga(n,'href')||'');if(sh){sa(cl,'href',sh);if(sh[0]!=='#'){sa(cl,'target','_blank');sa(cl,'rel','noopener noreferrer');}}}else if(tag==='td'||tag==='th'){var cs=parseInt(ga(n,'colspan')||'',10),r2=parseInt(ga(n,'rowspan')||'',10);if(cs>=1&&cs<=20)sa(cl,'colspan',String(cs));if(r2>=1&&r2<=20)sa(cl,'rowspan',String(r2));}else if(tag==='details'){if(ha(n,'open'))sa(cl,'open','');}else if(tag==='ol'){var sn=parseInt(ga(n,'start')||'',10);if(isFinite(sn))sa(cl,'start',String(sn));}else if(isM){if(tag==='button')sa(cl,'type','button');if(tag==='input'){sa(cl,'type',inT);var iv=ga(n,'value');if(iv!==null){sa(cl,'value',iv);cl.value=iv;}if(ha(n,'checked')){sa(cl,'checked','');cl.checked=true;}var ph=ga(n,'placeholder'),mn=ga(n,'min'),mx=ga(n,'max'),sp=ga(n,'step');if(ph)sa(cl,'placeholder',ph);if(mn&&/^-?\\d+(?:\\.\\d+)?$/.test(mn))sa(cl,'min',mn);if(mx&&/^-?\\d+(?:\\.\\d+)?$/.test(mx))sa(cl,'max',mx);if(sp&&/^(?:any|\\d+(?:\\.\\d+)?)$/.test(sp))sa(cl,'step',sp);}if(tag==='option'){var ov=ga(n,'value'),ov2=ov!==null?ov:(n.textContent||'');sa(cl,'value',ov2);cl.value=ov2;if(ha(n,'selected')){sa(cl,'selected','');cl.selected=true;}}if(tag==='textarea'){var tp=ga(n,'placeholder'),tv=n.textContent||'';if(tp)sa(cl,'placeholder',tp);cl.value=tv;cl.textContent=tv;}if(ha(n,'disabled')){sa(cl,'disabled','');cl.disabled=true;}if(tag==='input'||tag==='textarea'){add(out,cl);continue;}}sanNodes(n.childNodes||[],cl,depth+1,meta,mir);if(isM&&tag==='select'){var opts=qsa(cl,'option');for(var oi=0;oi<opts.length;oi++)if(opts[oi].selected){cl.value=opts[oi].value;break;}}if(tag==='table'){var wr=el('div','lt-table-scroll');add(wr,cl);add(out,wr);}else add(out,cl);}}
function renderHtml(target,html,stripN,mir){target.replaceChildren();var f=df(),meta={ic:false};if(html){var doc=new DOMParser().parseFromString(String(html),'text/html');if(doc&&doc.body)sanNodes(doc.body.childNodes||[],f,0,meta,Boolean(mir));}if(!mir&&stripN>0&&!meta.ic)add(f,makeIframeChip(null));add(target,f);}
function renderTextPs(target,t){target.replaceChildren();var ls=String(t||'').split(/\\r?\\n/),f=df();for(var i=0;i<ls.length;i++)add(f,el('p','',ls[i]));add(target,f);}
function toSolidCol(c,light){var m=String(c||'').match(/^rgba?\\(\\s*(\\d+)[\\s,]+(\\d+)[\\s,]+(\\d+)\\s*[,\\/]\\s*([0-9.]+)(%?)\\s*\\)$/i);if(!m)return c;var a=parseFloat(m[4]);if(m[5]==='%')a/=100;a=Math.max(0,Math.min(1,a));var b=light?241:14,r=Math.round(parseInt(m[1],10)*a+b*(1-a)),g=Math.round(parseInt(m[2],10)*a+b*(1-a)),bl=Math.round(parseInt(m[3],10)*a+b*(1-a));return 'rgb('+r+','+g+','+bl+')';}
function applyPcTheme(th){var sl=$('lt_theme_css');if(S.mode!=='st'||!th||typeof th!=='object'){if(sl)sl.textContent='';if(D.body)delete D.body.dataset.hasBg;if(S.mode==='st'){D.documentElement.dataset.theme='dark';if(D.body)delete D.body.dataset.bubblechat;}return;}D.documentElement.dataset.theme=th.isLight?'light':'dark';if(D.body)D.body.dataset.bubblechat=th.bubblechat?'1':'0';var vs=[],mp=[['bodyColor','--lt-text'],['emColor','--lt-em'],['quoteColor','--lt-quote'],['underlineColor','--lt-underline'],['surfaceBg','--lt-surface'],['botBg','--lt-bot-bg'],['userBg','--lt-user-bg'],['borderColor','--lt-border']];for(var i=0;i<mp.length;i++){var c=safeCol(th[mp[i][0]]);if(c){if(mp[i][0]==='borderColor')c=toSolidCol(c,th.isLight);vs.push(mp[i][1]+':'+c);if(mp[i][0]==='botBg')vs.push('--lt-bot-solid:'+toSolidCol(c,th.isLight));if(mp[i][0]==='userBg')vs.push('--lt-user-solid:'+toSolidCol(c,th.isLight));}}var ff=safeFont(th.fontFamily),fs=Number(th.fontSizePx);if(ff)vs.push('--lt-font:'+ff);if(isFinite(fs)&&fs>=13&&fs<=18)vs.push('--lt-font-size:'+fs+'px');var bg=safeBg(th.bgUrl),ti=safeCol(th.chatTint),br='';if(D.body){if(bg)D.body.dataset.hasBg='1';else delete D.body.dataset.hasBg;}if(bg){var sc0=ti||(th.isLight?'rgba(241,245,249,0.52)':'rgba(11,17,28,0.52)');vs.push('--lt-scrim:'+sc0);var ft=th.bgFit==='contain'?'contain':(th.bgFit==='stretch'?'100% 100%':(th.bgFit==='center'?'auto':'cover'));br='#lt_bg_layer{background-image:url("'+bg+'");background-size:'+ft+';background-position:center;}';}else if(ti){vs.push('--lt-scrim:'+ti);br='#lt_bg_layer{background-color:'+ti+';}';}if(sl)sl.textContent=(vs.length?(':root[data-theme]{'+vs.join(';')+'}'):'')+br;}
function applyFullBg(f){S.fullBg=Boolean(f);lsSet(FBG_KEY,S.fullBg?'1':'0');if(D.body){if(S.fullBg)D.body.dataset.fullBg='1';else delete D.body.dataset.fullBg;}var b=$('lt_toggle_full_bg');if(b)b.textContent=S.fullBg?'\u1ea2nh n\u1ec1n PC: \u0110\u1ea7y m\u00e0n h\u00ecnh':'\u1ea2nh n\u1ec1n PC: G\u1ecdn (60 FPS)';}
function applyThemeMode(m){var n=(m==='light'||m==='dark'||m==='st')?m:'st';S.mode=n;D.documentElement.dataset.themeMode=n;lsSet(MODE_KEY,n);if(n==='light'||n==='dark'){lsSet(THEME_KEY,n);D.documentElement.dataset.theme=n;if(D.body){delete D.body.dataset.bubblechat;delete D.body.dataset.hasBg;}var sl=$('lt_theme_css');if(sl)sl.textContent='';}else applyPcTheme(S.pcTheme);var b=$('lt_toggle_theme');if(b)b.textContent=n==='st'?'Giao di\u1ec7n: Theo PC':(n==='light'?'Giao di\u1ec7n: S\u00e1ng':'Giao di\u1ec7n: T\u1ed1i');}
function updateCardCss(){var sl=$('lt_card_css');if(!sl)return;var cs=[];for(var i=0;i<S.msgs.length;i++){var sc=S.msgs[i]&&S.msgs[i].scopedCss;if(sc){var c=safeClientCss(sc,'card');if(c)cs.push(c);}}sl.textContent=cs.join('');}
function applyExtPref(h){S.hideExt=Boolean(h);lsSet(EXT_KEY,S.hideExt?'1':'0');var b=$('lt_toggle_ext_img');if(b)b.textContent=S.hideExt?'\u1ea8n \u1ea3nh ngo\u00e0i: \u0110ang b\u1eadt':'\u1ea8n \u1ea3nh ngo\u00e0i: \u0110ang t\u1eaft';}
function setStatus(mode,msg){var dot=$('lt_status_dot'),tx=$('lt_status_text'),bn=$('lt_banner');S.online=mode==='online';if(dot)dot.dataset.state=mode;if(tx)tx.textContent=mode==='online'?'K\u1ebft n\u1ed1i PC':(mode==='sleeping'?'Tab PC \u0111ang ng\u1ee7 n\u1ec1n':'PC ngo\u1ea1i tuy\u1ebfn');if(bn){if(mode==='online'){bn.hidden=true;bn.textContent='';}else{bn.hidden=false;bn.dataset.tone=mode==='offline'?'danger':'warn';bn.textContent=msg||OFF_MSG;}}}
function closeMirror(notify){if(S.mir.iTimer){clearTimeout(S.mir.iTimer);S.mir.iTimer=null;}var was=S.mir.open,pm=S.mir.mesId,pi=S.mir.idx;S.mir.open=false;S.mir.reqId='';var mc=$('lt_mirror_css'),mr=$('lt_mirror_root');if(mc)mc.textContent='';if(mr)mr.replaceChildren();if(was&&notify&&pm>=0)sendCmd('mirror_close',{mesId:pm,iframeIdx:pi});}
function closeSheets(){if(S.mir.open)closeMirror(true);S.sheet='';var ids=['lt_mvu_sheet','lt_switch_sheet','lt_pair_sheet','lt_mirror_sheet'];for(var i=0;i<ids.length;i++){var s=$(ids[i]);if(s)s.classList.remove('is-open');}var bd=$('lt_backdrop');if(bd)bd.classList.remove('is-open');}
function openSheet(id){closeMenu();closeSheets();S.sheet=id;var s=$(id),bd=$('lt_backdrop');if(s)s.classList.add('is-open');if(bd)bd.classList.add('is-open');}
function closeMenu(){var m=$('lt_menu');if(m)m.hidden=true;}
function setMirStatus(t,tone){var s=$('lt_mirror_status');if(s){s.textContent=String(t||'');s.dataset.tone=tone||'info';}}
function openMirror(mesId,idx,title){openSheet('lt_mirror_sheet');var r=nextReq();S.mir={open:true,mesId:mesId,idx:idx,title:title||'Khung t\u01b0\u01a1ng t\u00e1c',reqId:r,iTimer:null};var te=$('lt_mirror_title'),mr=$('lt_mirror_root'),mc=$('lt_mirror_css');if(te)te.textContent='\u229e '+S.mir.title;setMirStatus('\u0110ang t\u1ea3i t\u1eeb PC...','info');if(mr)mr.replaceChildren();if(mc)mc.textContent='';sendCmd('mirror_open',{mesId:mesId,iframeIdx:idx},false,r).then(function(res){if((!res||!res.ok)&&S.mir.open&&S.mir.mesId===mesId&&S.mir.idx===idx)setMirStatus(res&&res.status===503?'PC \u0111ang ngo\u1ea1i tuy\u1ebfn (HOST_OFFLINE)'+MIR_HINT:'Kh\u00f4ng th\u1ec3 t\u1ea3i khung t\u01b0\u01a1ng t\u00e1c'+MIR_HINT,'danger');});}
function sendMirAct(tid,act,val,elT){if(!S.mir.open)return;var r=nextReq(),pl={mesId:S.mir.mesId,iframeIdx:S.mir.idx,targetId:tid,action:act};S.mir.reqId=r;if(val!==undefined)pl.value=val;if(elT&&elT.dataset)elT.dataset.busy='1';sendCmd('mirror_act',pl,false,r).then(function(res){if(elT&&elT.dataset)delete elT.dataset.busy;if(!res||!res.ok)showToast((res&&res.error)||'Thao t\u00e1c khung t\u01b0\u01a1ng t\u00e1c th\u1ea5t b\u1ea1i','danger');});}
function showPair(err){S.needPair=true;var e=$('lt_pair_error'),tw=$('lt_token_wrap'),pc=$('lt_pair_close');if(e)e.textContent=err||'';if(tw)tw.hidden=Boolean(S.pairTok);if(pc)pc.hidden=true;openSheet('lt_pair_sheet');}
function updSendBtn(){var b=$('lt_send_btn');if(!b)return;b.dataset.mode=S.gen?'stop':'send';b.textContent=S.gen?'D\u1eebng':'G\u1eedi';b.className=S.gen?'lt-btn lt-btn-danger':'lt-btn lt-btn-accent';}
function updTopBar(){var n=$('lt_char_name'),av=$('lt_avatar'),mv=$('lt_btn_mvu');if(n)n.textContent=S.charName||'ST-LagFix Lite';if(av){var ck=safeImg(S.charAv);if(ck.ok&&!(ck.ext&&S.hideExt)){sa(av,'src',ck.url);av.hidden=false;}else av.hidden=true;}if(mv)mv.textContent=S.mvu&&S.mvu.data?'\ud83d\udcca MVU\u2022':'\ud83d\udcca MVU';}
function findCard(id){var f=$('lt_feed');if(!f)return null;var k=String(id),cs=f.children;for(var i=cs.length-1;i>=0;i--)if(cs[i].dataset&&cs[i].dataset.mesId===k)return cs[i];return null;}
function rollbackOp(op,err){if(!op)return;var m=String(err||'Thao t\u00e1c th\u1ea5t b\u1ea1i');if(op.k==='send'){for(var i=S.msgs.length-1;i>=0;i--)if(S.msgs[i].id===op.oid){S.msgs.splice(i,1);break;}var inp=$('lt_input');if(!inp||!inp.value){if(inp){inp.value=op.txt;autoGrow();}lsSet(DRAFT_PRE+(op.cid||S.chatId||'default'),op.txt);}renderFeed(false);}else if(op.k==='swipe'){var sc=findCard(op.mid);if(sc){delete sc.dataset.busy;var ct=qs(sc,'.lt-swipe-counter');if(ct)ct.textContent=(op.sid+1)+'/'+op.sc;}}else if(op.k==='chip'){if(op.btn){op.btn.disabled=false;delete op.btn.dataset.busy;}}else if(op.k==='edit'){for(var j=S.msgs.length-1;j>=0;j--)if(S.msgs[j].id===op.mid){S.msgs[j].html=op.ph;S.msgs[j].textFallback=op.pt;S.msgs[j].optimistic=false;break;}renderFeed(false);}else if(op.k==='del'){var dc=findCard(op.mid);if(dc){delete dc.dataset.pendingDelete;var bs=qsa(dc,'.lt-msg-actions .lt-btn');for(var k=0;k<bs.length;k++){bs[k].disabled=false;if(bs[k].dataset&&bs[k].dataset.act==='delete'){bs[k].textContent='\ud83d\uddd1 X\u00f3a';bs[k].className='lt-btn';}}}}showToast(m,'danger');}
function failOp(r,err){if(!r||!hasOwn(S.ops,r))return;var op=S.ops[r];delete S.ops[r];rollbackOp(op,err);}
function renderQr(){var wr=$('lt_qr_wrap'),st=$('lt_qr_strip'),tg=$('lt_qr_toggle');if(!wr||!st)return;st.replaceChildren();var cs=Array.isArray(S.choices)?S.choices:[],qs2=Array.isArray(S.qrs)?S.qrs:[];if(!cs.length&&!qs2.length){wr.hidden=true;return;}wr.hidden=false;st.hidden=S.qrCol;if(tg){var cnt=cs.length+qs2.length;tg.textContent=(S.qrCol?'\u25b8 ':'\u25be ')+'G\u1ee3i \u00fd & QR ('+cnt+')';}function mkChip(item,kind,cmd){var b=btnEl('lt-chip',item.label||item.title||((kind==='choice'?'L\u1ef1a ch\u1ecdn ':'QR ')+(item.idx+1)));b.dataset.chip=kind;if(item.title)sa(b,'title',item.title);on(b,'click',function(){var r=nextReq();b.disabled=true;b.dataset.busy='1';S.ops[r]={k:'chip',btn:b};sendCmd(cmd,{idx:item.idx,label:item.label},false,r).then(function(res){if(!res||!res.ok)failOp(r,(res&&res.error)||'Thao t\u00e1c th\u1ea5t b\u1ea1i');});});add(st,b);}for(var i=0;i<cs.length;i++)mkChip(cs[i],'choice','choice_click');for(var j=0;j<qs2.length;j++)mkChip(qs2[j],'qr','qr_click');}
function optSwipe(msg,card,dir){if(card.dataset.swiping==='1')return;var r=nextReq(),sc=Math.max(1,Number(msg.swipeCount)||1),sid=Math.max(0,Number(msg.swipeId)||0);S.ops[r]={k:'swipe',mid:msg.id,sid:sid,sc:sc};card.dataset.swiping='1';card.dataset.busy='1';var ct=qs(card,'.lt-swipe-counter');if(ct)ct.textContent=dir==='left'?((sid>0?sid:sc)+'/'+sc):(sid+1<sc?(sid+2)+'/'+sc:'\u0110ang t\u1ea1o...');sendCmd('swipe',{direction:dir},false,r).then(function(res){delete card.dataset.swiping;if(!res||!res.ok)failOp(r,(res&&res.error)||'Kh\u00f4ng th\u1ec3 \u0111\u1ed5i phi\u00ean b\u1ea3n');});}
function buildCard(msg,isLast){var role=msg.isSystem?'system':(msg.isUser?'user':'ai'),isOpt=Boolean(msg.optimistic),isOS=String(msg.id).indexOf('opt_')===0,card=el('article','lt-msg');card.dataset.mesId=String(msg.id);card.dataset.role=role;if(isOpt)card.dataset.optimistic='1';var hd=el('div','lt-msg-head'),hl=el('div','lt-msg-head-left');if(msg.avatar){var ak=safeImg(msg.avatar);if(ak.ok&&!(ak.ext&&S.hideExt)){var av=el('img','lt-msg-avatar');sa(av,'src',ak.url);sa(av,'width','36');sa(av,'height','36');sa(av,'loading','lazy');sa(av,'decoding','async');sa(av,'alt','');on(av,'error',function(){av.hidden=true;});add(hl,av);}}var mt=el('div','lt-msg-meta'),mTop=el('div','lt-msg-meta-top');add(mTop,el('span','lt-msg-name',msg.name||(msg.isUser?'B\u1ea1n':'AI')));if(!isOS&&typeof msg.id==='number')add(mTop,el('span','lt-msg-floor','#'+msg.id));if(isOpt){var dt=el('span','lt-opt-dot');sa(dt,'aria-hidden','true');add(mTop,dt);}if(isOS)add(mTop,el('span','lt-opt-badge','\u0110ang g\u1eedi...'));add(mt,mTop);if(msg.sendDate)add(mt,el('span','lt-msg-time',msg.sendDate));add(hl,mt);add(hd,hl);var body=el('div','lt-msg-body');if(isOpt&&typeof msg.textFallback==='string'&&!msg.html)renderTextPs(body,msg.textFallback);else renderHtml(body,msg.html||'',msg.strippedIframes||0,false);if(!isOpt){var cb=btnEl('lt-btn lt-btn-ghost lt-copy-btn','\ud83d\udccb','copy',function(){copyText(body.textContent||'');});sa(cb,'aria-label','Sao ch\u00e9p tin nh\u1eafn');add(hd,cb);}add(card,hd);if(msg.reasoningHtml){var det=el('details','lt-reasoning'),rb=el('div','lt-reasoning-body');add(det,el('summary','','Suy lu\u1eadn'));renderHtml(rb,msg.reasoningHtml,0,false);add(det,rb);add(card,det);}add(card,body);if(isLast&&!msg.isSystem&&!isOS){if(S.editId===msg.id){var eb=el('div','lt-edit-box'),ta=el('textarea','lt-edit-area'),er=el('div','lt-edit-row');ta.value=body.textContent||'';add(eb,ta);add(er,btnEl('lt-btn','H\u1ee7y','edit-cancel',function(){S.editId=null;renderFeed(false);}));add(er,btnEl('lt-btn lt-btn-accent','L\u01b0u','edit-save',function(){var nt=ta.value,r=nextReq();S.ops[r]={k:'edit',mid:msg.id,ph:msg.html||'',pt:msg.textFallback||''};msg.html='';msg.textFallback=nt;msg.optimistic=true;S.editId=null;renderFeed(false);sendCmd('edit_last',{id:msg.id,text:nt},false,r).then(function(res){if(!res||!res.ok)failOp(r,(res&&res.error)||'L\u01b0u ch\u1ec9nh s\u1eeda th\u1ea5t b\u1ea1i');else{var ec=findCard(msg.id);if(ec){var ab2=qsa(ec,'.lt-msg-actions .lt-btn');for(var ei=0;ei<ab2.length;ei++)ab2[ei].disabled=false;}}});}));add(eb,er);add(card,eb);}else{var bar=el('div','lt-msg-actions');if(!msg.isUser){var pb=btnEl('lt-btn','\u25c0','swipe-prev',function(){optSwipe(msg,card,'left');}),nb=btnEl('lt-btn','\u25b6','swipe-next',function(){optSwipe(msg,card,'right');});sa(pb,'aria-label','Swipe tr\u01b0\u1edbc');sa(nb,'aria-label','Swipe sau');add(bar,pb);add(bar,el('span','lt-swipe-counter',(Math.max(0,Number(msg.swipeId)||0)+1)+'/'+Math.max(1,Number(msg.swipeCount)||1)));add(bar,nb);add(bar,btnEl('lt-btn','\u21bb T\u1ea1o l\u1ea1i','regen',function(){sendCmd('regenerate',{});}));}add(bar,btnEl('lt-btn','\u270e S\u1eeda','edit',function(){S.editId=msg.id;S.delId=null;renderFeed(false);}));var ic=S.delId===msg.id,db=btnEl(ic?'lt-btn lt-btn-danger':'lt-btn',ic?'X\u00e1c nh\u1eadn x\u00f3a?':'\ud83d\uddd1 X\u00f3a','delete',function(){if(S.delId!==msg.id){S.delId=msg.id;db.textContent='X\u00e1c nh\u1eadn x\u00f3a?';db.className='lt-btn lt-btn-danger';return;}S.delId=null;var r=nextReq();S.ops[r]={k:'del',mid:msg.id};card.dataset.pendingDelete='1';var ab=qsa(bar,'.lt-btn');for(var bi=0;bi<ab.length;bi++)ab[bi].disabled=true;sendCmd('delete_last',{id:msg.id},false,r).then(function(res){if(!res||!res.ok)failOp(r,(res&&res.error)||'X\u00f3a tin nh\u1eafn th\u1ea5t b\u1ea1i');});});add(bar,db);if(isOpt){var ob2=qsa(bar,'.lt-btn');for(var oi2=0;oi2<ob2.length;oi2++)ob2[oi2].disabled=true;}add(card,bar);}}return card;}
function renderFeed(toBot){var f=$('lt_feed'),m=$('lt_main'),ob=$('lt_load_older');if(!f)return;updateCardCss();if(ob){ob.hidden=!S.hasOlder;ob.disabled=S.loadingOlder;ob.textContent=S.loadingOlder?'\u0110ang t\u1ea3i...':'\u2191 T\u1ea3i th\u00eam tin c\u0169';}var near=toBot||(m&&(m.scrollHeight-m.scrollTop-m.clientHeight<120));f.replaceChildren();if(!S.msgs.length){add(f,el('div','lt-empty','Ch\u01b0a c\u00f3 tin nh\u1eafn trong cu\u1ed9c tr\u00f2 chuy\u1ec7n n\u00e0y.'));return;}var fr=df(),li=S.msgs.length-1;for(var i=0;i<S.msgs.length;i++)add(fr,buildCard(S.msgs[i],i===li));add(f,fr);if(near&&m)m.scrollTop=m.scrollHeight;}
function parseProg(v){if(typeof v==='number'&&isFinite(v)&&v>=0&&v<=100)return {pct:v,label:v+'%'};if(typeof v==='string'){var m=v.trim().match(/^(-?\\d+(?:\\.\\d+)?)\\s*\\/\\s*(\\d+(?:\\.\\d+)?)$/);if(m){var c=Number(m[1]),x=Number(m[2]);if(x>0)return {pct:Math.max(0,Math.min(100,(c/x)*100)),label:v.trim()};}}if(v&&typeof v==='object'&&!Array.isArray(v)&&typeof v.current==='number'&&typeof v.max==='number'&&v.max>0)return {pct:Math.max(0,Math.min(100,(v.current/v.max)*100)),label:v.current+'/'+v.max};return null;}
function safeKeys(o){if(!o||typeof o!=='object')return [];var r=Object.keys(o),out=[];for(var i=0;i<r.length;i++)if(!isBadKey(r[i])&&hasOwn(o,r[i]))out.push(r[i]);return out;}
function isObjArr(a){if(!Array.isArray(a)||!a.length)return false;for(var i=0;i<a.length;i++)if(!a[i]||typeof a[i]!=='object'||Array.isArray(a[i]))return false;return true;}
function matchF(k,v,q){if(!q)return true;if(String(k).toLowerCase().indexOf(q)!==-1)return true;if(v===null||v===undefined)return false;if(typeof v!=='object')return String(v).toLowerCase().indexOf(q)!==-1;if(Array.isArray(v)){for(var i=0;i<v.length;i++)if(matchF('',v[i],q))return true;return false;}var ks=safeKeys(v);for(var j=0;j<ks.length;j++)if(matchF(ks[j],v[ks[j]],q))return true;return false;}
function addMvu(p,obj,q,d){if(d>5)return;var ks=safeKeys(obj);for(var i=0;i<ks.length;i++){var k=ks[i],v=obj[k];if(!matchF(k,v,q))continue;var pr=parseProg(v);if(pr){var r=el('div','lt-mvu-row'),kv=el('div','lt-mvu-kv'),b=el('div','lt-mvu-bar'),fl=el('div','lt-mvu-fill');add(kv,el('span','lt-mvu-k',k));add(kv,el('span','lt-mvu-v',pr.label));add(r,kv);fl.style.width=Math.round(pr.pct)+'%';add(b,fl);add(r,b);add(p,r);continue;}if(isObjArr(v)){var da=el('details','lt-mvu-group'),cols=[],seen={};sa(da,'open','');add(da,el('summary','',k+' ('+v.length+')'));for(var ri=0;ri<v.length;ri++){var rk=safeKeys(v[ri]);for(var ci=0;ci<rk.length;ci++)if(!hasOwn(seen,rk[ci])){seen[rk[ci]]=1;cols.push(rk[ci]);}}var wr=el('div','lt-table-scroll'),tb=el('table',''),th=el('thead',''),ht=el('tr',''),bd=el('tbody','');for(var c1=0;c1<cols.length;c1++)add(ht,el('th','',cols[c1]));add(th,ht);add(tb,th);for(var r2=0;r2<v.length;r2++){if(q&&!matchF('',v[r2],q))continue;var tr=el('tr','');for(var c2=0;c2<cols.length;c2++){var cv=v[r2][cols[c2]];add(tr,el('td','',cv===undefined||cv===null?'':String(cv)));}add(bd,tr);}add(tb,bd);add(wr,tb);add(da,wr);add(p,da);continue;}if(v&&typeof v==='object'&&!Array.isArray(v)){var dt=el('details','lt-mvu-group');sa(dt,'open','');add(dt,el('summary','',k));addMvu(dt,v,q,d+1);add(p,dt);continue;}var sr=el('div','lt-mvu-row'),sk=el('div','lt-mvu-kv');add(sk,el('span','lt-mvu-k',k));add(sk,el('span','lt-mvu-v',Array.isArray(v)?v.map(String).join(', '):(v===null||v===undefined?'':String(v))));add(sr,sk);add(p,sr);}}
function renderMvu(){var b=$('lt_mvu_body');if(!b)return;b.replaceChildren();var d=S.mvu&&S.mvu.data;if(!d||typeof d!=='object'){add(b,el('div','lt-empty','Ch\u01b0a c\u00f3 d\u1eef li\u1ec7u MVU cho cu\u1ed9c tr\u00f2 chuy\u1ec7n n\u00e0y.'));return;}var se=$('lt_mvu_search'),q=String(se?se.value:'').trim().toLowerCase(),f=df();addMvu(f,d,q,0);add(b,f.childNodes.length?f:el('div','lt-empty','Kh\u00f4ng t\u00ecm th\u1ea5y ch\u1ec9 s\u1ed1 ph\u00f9 h\u1ee3p.'));}
function mergeObj(t,p,d){if(!t||!p||typeof t!=='object'||typeof p!=='object'||d>5)return;var ks=safeKeys(p);for(var i=0;i<ks.length;i++){var k=ks[i],v=p[k];if(v&&typeof v==='object'&&!Array.isArray(v)&&t[k]&&typeof t[k]==='object'&&!Array.isArray(t[k]))mergeObj(t[k],v,d+1);else t[k]=v;}}
function renderSwitch(){var ls=$('lt_switch_list'),tc=$('lt_tab_chars'),tt=$('lt_tab_chats'),cb=$('lt_chats_bar');if(tc)tc.classList.toggle('is-active',S.tab==='chars');if(tt)tt.classList.toggle('is-active',S.tab==='chats');if(cb)cb.hidden=S.tab!=='chats';if(!ls)return;ls.replaceChildren();var se=$('lt_switch_search'),q=String(se?se.value:'').trim().toLowerCase(),f=df();if(S.tab==='chars'){var items=S.chars||[];for(var i=0;i<items.length;i++)(function(ch){var nm=String(ch.name||''),tg=Array.isArray(ch.tags)?ch.tags.join(', '):'';if(q&&nm.toLowerCase().indexOf(q)===-1&&tg.toLowerCase().indexOf(q)===-1)return;var b=btnEl('lt-switch-item','',null,function(){closeSheets();sendCmd('switch_char',{charId:ch.id});}),ak=safeImg(ch.avatar||'');if(ak.ok&&!(ak.ext&&S.hideExt)){var im=el('img','lt-avatar');sa(im,'src',ak.url);sa(im,'loading','lazy');sa(im,'decoding','async');sa(im,'alt',nm);add(b,im);}var mt=el('div','lt-switch-meta');add(mt,el('span','lt-switch-name',nm));if(tg)add(mt,el('span','lt-switch-sub',tg));add(b,mt);add(f,b);})(items[i]);}else{var cts=S.chats||[];for(var j=0;j<cts.length;j++)(function(ct){var fn=String(ct.fileName||''),la=String(ct.lastMes||'');if(q&&fn.toLowerCase().indexOf(q)===-1&&la.toLowerCase().indexOf(q)===-1)return;var b=btnEl('lt-switch-item','',null,function(){closeSheets();sendCmd('switch_chat',{fileName:fn});}),mt=el('div','lt-switch-meta'),sb=(ct.mesCount!==undefined?(ct.mesCount+' tin'):'')+(la?(' \u2022 '+la):'');add(mt,el('span','lt-switch-name',fn));if(sb)add(mt,el('span','lt-switch-sub',sb));add(b,mt);add(f,b);})(cts[j]);}add(ls,f.childNodes.length?f:el('div','lt-empty','Kh\u00f4ng c\u00f3 m\u1ee5c n\u00e0o ph\u00f9 h\u1ee3p.'));}
function draftKey(){return DRAFT_PRE+(S.chatId||'default');}
function restoreDraft(){var i=$('lt_input');if(!i||S.comp)return;var sv=lsGet(draftKey());if(typeof sv==='string'&&sv.length&&!i.value){i.value=sv;autoGrow();}}
function schedDraft(){if(S.dTimer)clearTimeout(S.dTimer);S.dTimer=setTimeout(function(){S.dTimer=null;var i=$('lt_input');if(!i)return;if(i.value)lsSet(draftKey(),i.value);else lsDel(draftKey());},250);}
function autoGrow(){var i=$('lt_input');if(!i)return;i.style.height='auto';i.style.height=Math.min(140,Math.max(44,i.scrollHeight||44))+'px';}
function refreshCsrf(){return fetch('/csrf-token',{credentials:'same-origin',cache:'no-store'}).then(function(r){return r.ok?r.json():{};}).then(function(d){if(d&&typeof d.token==='string')S.csrf=d.token;return S.csrf;}).catch(function(){return S.csrf;});}
function sendCmd(type,payload,retry,preReq){var r=preReq||nextReq();return fetch(API+'/lite-cmd',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':S.csrf},body:JSON.stringify({reqId:r,type:type,payload:payload||{}})}).then(function(res){if(res.status===403&&!retry)return refreshCsrf().then(function(){return sendCmd(type,payload,true,r);});if(res.status===503){setStatus('offline',OFF_MSG);return {ok:false,status:503,reqId:r,error:OFF_MSG};}if(res.status===401){closeStream();showPair('Phi\u00ean \u0111\u00e3 h\u1ebft h\u1ea1n \u2014 qu\u00e9t l\u1ea1i m\u00e3 QR tr\u00ean PC');return {ok:false,status:401,reqId:r,error:'Phi\u00ean \u0111\u00e3 h\u1ebft h\u1ea1n'};}return {ok:res.ok,status:res.status,reqId:r,error:res.ok?'':('L\u1ed7i m\u00e1y ch\u1ee7 ('+res.status+')')};}).catch(function(){setStatus('offline',NET_MSG);return {ok:false,status:0,reqId:r,error:NET_MSG};});}
function closeStream(){if(S.es){try{S.es.close();}catch(_){}S.es=null;}}
function connectStream(force){if(S.needPair)return;if(S.es){if(!force&&S.es.readyState!==2)return;closeStream();}var es=new EventSource(API+'/lite-stream');S.es=es;function esOn(t,fn){es.addEventListener(t,function(ev){if(S.es!==es)return;var d;try{d=JSON.parse(ev.data);}catch(_){return;}fn(d);});}
esOn('snapshot',function(d){S.connOnce=true;var prev=S.chatId,next=String(d.chatId||'');if(prev&&prev!==next&&!S.comp){if(S.dTimer){clearTimeout(S.dTimer);S.dTimer=null;}var i=$('lt_input');if(i){if(i.value)lsSet(DRAFT_PRE+prev,i.value);else lsDel(DRAFT_PRE+prev);i.value=lsGet(DRAFT_PRE+next)||'';autoGrow();}}S.chatId=next;S.charId=d.charId;S.charName=String(d.charName||'ST-LagFix Lite');S.charAv=String(d.charAvatar||'');S.hasOlder=Boolean(d.hasOlder);S.oldestId=Number(d.oldestId)||0;S.loadingOlder=false;S.gen=Boolean(d.isGenerating);S.msgs=Array.isArray(d.messages)?d.messages.slice(-25):[];S.dSeq={};var keptOps={},opKeys=Object.keys(S.ops);for(var oi=0;oi<opKeys.length;oi++)if(hasOwn(S.ops,opKeys[oi])&&S.ops[opKeys[oi]]&&S.ops[opKeys[oi]].k==='send')keptOps[opKeys[oi]]=S.ops[opKeys[oi]];S.ops=keptOps;S.mvu=d.mvu||null;S.qrs=Array.isArray(d.quickReplies)?d.quickReplies:[];S.choices=Array.isArray(d.choices)?d.choices:[];S.editId=null;S.delId=null;S.pcTheme=(d.theme&&typeof d.theme==='object')?d.theme:null;if(S.mode==='st')applyPcTheme(S.pcTheme);setStatus('online');updTopBar();updSendBtn();renderQr();renderFeed(true);if(!prev||prev===next)restoreDraft();if(S.sheet==='lt_mvu_sheet')renderMvu();});
esOn('delta',function(d){if(d.chatId&&S.chatId&&d.chatId!==S.chatId)return;var mid=d.mesId,mk=String(mid),ps=hasOwn(S.dSeq,mk)?S.dSeq[mk]:undefined;if(typeof d.seq==='number'&&typeof ps==='number'&&d.seq<=ps)return;if(typeof d.seq==='number')S.dSeq[mk]=d.seq;var tg=null;for(var i=S.msgs.length-1;i>=0;i--)if(S.msgs[i].id===mid){tg=S.msgs[i];break;}var isNew=!tg;if(!tg){tg={id:mid,name:S.charName,avatar:S.charAv,isUser:false,isSystem:false,sendDate:'',swipeId:0,swipeCount:1,html:'',scopedCss:'',reasoningHtml:'',strippedIframes:0};S.msgs.push(tg);}if(typeof d.html==='string')tg.html=d.html;if(typeof d.reasoningHtml==='string')tg.reasoningHtml=d.reasoningHtml;S.gen=Boolean(d.isStreaming);if(d.mvuPatch&&typeof d.mvuPatch==='object'){if(!S.mvu)S.mvu={floorIndex:mid,data:{}};if(!S.mvu.data||typeof S.mvu.data!=='object')S.mvu.data={};mergeObj(S.mvu.data,d.mvuPatch,0);if(S.sheet==='lt_mvu_sheet')renderMvu();}updSendBtn();var upd=false;if(!isNew){var m=$('lt_main'),ec=findCard(mid);if(ec){var near=m&&(m.scrollHeight-m.scrollTop-m.clientHeight<120),be=qs(ec,'.lt-msg-body');if(typeof d.reasoningHtml==='string'&&d.reasoningHtml){var rb=qs(ec,'.lt-reasoning-body');if(!rb){var dt=el('details','lt-reasoning');add(dt,el('summary','','Suy lu\u1eadn'));rb=el('div','lt-reasoning-body');add(dt,rb);if(be)ec.insertBefore(dt,be);else add(ec,dt);}renderHtml(rb,tg.reasoningHtml,0,false);}if(be)renderHtml(be,tg.html||'',tg.strippedIframes||0,false);if(near&&m)m.scrollTop=m.scrollHeight;upd=true;}}if(!upd)renderFeed(false);});
esOn('page_resp',function(d){S.loadingOlder=false;if(d.chatId&&S.chatId&&d.chatId!==S.chatId)return;var ol=Array.isArray(d.messages)?d.messages:[],ex={},pre=[];for(var i=0;i<S.msgs.length;i++)ex[String(S.msgs[i].id)]=1;for(var j=0;j<ol.length;j++)if(!hasOwn(ex,String(ol[j].id)))pre.push(ol[j]);var m=$('lt_main'),ph=m?m.scrollHeight:0;S.msgs=pre.concat(S.msgs);S.hasOlder=Boolean(d.hasOlder);if(typeof d.oldestId==='number')S.oldestId=d.oldestId;renderFeed(false);if(m&&m.scrollHeight>ph)m.scrollTop+=m.scrollHeight-ph;});
esOn('chars_resp',function(d){S.chars=Array.isArray(d.items)?d.items:[];if(S.sheet==='lt_switch_sheet')renderSwitch();});
esOn('chats_resp',function(d){S.chats=Array.isArray(d.items)?d.items:[];if(S.sheet==='lt_switch_sheet')renderSwitch();});
esOn('mirror_resp',function(d){var p=(d&&d.data&&typeof d.data==='object')?d.data:d;if(!p||!S.mir.open||Number(p.mesId)!==S.mir.mesId||Number(p.iframeIdx)!==S.mir.idx)return;var mc=$('lt_mirror_css'),mr=$('lt_mirror_root');if(p.ok===false||p.error){if(mc)mc.textContent='';var e=String(p.error||'MIRROR_ERROR');setMirStatus((e==='CROSS_ORIGIN_IFRAME'?'Khung ngu\u1ed3n ngo\u00e0i (CROSS_ORIGIN_IFRAME) kh\u00f4ng th\u1ec3 ph\u1ea3n chi\u1ebfu':'Kh\u00f4ng th\u1ec3 ph\u1ea3n chi\u1ebfu ('+e+')')+MIR_HINT,'danger');return;}var te=$('lt_mirror_title');if(te&&p.title)te.textContent='\u229e '+stripCtrl(p.title);if(mc)mc.textContent=safeClientCss(p.css||'','mirror');if(mr)renderHtml(mr,p.html||'',0,true);setMirStatus('S\u1eb5n s\u00e0ng ('+Math.max(0,Number(p.interactiveCount)||0)+' n\u00fat t\u01b0\u01a1ng t\u00e1c)','info');});
esOn('cmd_ack',function(d){if(!d)return;var ho=Boolean(d.reqId&&hasOwn(S.ops,d.reqId));if(d.ok===false){if(ho)failOp(d.reqId,d.error||'Thao t\u00e1c th\u1ea5t b\u1ea1i');else if(S.mir.open&&d.reqId&&d.reqId===S.mir.reqId){var me=String(d.error||'L\u1ed7i khung t\u01b0\u01a1ng t\u00e1c');setMirStatus(me+MIR_HINT,'danger');showToast(me,'danger');}else if(d.error){var b=$('lt_banner');if(b){b.hidden=false;b.dataset.tone='warn';b.textContent=String(d.error);}showToast(String(d.error),'danger');}}else if(ho){var op=S.ops[d.reqId];delete S.ops[d.reqId];if(op.k==='chip'&&op.btn){op.btn.disabled=false;delete op.btn.dataset.busy;}else if(op.k==='swipe'){var swc=findCard(op.mid);if(swc){delete swc.dataset.busy;delete swc.dataset.swiping;}}}});
esOn('host_status',function(d){S.connOnce=true;if(d.online)setStatus('online');else if(d.reason&&/sleep|hidden|bg/i.test(String(d.reason)))setStatus('sleeping','Tab PC \u0111ang ng\u1ee7 n\u1ec1n \u2014 s\u1ebd t\u1ef1 n\u1ed1i l\u1ea1i');else setStatus('offline',OFF_MSG);});
es.addEventListener('revoked',function(){if(S.es!==es)return;closeStream();S.pairTok='';var rm='Phi\u00ean \u0111\u00e3 b\u1ecb ng\u1eaft t\u1eeb PC \u2014 qu\u00e9t l\u1ea1i m\u00e3 QR';setStatus('offline',rm);showPair(rm);});
es.addEventListener('error',function(){if(S.es!==es)return;if((!S.connOnce||es.readyState===2)&&!S.needPair&&!S.probing){S.probing=true;sendCmd('ping',{}).then(function(){S.probing=false;},function(){S.probing=false;});}else if(S.online)setStatus('sleeping','\u0110ang k\u1ebft n\u1ed1i l\u1ea1i v\u1edbi m\u00e1y ch\u1ee7...');});}
function submitPair(tok,pin,retry){var b={pairToken:tok};if(pin)b.pin=pin;return fetch(API+'/lite-pair',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':S.csrf},body:JSON.stringify(b)}).then(function(res){if(res.status===403&&!retry){S.pairTok=tok;return refreshCsrf().then(function(){return submitPair(tok,pin,true);});}return res.json().catch(function(){return {};}).then(function(d){if(res.ok&&d.ok){S.needPair=false;S.pinReq=false;S.pairTok='';var pc=$('lt_pair_close');if(pc)pc.hidden=false;closeSheets();setStatus(d.hostOnline?'online':'offline');connectStream(true);return;}if(res.status===429){showPair('Th\u1eed sai qu\u00e1 nhi\u1ec1u l\u1ea7n \u2014 vui l\u00f2ng th\u1eed l\u1ea1i sau'+(d.retryAfter?(' ('+d.retryAfter+'s)'):'')+'.');return;}if(d.error==='PIN_REQUIRED'||d.pinRequired){S.pinReq=true;S.pairTok=tok;showPair(d.error==='PIN_REQUIRED'?'PC y\u00eau c\u1ea7u m\u00e3 PIN 6 s\u1ed1 hi\u1ec3n th\u1ecb tr\u00ean SillyTavern.':'M\u00e3 PIN kh\u00f4ng \u0111\u00fang \u2014 ki\u1ec3m tra l\u1ea1i 6 ch\u1eef s\u1ed1 tr\u00ean PC.');return;}S.pairTok='';showPair('M\u00e3 gh\u00e9p \u0111\u00f4i kh\u00f4ng h\u1ee3p l\u1ec7 ho\u1eb7c \u0111\u00e3 h\u1ebft h\u1ea1n \u2014 qu\u00e9t l\u1ea1i m\u00e3 QR tr\u00ean PC.');});}).catch(function(){showPair('Kh\u00f4ng th\u1ec3 k\u1ebft n\u1ed1i t\u1edbi m\u00e1y ch\u1ee7 \u0111\u1ec3 gh\u00e9p \u0111\u00f4i.');});}
function sendAction(){if(S.gen){sendCmd('stop',{});return;}var inp=$('lt_input');if(!inp||S.comp||S.sending)return;var txt=inp.value;if(!txt||!txt.trim())return;var r=nextReq(),oid='opt_'+r;if(S.dTimer){clearTimeout(S.dTimer);S.dTimer=null;}inp.value='';lsDel(draftKey());autoGrow();S.ops[r]={k:'send',oid:oid,txt:txt,cid:S.chatId};S.msgs.push({id:oid,name:'B\u1ea1n',avatar:'',isUser:true,isSystem:false,sendDate:'',swipeId:0,swipeCount:1,html:'',textFallback:txt,scopedCss:'',reasoningHtml:'',strippedIframes:0,optimistic:true,reqId:r});renderFeed(true);S.sending=true;sendCmd('send',{text:txt},false,r).then(function(res){S.sending=false;if(!res||!res.ok)failOp(r,(res&&res.error)||'Kh\u00f4ng th\u1ec3 g\u1eedi tin nh\u1eafn');},function(){S.sending=false;failOp(r,NET_MSG);});}
function syncVv(){if(S.vvRaf||!W.visualViewport)return;S.vvRaf=true;requestAnimationFrame(function(){S.vvRaf=false;var h=Math.round(W.visualViewport.height||0);if(h>200)D.documentElement.style.setProperty('--lt-vv-height',h+'px');});}
function mirHit(ev){if(!S.mir.open||!ev.target||!ev.target.closest)return null;var tg=ev.target.closest('[data-st-m-id]');if(!tg||tg.disabled)return null;var tid=ga(tg,'data-st-m-id');if(!tid||!/^m\\d{1,3}$/.test(tid))return null;var tag=String(tg.tagName||'').toLowerCase(),tp=tag==='input'?String(ga(tg,'type')||'text').toLowerCase():'';return {el:tg,tid:tid,tag:tag,tp:tp};}
function wireEvents(){
on($('lt_btn_mvu'),'click',function(){renderMvu();openSheet('lt_mvu_sheet');});
on($('lt_btn_switch'),'click',function(){openSheet('lt_switch_sheet');renderSwitch();sendCmd(S.tab==='chars'?'list_chars':'list_chats',{});});
on($('lt_btn_menu'),'click',function(ev){ev.stopPropagation();var m=$('lt_menu');if(m)m.hidden=!m.hidden;});
on(D,'click',function(ev){var m=$('lt_menu');if(m&&!m.hidden&&ev.target&&ev.target.closest&&!ev.target.closest('#lt_menu')&&!ev.target.closest('#lt_btn_menu'))closeMenu();});
on($('lt_toggle_theme'),'click',function(){applyThemeMode(S.mode==='st'?'light':(S.mode==='light'?'dark':'st'));closeMenu();});
on($('lt_toggle_full_bg'),'click',function(){applyFullBg(!S.fullBg);closeMenu();});
on($('lt_toggle_ext_img'),'click',function(){applyExtPref(!S.hideExt);updTopBar();renderFeed(false);if(S.sheet==='lt_switch_sheet')renderSwitch();closeMenu();});
on($('lt_btn_disconnect'),'click',function(){closeMenu();closeStream();S.pairTok='';showPair('\u0110\u00e3 ng\u1eaft k\u1ebft n\u1ed1i \u2014 qu\u00e9t m\u00e3 QR tr\u00ean PC \u0111\u1ec3 k\u1ebft n\u1ed1i l\u1ea1i.');});
on($('lt_load_older'),'click',function(){if(!S.hasOlder||S.loadingOlder)return;S.loadingOlder=true;renderFeed(false);sendCmd('load_older',{beforeId:S.oldestId});});
on($('lt_backdrop'),'click',function(){if(S.sheet!=='lt_pair_sheet')closeSheets();});
var cl=qsa(D,'[data-close-sheet]');for(var i=0;i<cl.length;i++)on(cl[i],'click',function(){if(S.sheet==='lt_pair_sheet'&&S.needPair)return;closeSheets();});
on($('lt_mvu_search'),'input',renderMvu);
on($('lt_switch_search'),'input',renderSwitch);
on($('lt_tab_chars'),'click',function(){S.tab='chars';renderSwitch();sendCmd('list_chars',{});});
on($('lt_tab_chats'),'click',function(){S.tab='chats';renderSwitch();sendCmd('list_chats',{});});
on($('lt_btn_new_chat'),'click',function(){closeSheets();sendCmd('new_chat',{});showToast('\u0110ang t\u1ea1o \u0111o\u1ea1n chat m\u1edbi...');});
on($('lt_mirror_close'),'click',closeSheets);
on($('lt_mirror_refresh'),'click',function(){if(!S.mir.open)return;var r=nextReq(),m0=S.mir.mesId,i0=S.mir.idx;S.mir.reqId=r;setMirStatus('\u0110ang t\u1ea3i t\u1eeb PC...','info');sendCmd('mirror_open',{mesId:m0,iframeIdx:i0},false,r).then(function(res){if((!res||!res.ok)&&S.mir.open&&S.mir.mesId===m0&&S.mir.idx===i0)setMirStatus(res&&res.status===503?'PC \u0111ang ngo\u1ea1i tuy\u1ebfn (HOST_OFFLINE)'+MIR_HINT:'Kh\u00f4ng th\u1ec3 t\u1ea3i khung t\u01b0\u01a1ng t\u00e1c'+MIR_HINT,'danger');});});
var mr=$('lt_mirror_root');
on(mr,'compositionstart',function(){S.mComp=true;});
on(mr,'compositionend',function(){S.mComp=false;});
on(mr,'click',function(ev){var h=mirHit(ev);if(!h||h.tag==='select'||h.tag==='textarea'||(h.tag==='input'&&h.tp!=='button'&&h.tp!=='submit'))return;if(h.tag==='a')ev.preventDefault();sendMirAct(h.tid,'click',undefined,h.el);});
on(mr,'change',function(ev){var h=mirHit(ev);if(!h||(h.tag!=='select'&&!(h.tag==='input'&&(h.tp==='checkbox'||h.tp==='radio'||h.tp==='range'))))return;sendMirAct(h.tid,'change',(h.tp==='checkbox'||h.tp==='radio')?Boolean(h.el.checked):String(h.el.value||''),h.el);});
on(mr,'input',function(ev){if(S.mComp||(ev&&ev.isComposing))return;var h=mirHit(ev);if(!h||(h.tag!=='textarea'&&!(h.tag==='input'&&(h.tp==='text'||h.tp==='number'||h.tp==='search'))))return;var nv=String(h.el.value||'');if(S.mir.iTimer)clearTimeout(S.mir.iTimer);S.mir.iTimer=setTimeout(function(){S.mir.iTimer=null;sendMirAct(h.tid,'input',nv,h.el);},180);});
on($('lt_pair_submit'),'click',function(){var pi=$('lt_pin_input'),ti=$('lt_token_input'),tok=S.pairTok||(ti?ti.value.trim():''),pin=pi?pi.value.trim():'';if(!tok){showPair('Vui l\u00f2ng qu\u00e9t m\u00e3 QR ho\u1eb7c nh\u1eadp m\u00e3 gh\u00e9p \u0111\u00f4i t\u1eeb PC.');return;}submitPair(tok,pin);});
on($('lt_qr_toggle'),'click',function(){S.qrCol=!S.qrCol;renderQr();});
var inp=$('lt_input');
on(inp,'compositionstart',function(){S.comp=true;});
on(inp,'compositionend',function(){S.comp=false;autoGrow();schedDraft();});
on(inp,'input',function(ev){if(S.comp||(ev&&ev.isComposing))return;autoGrow();schedDraft();});
on(inp,'keydown',function(ev){if(S.comp||ev.isComposing)return;if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();sendAction();}});
on($('lt_send_btn'),'click',sendAction);
if(W.visualViewport){on(W.visualViewport,'resize',syncVv);on(W.visualViewport,'scroll',syncVv);syncVv();}
on(D,'visibilitychange',function(){if(D.visibilityState==='hidden'){S.hidAt=Date.now();return;}if(D.visibilityState==='visible'){var dur=S.hidAt?(Date.now()-S.hidAt):0;S.hidAt=0;if(!S.needPair&&(!S.es||S.es.readyState===2||dur>=5000))connectStream(true);}});
on(W,'pageshow',function(ev){if(!S.needPair&&((ev&&ev.persisted)||!S.es||S.es.readyState===2))connectStream(true);});
}
function boot(){
var sm=lsGet(MODE_KEY),lt=lsGet(THEME_KEY);
applyThemeMode((sm==='st'||sm==='light'||sm==='dark')?sm:(lt==='light'||lt==='dark'?lt:'st'));
applyFullBg(lsGet(FBG_KEY)==='1');
applyExtPref(lsGet(EXT_KEY)==='1');
wireEvents();
var m=String(location.hash||'').match(/(?:^|[#&])t=([^&]+)/),tok='';
if(m){try{tok=decodeURIComponent(m[1]);}catch(_){tok=m[1];}}
if(tok&&history&&typeof history.replaceState==='function')history.replaceState(null,'',location.pathname);
refreshCsrf().then(function(){if(tok){S.pairTok=tok;submitPair(tok,'');}else connectStream(false);});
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
 * Renders the self-contained < 72 KB /lite Companion HTML document with strict CSP nonce attributes.
 * @param {{ nonce?: string, version?: string }} [options]
 * @returns {string}
 */
export function renderLiteCompanionPage({ nonce = '', version = '15.1.0' } = {}) {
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
        `<style id="lt_theme_css" nonce="${safeNonce}"></style>`,
        `<style id="lt_card_css" nonce="${safeNonce}"></style>`,
        `<style id="lt_mirror_css" nonce="${safeNonce}"></style>`,
        '</head>',
        '<body>',
        '<div id="lt_bg_layer" class="lt-bg-layer" aria-hidden="true"></div>',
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
        '<button id="lt_toggle_theme" class="lt-btn lt-menu-item" type="button">Giao diện: Theo PC</button>',
        '<button id="lt_toggle_full_bg" class="lt-btn lt-menu-item" type="button">Ảnh nền PC: Gọn (60 FPS)</button>',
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
        '<div id="lt_toast" class="lt-toast" role="status" aria-live="polite" hidden></div>',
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
        '<div id="lt_chats_bar" class="lt-chats-bar" hidden>',
        '<button id="lt_btn_new_chat" class="lt-btn lt-btn-accent lt-new-chat-btn" type="button">+ Chat mới</button>',
        '</div>',
        '<input id="lt_switch_search" class="lt-search" type="search" placeholder="Tìm nhân vật hoặc đoạn chat...">',
        '<div id="lt_switch_list" class="lt-switch-list"></div>',
        '</div>',
        '</section>',
        '<section id="lt_mirror_sheet" class="lt-sheet" role="dialog" aria-modal="true" aria-label="Khung tương tác từ PC">',
        '<div class="lt-sheet-head">',
        '<span id="lt_mirror_title" class="lt-sheet-title">⊞ Khung tương tác</span>',
        '<div class="lt-mirror-head-actions">',
        '<button id="lt_mirror_refresh" class="lt-btn lt-btn-ghost" type="button" aria-label="Làm mới">↻ Làm mới</button>',
        '<a id="lt_mirror_full" class="lt-btn lt-btn-ghost" href="/" target="_blank" rel="noopener noreferrer">Mở ST gốc</a>',
        '<button id="lt_mirror_close" class="lt-btn lt-btn-ghost" type="button" aria-label="Đóng">✕ Đóng</button>',
        '</div>',
        '</div>',
        '<div id="lt_mirror_status" class="lt-mirror-status">Đang tải từ PC...</div>',
        '<div class="lt-sheet-body">',
        '<div id="lt_mirror_root" class="lt-mirror-root"></div>',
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
        renderLiteCompanionPage({ nonce: '0123456789abcdef0123456789abcdef', version: '15.1.0' }),
        'utf8',
    );
}
