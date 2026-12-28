






import { LOCALES } from "@/i18n/config";
import type { NativeQueryRequest } from "./contracts.gen";
import { annotate, SOURCE_MARK } from "./assistant/page-source";
import { parsePngDataUrl } from "./data-app-export";
import {
  buildCsp,
  componentsOf,
  currentLibs,
  styleOf,
  usesComponents,
  type PageComponent,
  type PageLib,
} from "./page-kit";

export const SANDBOX = "allow-scripts allow-modals";

export const SANDBOX_NO_EXPORT = "allow-scripts";







export const FORMAT_JS = String.raw`function sp(v){var t=String(v).trim();if(!/^[+-]?\d*(\.\d*)?$/.test(t)||t===""||t==="+"||t==="-")return null;var p=t.replace(/^[+-]/,"").split(".");return{s:t.charAt(0)==="-"?"-":"",i:p[0]===""?"0":p[0],f:p[1]||""}}function amount(v,scale){if(v===null||v===undefined||v==="")return"\u2014";var p=sp(v);if(!p)return String(v);var f=p.f;if(scale===null||scale===undefined){f=f.replace(/0+$/,"")}else if(scale<=0){f=""}else{f=f.length>=scale?f.slice(0,scale):f+new Array(scale-f.length+1).join("0")}var h=p.i.replace(/\B(?=(\d{3})+(?!\d))/g,",");var b=f===""?h:h+"."+f;if(p.s==="-"&&/^[0,]*(\.0*)?$/.test(b))return b;return p.s+b}function percent(v){if(v===null||v===undefined||v==="")return"\u2014";var p=sp(v);if(!p)return String(v);var i=(p.i+(p.f.slice(0,2)+"00").slice(0,2)).replace(/^0+(?=\d)/,"");return amount(p.s+i+"."+p.f.slice(2),2)+"%"}`;





export const CHART_JS = String.raw`var themed=false;function szChart(el,options){var e=window.echarts;if(!e)throw new Error("页面没有引入 echarts：把 page_kit 给的 echarts 标签放进 <head>");var theme=window.__shuziTheme;if(theme&&!themed){e.registerTheme("shuzi",theme);themed=true}var chart=e.init(el,theme?"shuzi":null,options);if(window.ResizeObserver)new window.ResizeObserver(function(){chart.resize()}).observe(el);return chart}`;






const SCROLL_JS = String.raw`var scSpots=new Map(),scHidden=false;window.addEventListener("scroll",function(e){if(scHidden||!document.documentElement.getClientRects().length)return;var el=e.target===document?document.scrollingElement:e.target;if(el&&el.nodeType===1)scSpots.set(el,[el.scrollLeft,el.scrollTop])},true);function scShown(on){if(!on){scHidden=true;return}if(!scHidden)return;function put(){scSpots.forEach(function(p,el){if(el.isConnected)el.scrollTo({left:p[0],top:p[1],behavior:"instant"});else scSpots.delete(el)})}put();requestAnimationFrame(function(){put();requestAnimationFrame(function(){scHidden=false})})}`;

/**
 * 拾取模式（设计 §7；代码阅读设计 §6 的改进）：宿主发 `{type:"shuzi:pick", mode:"click"|"box"|null, gen}`，页面里高亮 / 框选、
 * 把点中的元素发回去（带上 `gen`，宿主丢掉代号对不上的晚到结果）。在隔离框里跑，和宿主只用 postMessage 说话，
 * **只发位置线索、可见文字、源码位置编号和少量计算后样式，不发整段 HTML、不发数据行**（图卡截图是 ECharts 自己画的 PNG，
 * 宿主默认不用、用户勾「附上截图」才带）。
 *
 * 改编自 Orca（MIT，Copyright (c) 2026 Lovecast Inc.）`src/main/browser/element-grab/grab-guest-*.ts`：
 * 高亮层是 **closed shadow root** 里的一层，能用 `popover="manual"` 就进 **top layer**（页面的样式碰不到、模态框和全屏元素盖不住它），
 * 不支持 popover 的浏览器退回普通的 fixed 层；选择器（稳定的类名、`querySelectorAll` 唯一就停，只在不唯一时补 `:nth-of-type`，
 * 我们保留“有图卡就以 `[data-card=…]` 为根”）、16 项计算后样式（略去默认值）、无障碍名、像密钥的 id / 类名不用。
 * 键盘：↑ 选父级、↓ 回到刚才的子级、Enter 选中当前高亮；Shift+点击累加（最多 8 个）；Alt 照旧钻进图卡；Esc 退出。
 * 监听挂在 window 的捕获阶段（点击不会再触发页面自己的处理）；退出时把监听、观察器、rAF、高亮层、光标样式都清干净，
 * 不留一个盖住页面的层。ES5 写法；不许出现反引号和 `${`（这是个 String.raw 模板）。
 */
const PICK_JS = String.raw`var pkMode=null,pkGen=0,pkHost=null,pkLayer=null,pkHi=null,pkTag=null,pkStyle=null,pkBox=null,pkFrom=null,pkRaw=null,pkCur=null,pkTrail=[],pkSel=[],pkSelBoxes=[],pkRaf=0,pkHandlers=[];
var PK_STYLE_PROPS=["display","position","width","height","margin","padding","color","background-color","border","border-radius","font-family","font-size","font-weight","line-height","text-align","z-index"];
var PK_SECRET=["access_token","auth_token","api_key","apikey","client_secret","x-amz-","session_id","sessionid","csrf","secret","password","passwd","token"];
function pkSecret(v){if(!v)return false;var l=String(v).toLowerCase(),i;for(i=0;i<PK_SECRET.length;i++)if(l.indexOf(PK_SECRET[i])>=0)return true;return false}
function pkClip(s,n){s=s==null?"":String(s);return s.length>n?s.slice(0,n):s}
function pkText(el){var t=el.innerText;if(typeof t!=="string"||!t)t=el.textContent||"";return t.replace(/\s+/g," ").trim().slice(0,200)}
function pkAttr(name,value){return "["+name+'="'+String(value).replace(/\\/g,"\\\\").replace(/"/g,'\\"')+'"]'}
function pkEsc(v){if(window.CSS&&CSS.escape)return CSS.escape(v);return String(v).replace(/[^a-zA-Z0-9_-]/g,function(c){return "\\"+c})}
function pkCardOf(el){var n=el;while(n&&n.nodeType===1){if(n.getAttribute&&n.getAttribute("data-card"))return n;n=n.parentNode}return null}
function pkHashy(v){return /^[A-Za-z0-9_-]{12,}$/.test(v)&&/\d/.test(v)&&/[A-Z]/.test(v)}
function pkClasses(el){var out=[],i,c;if(!el.classList)return out;for(i=0;i<el.classList.length&&out.length<2;i++){c=el.classList[i];if(!c||c.length>60||pkSecret(c)||/^css-[a-z0-9]+$/i.test(c)||pkHashy(c)||c.indexOf(":")>=0)continue;out.push(c)}return out}
function pkPart(el){var c=el.getAttribute("data-card");if(c)return pkAttr("data-card",c);var tag=el.tagName.toLowerCase();if(el.id&&!pkSecret(el.id))return tag+"#"+pkEsc(el.id);var cls=pkClasses(el),s=tag,i;for(i=0;i<cls.length;i++)s+="."+pkEsc(cls[i]);return s}
function pkUnique(sel){try{return document.querySelectorAll(sel).length===1}catch(x){return false}}
function pkNth(el){var i=1,s=el.previousElementSibling;while(s){if(s.tagName===el.tagName)i++;s=s.previousElementSibling}if(i>1)return ":nth-of-type("+i+")";s=el.nextElementSibling;while(s){if(s.tagName===el.tagName)return ":nth-of-type(1)";s=s.nextElementSibling}return ""}
function pkPath(el){var parts=[],cur=el,part,sel,inCard=!!pkCardOf(el);while(cur&&cur.nodeType===1&&cur!==document.body&&cur!==document.documentElement&&parts.length<10){part=pkPart(cur);if(!cur.getAttribute("data-card")&&(inCard||!pkUnique([part].concat(parts).join(" > "))))part+=pkNth(cur);parts.unshift(part);sel=parts.join(" > ");if(cur.getAttribute("data-card")||(!inCard&&pkUnique(sel)))return pkClip(sel,700);cur=cur.parentElement}return pkClip(parts.join(" > ")||el.tagName.toLowerCase(),700)}
function pkStyles(el){var out={},cs,i,p,v;try{cs=getComputedStyle(el)}catch(x){return out}for(i=0;i<PK_STYLE_PROPS.length;i++){p=PK_STYLE_PROPS[i];v=cs.getPropertyValue(p)||"";if(!v||v==="auto"||v==="normal"||(p==="position"&&v==="static")||(p==="display"&&v==="inline")||(p==="background-color"&&(v==="transparent"||v==="rgba(0, 0, 0, 0)"))||(p==="border"&&/^0px/.test(v))||((p==="margin"||p==="padding")&&v==="0px"))continue;out[p]=pkClip(v,120)}return out}
function pkName(el){var a=el.getAttribute("aria-label"),by=el.getAttribute("aria-labelledby"),tag=el.tagName.toLowerCase(),parts,i,r,names=[];if(a)return a;if(by){parts=by.split(/\s+/);for(i=0;i<parts.length&&i<5;i++){r=document.getElementById(parts[i]);if(r)names.push(pkText(r).slice(0,100))}if(names.length)return names.join(" ")}if(tag==="button"||tag==="a"||tag==="label")return pkText(el).slice(0,100);return el.getAttribute("title")||el.getAttribute("alt")||""}
function pkShot(el){try{if(!el.getAttribute("data-card")||!window.echarts)return "";var dom=el.querySelector("[_echarts_instance_]"),chart=dom&&window.echarts.getInstanceByDom(dom),url;if(!chart)return "";url=chart.getDataURL({type:"png",pixelRatio:1,backgroundColor:"#fff"});return typeof url==="string"&&url.length<=2800000?url:""}catch(x){return ""}}
function pkItem(el){var card=pkCardOf(el),r=el.getBoundingClientRect(),item={path:pkPath(el),tag:String(el.tagName).toLowerCase(),text:pkText(el),rect:{x:r.left,y:r.top,width:r.width,height:r.height}},title,src,comp,role,name,shot;item.selector=item.path;if(card){item.card=card.getAttribute("data-card");title=card.getAttribute("data-card-title");if(title)item.title=title}src=el.closest?el.closest("[data-sz-src]"):null;if(src)item.src=src.getAttribute("data-sz-src");comp=el.getAttribute("data-sz");if(comp)item.component=comp;role=el.getAttribute("role");if(role)item.role=pkClip(role,32);name=pkName(el);if(name&&!pkSecret(name))item.name=pkClip(String(name).replace(/\s+/g," ").trim(),200);item.styles=pkStyles(el);shot=pkShot(el);if(shot)item.image=shot;return item}
function pkTarget(raw,alt){if(!raw||raw.nodeType!==1||raw===document.documentElement||raw===pkHost)return null;if(!alt){var c=pkCardOf(raw);if(c)return c}return raw}
function pkLabel(el){var title=el.getAttribute("data-card-title"),card=el.getAttribute("data-card");if(title)return title;if(card)return card;return String(el.tagName).toLowerCase()+(el.id?"#"+el.id:"")}
function pkState(){if(!pkHost)return;var s=[];if(pkHi&&pkHi.style.display==="block")s.push("highlight");if(pkBox)s.push("box");if(pkSel.length)s.push("selected");pkHost.setAttribute("data-shuzi-pick-state",s.join(" "))}
function pkRaise(){if(!pkLayer||!pkLayer.showPopover)return;try{if(pkLayer.matches(":popover-open"))pkLayer.hidePopover();pkLayer.showPopover()}catch(x){}}
function pkEnsure(){if(pkHost)return;pkHost=document.createElement("div");pkHost.setAttribute("data-shuzi-pick","layer");pkHost.style.cssText="position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647";var root=pkHost.attachShadow?pkHost.attachShadow({mode:"closed"}):pkHost;pkLayer=document.createElement("div");pkLayer.style.cssText="position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none";if(pkLayer.showPopover)pkLayer.setAttribute("popover","manual");pkHi=document.createElement("div");pkHi.style.cssText="position:fixed;display:none;pointer-events:none;box-sizing:border-box;border:2px solid #2563eb;background:rgba(37,99,235,.08);border-radius:4px";pkTag=document.createElement("span");pkTag.style.cssText="position:absolute;left:-2px;max-width:320px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding:1px 6px;font:12px/18px system-ui,sans-serif;color:#fff;background:#2563eb;border-radius:3px";pkHi.appendChild(pkTag);pkLayer.appendChild(pkHi);root.appendChild(pkLayer);document.documentElement.appendChild(pkHost);pkRaise()}
function pkPlace(box,el){var r=el.getBoundingClientRect(),st=box.style;st.left=r.left+"px";st.top=r.top+"px";st.width=r.width+"px";st.height=r.height+"px";return r}
function pkMark(el){pkCur=el||null;if(!el){if(pkHi)pkHi.style.display="none";pkState();return}pkEnsure();if(document.querySelector&&(function(){try{return document.querySelector(":modal, :fullscreen")}catch(x){return null}})())pkRaise();var r=pkPlace(pkHi,el);pkHi.style.display="block";var role=el.getAttribute("role"),bits=[pkLabel(el)];if(!el.getAttribute("data-card"))bits.push(String(el.tagName).toLowerCase()+(role?" role="+role:""));bits.push(Math.round(r.width)+"×"+Math.round(r.height));pkTag.textContent=bits.join(" · ");pkTag.style.top=r.top<24?"2px":"-22px";pkState()}
function pkDrawSel(){var i,b;for(i=0;i<pkSelBoxes.length;i++)if(pkSelBoxes[i].parentNode)pkSelBoxes[i].parentNode.removeChild(pkSelBoxes[i]);pkSelBoxes=[];if(!pkSel.length){pkState();return}pkEnsure();for(i=0;i<pkSel.length;i++){b=document.createElement("div");b.style.cssText="position:fixed;pointer-events:none;box-sizing:border-box;border:2px solid #f97316;border-radius:4px;background:rgba(249,115,22,.06)";pkPlace(b,pkSel[i]);pkLayer.appendChild(b);pkSelBoxes.push(b)}pkState()}
function pkFollow(){if(pkRaf)return;pkRaf=requestAnimationFrame(function(){pkRaf=0;var i;for(i=0;i<pkSelBoxes.length&&i<pkSel.length;i++)pkPlace(pkSelBoxes[i],pkSel[i]);if(pkCur&&pkHi&&pkHi.style.display==="block")pkMark(pkCur)})}
function pkSwallow(e){if(e.preventDefault)e.preventDefault();if(e.stopPropagation)e.stopPropagation();if(e.stopImmediatePropagation)e.stopImmediatePropagation()}
function pkSend(els){var items=[],i;for(i=0;i<els.length&&i<8;i++)items.push(pkItem(els[i]));if(items.length)parent.postMessage({type:"shuzi:picked",gen:pkGen,items:items},"*")}
function pkChoose(el,add){var at=pkSel.indexOf(el);if(add){if(at>=0)pkSel.splice(at,1);else if(pkSel.length<8)pkSel.push(el)}else pkSel=[el];pkDrawSel();if(pkSel.length)pkSend(pkSel)}
function pkListen(type,fn,target){(target||window).addEventListener(type,fn,true);pkHandlers.push([type,fn,target||window])}
function pkHit(a,b){return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top}
function pkInside(rect){var out=[],cards=document.querySelectorAll("[data-card]"),i,list;for(i=0;i<cards.length;i++)if(pkHit(cards[i].getBoundingClientRect(),rect))out.push(cards[i]);if(out.length)return out;list=(document.querySelector("main")||document.body).children;for(i=0;i<list.length;i++)if(pkHit(list[i].getBoundingClientRect(),rect))out.push(list[i]);return out}
function pkBoxRect(e){var x=pkFrom.x,y=pkFrom.y,l=Math.min(x,e.clientX),t=Math.min(y,e.clientY);return{left:l,top:t,right:Math.max(x,e.clientX),bottom:Math.max(y,e.clientY)}}
function pkDrawBox(rect){pkEnsure();if(!pkBox){pkBox=document.createElement("div");pkBox.style.cssText="position:fixed;pointer-events:none;box-sizing:border-box;border:1px dashed #2563eb;background:rgba(37,99,235,.1)";pkLayer.appendChild(pkBox)}var st=pkBox.style;st.left=rect.left+"px";st.top=rect.top+"px";st.width=(rect.right-rect.left)+"px";st.height=(rect.bottom-rect.top)+"px";pkState()}
function pkDropBox(){if(pkBox&&pkBox.parentNode)pkBox.parentNode.removeChild(pkBox);pkBox=null;pkFrom=null;pkState()}
function pkTyping(){var t=document.activeElement,tag=t&&t.tagName;return tag==="INPUT"||tag==="TEXTAREA"||tag==="SELECT"||!!(t&&t.isContentEditable)}
function pkStop(){var i,h;for(i=0;i<pkHandlers.length;i++){h=pkHandlers[i];h[2].removeEventListener(h[0],h[1],true)}pkHandlers=[];if(pkRaf)cancelAnimationFrame(pkRaf);pkRaf=0;pkFrom=null;pkBox=null;if(pkLayer&&pkLayer.hidePopover){try{if(pkLayer.matches(":popover-open"))pkLayer.hidePopover()}catch(x){}}if(pkHost&&pkHost.parentNode)pkHost.parentNode.removeChild(pkHost);if(pkStyle&&pkStyle.parentNode)pkStyle.parentNode.removeChild(pkStyle);pkHost=pkLayer=pkHi=pkTag=pkStyle=pkRaw=pkCur=null;pkTrail=[];pkSel=[];pkSelBoxes=[];pkMode=null}
function pkStart(mode){pkMode=mode;pkStyle=document.createElement("style");pkStyle.setAttribute("data-shuzi-pick","style");pkStyle.textContent="*{cursor:crosshair !important;user-select:none !important}";document.documentElement.appendChild(pkStyle);pkEnsure();
pkListen("keydown",function(e){if(e.key==="Escape"){pkSwallow(e);pkStop();parent.postMessage({type:"shuzi:pick-end",gen:pkGen},"*");return}if(mode!=="click"||pkTyping())return;if(e.key==="Alt"&&pkRaw){pkMark(pkTarget(pkRaw,true));return}if(e.key==="ArrowUp"&&pkCur){var p=pkCur.parentElement;if(p&&p!==document.body&&p!==document.documentElement){pkSwallow(e);pkTrail.push(pkCur);pkMark(p)}return}if(e.key==="ArrowDown"&&pkTrail.length){pkSwallow(e);pkMark(pkTrail.pop());return}if(e.key==="Enter"&&pkCur){pkSwallow(e);pkChoose(pkCur,e.shiftKey)}});
pkListen("scroll",pkFollow);pkListen("resize",pkFollow);pkListen("fullscreenchange",pkRaise,document);
if(mode==="click"){
pkListen("keyup",function(e){if(e.key==="Alt"&&pkRaw)pkMark(pkTarget(pkRaw,false))});
pkListen("mousemove",function(e){if(e.target===pkRaw)return;pkRaw=e.target;pkTrail=[];pkMark(pkTarget(pkRaw,e.altKey))});
pkListen("mouseout",function(e){if(!e.relatedTarget){pkRaw=null;pkTrail=[];pkMark(null)}});
pkListen("mousedown",pkSwallow);pkListen("mouseup",pkSwallow);pkListen("dblclick",pkSwallow);pkListen("contextmenu",function(e){if(e.button!==-1)pkSwallow(e)});
pkListen("click",function(e){if(e.detail===0)return;pkSwallow(e);var el=pkTrail.length&&pkCur?pkCur:pkTarget(e.target,e.altKey);if(el)pkChoose(el,e.shiftKey)})
}else{
pkListen("mousedown",function(e){pkSwallow(e);if(e.button===0){pkFrom={x:e.clientX,y:e.clientY};pkDrawBox(pkBoxRect(e))}});
pkListen("mousemove",function(e){if(pkFrom){pkSwallow(e);pkDrawBox(pkBoxRect(e))}});
pkListen("mouseup",function(e){if(!pkFrom)return;pkSwallow(e);var rect=pkBoxRect(e);pkDropBox();if(rect.right-rect.left>=4||rect.bottom-rect.top>=4){pkSel=pkInside(rect).slice(0,8);pkDrawSel();pkSend(pkSel)}});
pkListen("click",pkSwallow)
}}
function pkSet(mode,gen){if(pkMode)pkStop();pkGen=typeof gen==="number"&&isFinite(gen)?gen:0;if(mode==="click"||mode==="box")pkStart(mode)}
function pkFind(src,sel){var el=null;if(typeof src==="string"&&/^n\d{1,6}$/.test(src))el=document.querySelector('[data-sz-src="'+src+'"]');if(!el&&typeof sel==="string"&&sel.length<=700){try{el=document.querySelector(sel)}catch(x){el=null}}return el}
function pkShotAny(el){var url=pkShot(el);if(url)return Promise.resolve(url);var h=window.htmlToImage;if(!h||!h.toPng)return Promise.resolve("");try{return h.toPng(el,{skipFonts:true,pixelRatio:1,cacheBust:false,backgroundColor:"#fff",filter:function(n){return !(n.getAttribute&&(n.getAttribute("data-shuzi-pick")||n.getAttribute("data-shuzi-edit")))}}).then(function(u){return typeof u==="string"&&u.length<=2800000?u:""},function(){return ""})}catch(x){return Promise.resolve("")}}
var pkNotes=[],pkNoteHost=null,pkNoteLayer=null,pkNoteRaf=0,pkNoteOn=false;
function pkNoteDraw(){pkNoteRaf=0;if(!pkNoteLayer)return;var html="",i,n,el,r;for(i=0;i<pkNotes.length;i++){n=pkNotes[i];el=pkFind(n.src,n.selector);if(!el)continue;r=el.getBoundingClientRect();if(!r.width&&!r.height)continue;html+='<div style="position:fixed;box-sizing:border-box;pointer-events:none;left:'+r.left+"px;top:"+r.top+"px;width:"+r.width+"px;height:"+r.height+'px;border:1.5px dashed #f97316;border-radius:4px"></div><span style="position:fixed;pointer-events:none;left:'+Math.max(0,r.left-9)+"px;top:"+Math.max(0,r.top-9)+'px;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px;background:#f97316;color:#fff;font:600 11px/18px system-ui,sans-serif;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.25)">'+n.n+"</span>"}pkNoteLayer.innerHTML=html}
function pkNoteFollow(){if(!pkNoteRaf)pkNoteRaf=requestAnimationFrame(pkNoteDraw)}
function pkSetNotes(list){var i,n,out=[];if(Array.isArray(list))for(i=0;i<list.length&&out.length<20;i++){n=list[i];if(n&&typeof n.n==="number"&&isFinite(n.n))out.push({n:Math.floor(n.n),src:n.src,selector:n.selector})}pkNotes=out;if(!out.length){if(pkNoteHost&&pkNoteHost.parentNode)pkNoteHost.parentNode.removeChild(pkNoteHost);pkNoteHost=pkNoteLayer=null;if(pkNoteOn){window.removeEventListener("scroll",pkNoteFollow,true);window.removeEventListener("resize",pkNoteFollow,true);pkNoteOn=false}return}if(!pkNoteHost){pkNoteHost=document.createElement("div");pkNoteHost.setAttribute("data-shuzi-pick","notes");pkNoteHost.style.cssText="position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483646";var root=pkNoteHost.attachShadow?pkNoteHost.attachShadow({mode:"closed"}):pkNoteHost;pkNoteLayer=document.createElement("div");root.appendChild(pkNoteLayer);document.documentElement.appendChild(pkNoteHost)}if(!pkNoteOn){window.addEventListener("scroll",pkNoteFollow,true);window.addEventListener("resize",pkNoteFollow,true);pkNoteOn=true}pkNoteDraw()}`;









const EDIT_JS = String.raw`var edOn=false,edSel=null,edHoverBox=null,edSelBox=null,edRemote=null,edHandlers=[],edEditing=null,edBefore="",edText={},edBadges=null,edDrag=null,edLine=null,edGhost=null,edRaf=0,edRefs=[];
function edSrcOf(el){var n=el;while(n&&n.nodeType===1){if(n.getAttribute("data-sz-src"))return n;n=n.parentNode}return null}
function edOwn(el){var n=el;while(n&&n.nodeType===1){if(n.getAttribute&&n.getAttribute("data-shuzi-edit"))return n;n=n.parentNode}return null}
function edDeep(e){var p=e.composedPath?e.composedPath():null,t=p&&p.length?p[0]:e.target;return t&&t.nodeType===1?t:e.target}
function edTarget(raw,alt){if(!raw||raw.nodeType!==1||edOwn(raw))return null;if(alt)return raw;var c=pkCardOf(raw);if(c&&c.getAttribute("data-sz-src"))return c;return edSrcOf(raw)}
function edRef(el){var i;for(i=0;i<edRefs.length;i++)if(edRefs[i]===el)return "r"+(i+1);if(edRefs.length>=500)edRefs.shift();edRefs.push(el);return "r"+edRefs.length}
function edFind(key){key=String(key||"");if(/^r\d{1,6}$/.test(key)){var el=edRefs[Number(key.slice(1))-1];return el&&el.isConnected?el:null}return document.querySelector('[data-sz-src="'+key.replace(/[^a-z0-9]/g,"")+'"]')}
function edLock(el){if(el.getRootNode&&el.getRootNode()!==document)return "shadow";if(!el.getAttribute("data-sz-src")){var n=el.parentNode;while(n&&n.nodeType===1){if(n.getAttribute("data-sz"))return "component";n=n.parentNode}return "script"}return ""}
function edTextable(el){if(!el||el.closest&&el.closest("[data-sz]"))return false;var k=el.childNodes,i;if(!k.length)return false;for(i=0;i<k.length;i++)if(k[i].nodeType!==3)return false;return /\S/.test(el.textContent||"")}
function edSvg(path){return '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+path+"</svg>"}
function edBox(kind){var b=document.createElement("div");b.setAttribute("data-shuzi-edit",kind);b.style.cssText="position:fixed;pointer-events:none;z-index:2147483646;box-sizing:border-box;border-radius:4px;display:none;"+(kind==="hover"?"border:1px dashed #2563eb;background:rgba(37,99,235,.04)":"border:2px solid #2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.15)");var bar=document.createElement("div");bar.setAttribute("data-shuzi-edit","bar");bar.style.cssText="position:absolute;left:-2px;top:-22px;display:flex;align-items:center;gap:2px;max-width:320px;height:20px;padding:0 2px 0 6px;font:12px/18px system-ui,sans-serif;color:#fff;background:"+(kind==="hover"?"rgba(37,99,235,.75)":"#2563eb")+";border-radius:3px;"+(kind==="hover"?"":"pointer-events:auto;cursor:move");var t=document.createElement("span");t.style.cssText="overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding-right:4px";bar.appendChild(t);if(kind==="selected"){var up=document.createElement("button");up.type="button";up.setAttribute("data-shuzi-edit","parent");up.title=edText.parent||"";up.setAttribute("aria-label",edText.parent||"parent");up.innerHTML=edSvg('<path d="m18 15-6-6-6 6"/>');var del=document.createElement("button");del.type="button";del.setAttribute("data-shuzi-edit","remove");del.title=edText.remove||"";del.setAttribute("aria-label",edText.remove||"remove");del.innerHTML=edSvg('<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>');var bs="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:0;border-radius:3px;color:#fff;background:transparent;cursor:pointer";up.style.cssText=bs;del.style.cssText=bs;bar.appendChild(up);bar.appendChild(del)}b.appendChild(bar);document.documentElement.appendChild(b);return b}
function edPlace(box,el){if(!box)return;if(!el||!(el.isConnected||el.getRootNode&&el.getRootNode().host)){box.style.display="none";return}var r=el.getBoundingClientRect(),st=box.style;st.display="block";st.left=r.left+"px";st.top=r.top+"px";st.width=r.width+"px";st.height=r.height+"px";var bar=box.firstChild;bar.firstChild.textContent=pkLabel(el);bar.style.top=r.top<24?"2px":"-22px"}
var ED_COMPUTED=["display","position","width","height","padding","margin","background-color","border-radius","border-top-width","border-top-style","border-top-color","box-shadow","opacity","font-size","font-weight","color","line-height","text-align"];
var ED_INHERIT=["font-size","font-weight","line-height","color","text-align"];
function edComputed(el){var out={},cs,i,v;try{cs=getComputedStyle(el)}catch(x){return out}for(i=0;i<ED_COMPUTED.length;i++){v=cs.getPropertyValue(ED_COMPUTED[i])||"";if(v)out[ED_COMPUTED[i]]=pkClip(v,120)}return out}
function edInherited(el){var out=[],p=el.parentElement||(el.getRootNode&&el.getRootNode().host),cs,ps,i;if(!p)return out;try{cs=getComputedStyle(el);ps=getComputedStyle(p)}catch(x){return out}for(i=0;i<ED_INHERIT.length;i++)if(cs.getPropertyValue(ED_INHERIT[i])===ps.getPropertyValue(ED_INHERIT[i]))out.push(ED_INHERIT[i]);return out}
function edItem(el){var it=pkItem(el),lock=edLock(el);delete it.image;it.computed=edComputed(el);it.inherited=edInherited(el);if(el.getAttribute("data-sz-src"))it.src=el.getAttribute("data-sz-src");else{it.ref=edRef(el);delete it.src}if(lock)it.locked=lock;if(el.getAttribute("data-sz")){it.component=el.getAttribute("data-sz");it.query=el.getAttribute("data-query")||""}it.textable=!lock&&edTextable(el);return it}
function edSelect(el,quiet){edSel=el;if(!edSelBox)edSelBox=edBox("selected");edPlace(edSelBox,el);if(edHoverBox)edHoverBox.style.display="none";if(!quiet&&edRemote)edRemote.selected(edItem(el))}
function edEndText(commit){var el=edEditing;if(!el)return;edEditing=null;el.removeAttribute("contenteditable");var after=el.textContent;if(!commit){el.textContent=edBefore;return}if(after!==edBefore&&edRemote)edRemote.text(el.getAttribute("data-sz-src"),edBefore,after)}
function edStartText(el){edEndText(true);edEditing=el;edBefore=el.textContent;el.setAttribute("contenteditable","plaintext-only");el.focus();var r=document.createRange();r.selectNodeContents(el);var s=window.getSelection();if(s){s.removeAllRanges();s.addRange(r)}}
function edListen(type,fn){window.addEventListener(type,fn,true);edHandlers.push([type,fn])}
function edInside(e){return edEditing&&e.target&&edEditing.contains(e.target)}
function edDrawBadges(){if(!edBadges)return;var cards=document.querySelectorAll("[data-card][data-sz-src]"),html="",i,r,name;for(i=0;i<cards.length&&i<200;i++){r=cards[i].getBoundingClientRect();if(r.bottom<0||r.top>innerHeight||!r.width)continue;name=cards[i].getAttribute("data-sz")||edText.card||"";html+='<span style="position:fixed;left:'+(r.right-4)+"px;top:"+(r.top+4)+'px;transform:translateX(-100%);padding:0 5px;font:10px/16px system-ui,sans-serif;color:#2563eb;background:rgba(255,255,255,.92);border:1px solid rgba(37,99,235,.35);border-radius:3px;pointer-events:none">'+String(name).replace(/[&<>"]/g,"")+"</span>"}edBadges.innerHTML=html}
function edReplace(){edPlace(edSelBox,edSel);if(edHoverBox)edHoverBox.style.display="none";if(edRaf)return;edRaf=requestAnimationFrame(function(){edRaf=0;edDrawBadges()})}
function edRemoveSel(){if(edSel&&edRemote&&!edEditing&&edSel.getAttribute("data-sz-src"))edRemote.remove(edSel.getAttribute("data-sz-src"))}
function edParentSel(){if(!edSel)return;var p=edSel.getAttribute("data-sz-src")?edSrcOf(edSel.parentNode):(edSel.parentElement||(edSel.getRootNode&&edSel.getRootNode().host));if(p&&p!==document.documentElement)edSelect(p)}
function edHorizontal(box){if(!box||box.nodeType!==1)return false;var cs=getComputedStyle(box);if(cs.display.indexOf("flex")>=0)return cs.flexDirection.indexOf("column")<0;if(cs.display.indexOf("grid")>=0)return String(cs.gridTemplateColumns||"").split(" ").length>1;return false}
function edDropAt(x,y){var hide=[edSelBox,edHoverBox,edLine,edGhost],i,raw,el;for(i=0;i<hide.length;i++)if(hide[i])hide[i].style.visibility="hidden";raw=document.elementFromPoint(x,y);for(i=0;i<hide.length;i++)if(hide[i])hide[i].style.visibility="";el=edDrag&&!edDrag.el.getAttribute("data-card")?edSrcOf(raw):edTarget(raw,false);if(el&&edOwn(el))el=null;if(!el||!edDrag||el===edDrag.el||edDrag.el.contains(el)||el.contains(edDrag.el))return null;var r=el.getBoundingClientRect(),h=edHorizontal(el.parentNode),after=h?x>r.left+r.width/2:y>r.top+r.height/2;return{el:el,after:after,rect:r,h:h}}
function edShowLine(drop){if(!edLine){edLine=document.createElement("div");edLine.setAttribute("data-shuzi-edit","drop");edLine.style.cssText="position:fixed;pointer-events:none;z-index:2147483647;background:#2563eb;border-radius:2px;box-shadow:0 0 0 2px rgba(37,99,235,.25)";document.documentElement.appendChild(edLine)}var st=edLine.style;if(!drop){st.display="none";return}var r=drop.rect;st.display="block";if(drop.h){st.left=(drop.after?r.right:r.left)-2+"px";st.top=r.top+"px";st.width="3px";st.height=r.height+"px"}else{st.left=r.left+"px";st.top=(drop.after?r.bottom:r.top)-2+"px";st.width=r.width+"px";st.height="3px"}}
function edEndDrag(commit,e){var d=edDrag,drop=commit&&d&&d.moving&&e?edDropAt(e.clientX,e.clientY):null;edDrag=null;if(edGhost&&edGhost.parentNode)edGhost.parentNode.removeChild(edGhost);edGhost=null;edShowLine(null);if(!drop)return;var ref=drop.after?drop.el.nextSibling:drop.el;drop.el.parentNode.insertBefore(d.el,ref);window.dispatchEvent(new Event("resize"));edSelect(d.el,true);if(edRemote)edRemote.moved(d.el.getAttribute("data-sz-src"),drop.after?"after":"before",drop.el.getAttribute("data-sz-src"))}
function edMode(on,text){if(text&&typeof text==="object")edText=text;if(on===edOn)return true;edOn=on;var i;if(!on){edEndText(true);edEndDrag(false);for(i=0;i<edHandlers.length;i++)window.removeEventListener(edHandlers[i][0],edHandlers[i][1],true);edHandlers=[];var own=document.querySelectorAll("[data-shuzi-edit]");for(i=0;i<own.length;i++)if(own[i].parentNode===document.documentElement)own[i].parentNode.removeChild(own[i]);edHoverBox=edSelBox=edSel=edBadges=edLine=null;return true}
if(pkMode)pkStop();edHoverBox=edBox("hover");edBadges=document.createElement("div");edBadges.setAttribute("data-shuzi-edit","badges");edBadges.style.cssText="position:fixed;left:0;top:0;width:0;height:0;z-index:2147483645;pointer-events:none";document.documentElement.appendChild(edBadges);edDrawBadges();
edListen("mousemove",function(e){if(edEditing)return;if(edDrag&&edDrag.el){pkSwallow(e);if(!edDrag.moving&&Math.abs(e.clientX-edDrag.x)+Math.abs(e.clientY-edDrag.y)<6)return;if(!edDrag.moving){edDrag.moving=true;edGhost=document.createElement("div");edGhost.setAttribute("data-shuzi-edit","ghost");edGhost.style.cssText="position:fixed;pointer-events:none;z-index:2147483647;padding:2px 8px;font:12px/18px system-ui,sans-serif;color:#fff;background:#2563eb;border-radius:3px;opacity:.9;box-shadow:0 4px 12px rgba(0,0,0,.2)";edGhost.textContent=pkLabel(edDrag.el);document.documentElement.appendChild(edGhost);if(edHoverBox)edHoverBox.style.display="none"}edGhost.style.left=e.clientX+12+"px";edGhost.style.top=e.clientY+12+"px";edShowLine(edDropAt(e.clientX,e.clientY));return}if(edOwn(e.target))return;var el=edTarget(e.altKey?edDeep(e):e.target,e.altKey);edPlace(edHoverBox,el===edSel?null:el)});
edListen("mouseout",function(e){if(!e.relatedTarget&&edHoverBox)edHoverBox.style.display="none"});
edListen("mousedown",function(e){if(edInside(e))return;pkSwallow(e);var own=edOwn(e.target);if(e.button!==0||!edSel||!edSel.getAttribute("data-sz-src"))return;if(own&&own.getAttribute("data-shuzi-edit")==="bar"||!own&&edSel.contains(e.target))edDrag={el:edSel,x:e.clientX,y:e.clientY,moving:false}});
edListen("mouseup",function(e){if(edInside(e))return;pkSwallow(e);if(edDrag&&edDrag.moving){edEndDrag(true,e);edDrag={dropped:true};setTimeout(function(){if(edDrag&&edDrag.dropped)edDrag=null},0);return}edDrag=null});
edListen("click",function(e){if(edInside(e))return;pkSwallow(e);if(edDrag&&edDrag.dropped){edDrag=null;return}var own=edOwn(e.target);if(own){var btn=e.target.closest&&e.target.closest("button[data-shuzi-edit]");if(btn&&btn.getAttribute("data-shuzi-edit")==="remove")edRemoveSel();else if(btn&&btn.getAttribute("data-shuzi-edit")==="parent")edParentSel();return}edEndText(true);var el=edTarget(e.altKey?edDeep(e):e.target,e.altKey);if(el)edSelect(el)});
edListen("dblclick",function(e){if(edInside(e)||edOwn(e.target))return;pkSwallow(e);var el=edSrcOf(e.target);if(el&&edTextable(el)){edSelect(el);edStartText(el)}});
edListen("keydown",function(e){if(edEditing){if(e.key==="Enter"&&!e.shiftKey){pkSwallow(e);edEndText(true)}else if(e.key==="Escape"){pkSwallow(e);edEndText(false)}return}if(e.key==="Escape"){pkSwallow(e);if(edDrag&&edDrag.el){edEndDrag(false);return}if(edRemote)edRemote.exit();return}var t=document.activeElement,tag=t&&t.tagName;if(tag==="INPUT"||tag==="TEXTAREA"||tag==="SELECT"||t&&t.isContentEditable)return;if((e.key==="Delete"||e.key==="Backspace")&&edSel){pkSwallow(e);edRemoveSel();return}if((e.metaKey||e.ctrlKey)&&(e.key==="z"||e.key==="Z"||e.key==="y")&&edRemote){pkSwallow(e);edRemote.undo(e.key==="y"||e.shiftKey)}});
edListen("scroll",edReplace);edListen("resize",edReplace);return true}
function edApply(src,change){var el=document.querySelector('[data-sz-src="'+String(src).replace(/[^a-z0-9]/g,"")+'"]'),name,value,refresh=false;if(!el)return{ok:false};change=change||{};if(change.remove){if(el===edSel){edSel=null;edPlace(edSelBox,null)}el.parentNode.removeChild(el);edReplace();return{ok:true}}var attrs=change.attrs||{},style=change.style||{};for(name in attrs){if(!Object.prototype.hasOwnProperty.call(attrs,name)||/^on/i.test(name)||name==="data-sz-src"||name==="style")continue;value=attrs[name];if(value===null)el.removeAttribute(name);else el.setAttribute(name,String(value));if(name!=="class")refresh=true}for(name in style){if(!Object.prototype.hasOwnProperty.call(style,name))continue;if(style[name]===null)el.style.removeProperty(name);else el.style.setProperty(name,String(style[name]))}if(typeof change.text==="string"&&edTextable(el))el.textContent=change.text;if(refresh&&el.getAttribute("data-sz")&&window.shuzi.components&&window.shuzi.components.refresh)window.shuzi.components.refresh(el);setTimeout(edReplace,0);return{ok:true}}
function edConnect(){if(!window.Penpal)return;window.Penpal.connect({messenger:new window.Penpal.WindowMessenger({remoteWindow:parent,allowedOrigins:[__ORIGIN__]}),methods:{mode:function(on,text){return edMode(on===true,text)},apply:function(src,change){return edApply(src,change)},computed:function(src){var el=edFind(src);return el?{styles:edComputed(el),inherited:edInherited(el)}:null},shot:function(src){var el=edFind(src);return el?pkShotAny(el):null},select:function(src){var el=src?edFind(src):null;if(!el){edSel=null;edPlace(edSelBox,null);return null}edSelect(el,true);try{el.scrollIntoView({block:"nearest"})}catch(x){}setTimeout(edReplace,0);return edItem(el)}}}).promise.then(function(remote){edRemote=remote})}`;




const PARAM_UNRESOLVED =
  '请求里还有没替换的 {"$param": …}：占位只在 <script type="application/json" id="sz-queries"> 声明的查询里、整个写在筛选的 values 或时间维度的 dateRange 上时由组件替换（写在数组里、overlay / post 里的不换）；手写的 shuzi.query 要把取值直接写进去';








const sdk = (edit: string) =>
  `<script>(function(){var listeners=[],permListeners=[];${FORMAT_JS}${CHART_JS}${SCROLL_JS}${PICK_JS}${edit}window.shuzi={locale:"zh-CN",canExport:true,onPermissionsChange:function(listener){permListeners.push(listener);return function(){permListeners=permListeners.filter(function(item){return item!==listener})}},format:{amount:amount,percent:percent},onLocaleChange:function(listener){listeners.push(listener);return function(){listeners=listeners.filter(function(item){return item!==listener})}},query:function(request,options){return new Promise(function(resolve,reject){if(JSON.stringify(request||{}).indexOf('"$param"')>=0){reject(new Error(${JSON.stringify(PARAM_UNRESOLVED)}));return}var id=String(Math.random()).slice(2)+Date.now();function on(e){var m=e.data;if(e.source!==parent||!m||m.type!=="shuzi:result"||m.id!==id)return;window.removeEventListener("message",on);m.error?reject(new Error(m.error)):resolve(m.result)}window.addEventListener("message",on);var message={type:"shuzi:query",id:id,request:request};if(options&&typeof options.card==="string")message.card=options.card;if(options&&Array.isArray(options.cards))message.cards=options.cards;parent.postMessage(message,"*")})},chart:szChart,download:function(file){return new Promise(function(resolve,reject){var id=String(Math.random()).slice(2)+Date.now();function on(e){var m=e.data;if(e.source!==parent||!m||m.type!=="shuzi:result"||m.id!==id)return;window.removeEventListener("message",on);m.error?reject(new Error(m.error)):resolve(m.result)}window.addEventListener("message",on);parent.postMessage({type:"shuzi:download",id:id,file:file},"*")})},email:function(mail){return new Promise(function(resolve,reject){var id=String(Math.random()).slice(2)+Date.now();function on(e){var m=e.data;if(e.source!==parent||!m||m.type!=="shuzi:result"||m.id!==id)return;window.removeEventListener("message",on);m.error?reject(new Error(m.error)):resolve(m.result)}window.addEventListener("message",on);parent.postMessage({type:"shuzi:email",id:id,mail:mail},"*")})}};window.addEventListener("message",function(e){var m=e.data;if(e.source!==parent||!m)return;if(m.type==="shuzi:shown"){scShown(m.on===true);return}if(m.type==="shuzi:pick"){pkSet(m.mode,m.gen);return}if(m.type==="shuzi:notes"){pkSetNotes(m.notes);return}if(m.type==="shuzi:shot"&&typeof m.id==="string"){var shotEl=pkFind(m.src,m.selector);(shotEl?pkShotAny(shotEl):Promise.resolve("")).then(function(u){parent.postMessage({type:"shuzi:shot-result",id:m.id,image:u||""},"*")});return}if(m.type==="shuzi:permissions"){window.shuzi.canExport=m.export===true;permListeners.slice().forEach(function(listener){listener({export:window.shuzi.canExport})});return}if(m.type!=="shuzi:locale"||!${JSON.stringify(LOCALES)}.includes(m.locale))return;window.shuzi.locale=m.locale;document.documentElement.lang=m.locale;listeners.slice().forEach(function(listener){listener(m.locale)})});parent.postMessage({type:"shuzi:ready"},"*")${edit ? ";edConnect()" : ""}})();</script>`;





export type PageEnv = {
  origin: string;
  sources: string[];
  styles: string[];
  libs: PageLib[];

  components?: PageComponent[];




  edit?: boolean;




  mark?: boolean;
};





function componentTags(
  html: string,
  env: Pick<PageEnv, "libs" | "components">,
  origin: string,
): string {
  if (!usesComponents(html)) return "";
  const used = componentsOf(html, env.components ?? []);
  const kit = `${origin}/page-kit/components`;
  const libs = env.libs.filter(
    (lib) =>
      used.some((component) => component.libs.includes(lib.name)) &&
      !html.includes(`/page-libs/${lib.name}@`),
  );
  return (

    `<link rel="stylesheet" href="${kit}/core.css">` +
    libs.map((lib) => `<script src="${origin}${lib.file}"></script>`).join("") +
    `<script src="${kit}/core.js"></script>` +
    used.map((c) => `<script src="${kit}/${c.id}@${c.version}.js"></script>`).join("")
  );
}





export const withComponents = (html: string, env: Pick<PageEnv, "libs" | "components">): string =>
  componentTags(html, env, "") + html;





export const buildSrcdoc = (html: string, env: PageEnv): string => {
  const style = `${env.origin}/page-kit/styles/${styleOf(html, env.styles)}`;
  const penpal = env.edit ? env.libs.find((lib) => lib.name === "penpal") : undefined;

  const edit = penpal ? EDIT_JS.replace("__ORIGIN__", JSON.stringify(env.origin)) : "";
  const body = penpal || env.mark ? annotate(html) : html;

  const shooter =
    penpal || env.mark ? env.libs.find((lib) => lib.name === "html-to-image") : undefined;
  return (
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="${buildCsp(env.origin, env.sources)}">` +
    `<link rel="stylesheet" href="${style}.css"><script src="${style}.js"></script>` +
    (penpal ? `<script src="${env.origin}${penpal.file}"></script>` : "") +
    (shooter ? `<script src="${env.origin}${shooter.file}"></script>` : "") +
    sdk(edit) +
    componentTags(html, env, env.origin) +
    currentLibs(body, env.libs)
  );
};


export type EditItem = PickedElement & {




  src: string;
  component?: string;
  query?: string;
  textable: boolean;

  computed?: Record<string, string>;

  inherited?: string[];

  locked?: "script" | "component" | "shadow";
};


export const editableSrc = (src: string): boolean => /^n\d{1,6}$/.test(src);

const INHERIT_PROPS = ["font-size", "font-weight", "line-height", "color", "text-align"];
const LOCKS = ["script", "component", "shadow"] as const;


export function parseInherited(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  return INHERIT_PROPS.filter((name) => raw.includes(name));
}


export function parseComputedReport(
  raw: unknown,
): { computed: Record<string, string>; inherited: string[] } | null {
  if (raw && typeof raw === "object" && "styles" in (raw as object)) {
    const r = raw as { styles?: unknown; inherited?: unknown };
    const computed = parseComputed(r.styles);
    return computed ? { computed, inherited: parseInherited(r.inherited) ?? [] } : null;
  }
  const computed = parseComputed(raw);
  return computed ? { computed, inherited: [] } : null;
}


export const parseShot = (raw: unknown): string | null =>
  typeof raw === "string" &&
  raw.length <= MAX_PICK_IMAGE_CHARS &&
  /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(raw)
    ? raw
    : null;


export const EDIT_COMPUTED_PROPS = [
  "display",
  "position",
  "width",
  "height",
  "padding",
  "margin",
  "background-color",
  "border-radius",
  "border-top-width",
  "border-top-style",
  "border-top-color",
  "box-shadow",
  "opacity",
  "font-size",
  "font-weight",
  "color",
  "line-height",
  "text-align",
] as const;


export function parseComputed(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const name of EDIT_COMPUTED_PROPS) {
    const value = (raw as Record<string, unknown>)[name];
    if (typeof value === "string" && value) out[name] = value.slice(0, 120);
  }
  return Object.keys(out).length ? out : null;
}


export function parseEditItem(raw: unknown): EditItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const ref = typeof item.ref === "string" && /^r\d{1,6}$/.test(item.ref) ? item.ref : null;
  const own = typeof item.src === "string" && editableSrc(item.src) ? item.src : null;
  if (!own && !ref) return null;
  const picked = parsePickMessage({
    type: "shuzi:picked",
    items: [{ ...item, src: own ?? undefined }],
  })?.[0];
  if (!picked) return null;
  const component =
    typeof item.component === "string" && /^[a-z0-9-]+@\d+$/.test(item.component)
      ? item.component
      : undefined;
  const query =
    typeof item.query === "string" && /^[\w-]{1,64}$/.test(item.query) ? item.query : undefined;
  const computed = parseComputed(item.computed);
  const inherited = parseInherited(item.inherited);

  const locked = LOCKS.find((name) => name === item.locked) ?? (own ? undefined : "script");
  return {
    ...picked,
    src: own ?? ref!,
    ...(inherited ? { inherited } : {}),
    ...(locked ? { locked } : {}),
    ...(component ? { component } : {}),
    ...(query ? { query } : {}),
    textable: Boolean(own) && !locked && item.textable === true,
    ...(computed ? { computed } : {}),
  };
}

export { SOURCE_MARK };


export function parseQueryMessage(
  data: unknown,
): { id: string; request: NativeQueryRequest; card?: string; cards?: string[] } | null {
  if (!data || typeof data !== "object") return null;
  const m = data as Record<string, unknown>;
  if (m.type !== "shuzi:query" || typeof m.id !== "string") return null;
  if (!m.request || typeof m.request !== "object" || Array.isArray(m.request)) return null;

  const card = typeof m.card === "string" && m.card.length <= 64 ? m.card : undefined;

  const cards = Array.isArray(m.cards)
    ? m.cards
        .filter((c): c is string => typeof c === "string" && c.length > 0 && c.length <= 64)
        .slice(0, 8)
    : undefined;
  return {
    id: m.id,
    request: m.request as NativeQueryRequest,
    ...(card ? { card } : {}),
    ...(cards?.length ? { cards } : {}),
  };
}


export const HELD_PER_QUERY = 10;





export function createQueryHold<M extends { request: unknown }>(

  overflow: (message: M) => void,
) {
  const asked = new Set<string>();
  const held = new Map<string, M[]>();
  let hidden = false;
  return {
    hide() {
      hidden = true;
    },

    show(): M[][] {
      hidden = false;
      const groups = [...held.values()];
      held.clear();
      return groups;
    },

    reset() {
      asked.clear();
      held.clear();
    },

    take(message: M): boolean {
      const key = JSON.stringify(message.request);
      if (!hidden || !asked.has(key)) {
        asked.add(key);
        return false;
      }
      const list = [...(held.get(key) ?? []), message];
      while (list.length > HELD_PER_QUERY) overflow(list.shift()!);
      held.set(key, list);
      return true;
    },
  };
}


export type PickedElement = {

  card?: string;
  title?: string;

  path: string;

  selector?: string;
  tag: string;

  text: string;

  rect: { x: number; y: number; width: number; height: number };

  src?: string;

  component?: string;

  role?: string;
  name?: string;

  styles?: Record<string, string>;

  image?: string;
};


export const MAX_PICKED = 8;

const clip = (value: unknown, max: number): string | null =>
  typeof value === "string" ? value.slice(0, max) : null;


export const MAX_PICK_IMAGE_CHARS = 2_800_000;

export const PICK_STYLE_PROPS = [
  "display",
  "position",
  "width",
  "height",
  "margin",
  "padding",
  "color",
  "background-color",
  "border",
  "border-radius",
  "font-family",
  "font-size",
  "font-weight",
  "line-height",
  "text-align",
  "z-index",
];


function pickStyles(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const name of PICK_STYLE_PROPS) {
    const value = (raw as Record<string, unknown>)[name];
    if (typeof value === "string" && value) out[name] = value.slice(0, 120);
  }
  return Object.keys(out).length ? out : null;
}


export const pickGenOf = (data: unknown): number => {
  const gen = (data as { gen?: unknown } | null)?.gen;
  return typeof gen === "number" && Number.isFinite(gen) ? gen : 0;
};





export function parsePickMessage(data: unknown): PickedElement[] | null {
  if (!data || typeof data !== "object") return null;
  const m = data as Record<string, unknown>;
  if (m.type !== "shuzi:picked" || !Array.isArray(m.items) || m.items.length === 0) return null;
  const out: PickedElement[] = [];
  for (const raw of m.items.slice(0, MAX_PICKED)) {
    if (!raw || typeof raw !== "object") return null;
    const item = raw as Record<string, unknown>;
    const path = clip(item.path, 300);
    const tag = clip(item.tag, 20);
    const text = clip(item.text, 200);
    const rect = item.rect as Record<string, unknown> | null | undefined;
    if (path === null || tag === null || text === null || !rect || typeof rect !== "object")
      return null;
    const { x, y, width, height } = rect;
    if (![x, y, width, height].every((v) => typeof v === "number" && Number.isFinite(v)))
      return null;
    const card = clip(item.card, 64);
    const title = clip(item.title, 200);

    const selector = clip(item.selector, 700);
    const src = typeof item.src === "string" && /^n\d{1,6}$/.test(item.src) ? item.src : null;
    const component =
      typeof item.component === "string" && /^[a-z0-9-]{1,40}@\d{1,4}$/.test(item.component)
        ? item.component
        : null;
    const role = clip(item.role, 32);
    const name = clip(item.name, 200);
    const styles = pickStyles(item.styles);
    const image =
      typeof item.image === "string" &&
      item.image.length <= MAX_PICK_IMAGE_CHARS &&
      /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(item.image)
        ? item.image
        : null;
    out.push({
      ...(card ? { card } : {}),
      ...(title ? { title } : {}),
      path,
      ...(selector ? { selector } : {}),
      tag,
      text,
      rect: { x, y, width, height } as PickedElement["rect"],
      ...(src ? { src } : {}),
      ...(component ? { component } : {}),
      ...(role ? { role } : {}),
      ...(name ? { name } : {}),
      ...(styles ? { styles } : {}),
      ...(image ? { image } : {}),
    });
  }
  return out;
}


export type PageStatus = {
  cards: {
    card: string;
    component: string;
    title: string;
    state: "loading" | "ready" | "empty" | "error";

    message: string;
    query: string;
  }[];
  queries: {
    name: string;
    state: "loading" | "ok" | "error";
    rows: number | null;
    ms: number | null;
    error: string;
  }[];
};

const CARD_STATES = ["loading", "ready", "empty", "error"];
const QUERY_STATES = ["loading", "ok", "error"];
const MAX_STATUS = 100;
const short = (value: unknown, limit: number): string | null =>
  typeof value === "string" ? value.slice(0, limit) : null;
const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;





export function parseStatusMessage(data: unknown): PageStatus | null {
  if (!data || typeof data !== "object") return null;
  const m = data as Record<string, unknown>;
  if (m.type !== "shuzi:status" || !Array.isArray(m.cards) || !Array.isArray(m.queries))
    return null;
  const cards: PageStatus["cards"] = [];
  for (const raw of m.cards.slice(0, MAX_STATUS)) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const card = short(item.card, 64);
    const component = short(item.component, 40);
    const title = short(item.title, 200);
    const message = short(item.message, 400);
    const query = short(item.query, 64);
    if (card === null || component === null || title === null || message === null || query === null)
      continue;
    if (typeof item.state !== "string" || !CARD_STATES.includes(item.state)) continue;
    cards.push({
      card,
      component,
      title,
      state: item.state as PageStatus["cards"][number]["state"],
      message,
      query,
    });
  }
  const queries: PageStatus["queries"] = [];
  for (const raw of m.queries.slice(0, MAX_STATUS)) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const name = short(item.name, 64);
    const error = short(item.error, 400);
    if (name === null || error === null) continue;
    if (typeof item.state !== "string" || !QUERY_STATES.includes(item.state)) continue;
    queries.push({
      name,
      state: item.state as PageStatus["queries"][number]["state"],
      rows: count(item.rows),
      ms: count(item.ms),
      error,
    });
  }
  return { cards, queries };
}


export const isPickEndMessage = (data: unknown): boolean =>
  !!data && typeof data === "object" && (data as { type?: unknown }).type === "shuzi:pick-end";


export function createThrottle(limit: number, windowMs: number, now: () => number = Date.now) {
  const hits: number[] = [];
  return (): boolean => {
    const t = now();
    while (hits.length && t - hits[0] >= windowMs) hits.shift();
    if (hits.length >= limit) return false;
    hits.push(t);
    return true;
  };
}



export const QUERIES_PER_MINUTE = 120;



export const DOWNLOAD_TYPES: Record<string, string> = {
  "text/csv": ".csv",
  "application/json": ".json",
  "text/plain": ".txt",
  "image/png": ".png",
};
export const DOWNLOAD_MAX_CHARS = 20_000_000;
export const DOWNLOADS_PER_MINUTE = 20;


export function safeFileName(name: string, type: string): string {

  const ext = DOWNLOAD_TYPES[type] ?? (type === "message/rfc822" ? ".eml" : ".txt");
  const base = name
    .split(/[\\/]/)
    .pop()!
    .replace(/[^\p{L}\p{N}\-_.()（） ]/gu, "")
    .replace(/\.+$/, "")
    .trim()
    .slice(0, 100);
  const stem = base.toLowerCase().endsWith(ext) ? base.slice(0, -ext.length) : base;
  return (stem || "data") + ext;
}



export function parseDownloadMessage(
  data: unknown,
): { id: string; name: string; type: string; content: string | Uint8Array } | null {
  if (!data || typeof data !== "object") return null;
  const m = data as Record<string, unknown>;
  if (m.type !== "shuzi:download" || typeof m.id !== "string") return null;
  const file = m.file as Record<string, unknown> | undefined;
  if (!file || typeof file !== "object" || Array.isArray(file)) return null;
  const type = typeof file.type === "string" ? file.type : "";
  if (!(type in DOWNLOAD_TYPES)) return null;
  if (typeof file.content !== "string" || file.content.length > DOWNLOAD_MAX_CHARS) return null;
  const name = typeof file.name === "string" ? file.name : "";
  if (type === "image/png") {
    const bytes = parsePngDataUrl(file.content);
    return bytes ? { id: m.id, name: safeFileName(name, type), type, content: bytes } : null;
  }
  return { id: m.id, name: safeFileName(name, type), type, content: file.content };
}
