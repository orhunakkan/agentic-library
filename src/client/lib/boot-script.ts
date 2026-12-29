import { THEME_TOKENS } from '~/client/features/reader/custom-theme'
import {
  faceDescriptors,
  HIDE_ATTRIBUTE,
  HIDE_MS,
  OWN_FONT_CACHE,
  OWN_FONT_FAMILY,
  OWN_FONT_KEY,
  OWN_FONT_PATHS,
} from '~/client/features/reader/own-font-constants'
import {
  CUSTOM_TOKENS_KEY,
  DEFAULT_PREFS,
  defaultTheme,
  FONT_FACES,
  FONT_FAMILIES,
  FONT_SIZES,
  LEADING_VALUES,
  LETTER_SPACING_VALUES,
  MARGIN_VALUES,
  MEASURE_VALUES,
  MORE_CONTRAST_QUERY,
  OWN_FONT_NAME,
  ownFontFamily,
  PREFS_KEY,
  SLOW_SCREEN_QUERY,
  TEXT_WEIGHTS,
  textFlow,
  textWeight,
  WORD_SPACING_VALUES,
} from '~/client/features/reader/prefs'
import { READER_FONTS, READER_THEMES } from '~/shared/sync/sync'

export const SITE_THEME_KEY = 'folio-theme'

/**
 * The theme the reader starts in when nothing is saved, as `defaultTheme` picks it, indexed by whether the site is dark
 * and then by whether the system asks for more contrast, so the boot script can't disagree with `parsePrefs`.
 */
const DEFAULT_THEMES = [false, true].map((dark) =>
  [false, true].map((moreContrast) => defaultTheme({ dark, moreContrast })),
)

const weightsOf = (weight: (choice: (typeof TEXT_WEIGHTS)[number]) => number) =>
  Object.fromEntries(TEXT_WEIGHTS.map((choice) => [choice, weight(choice)]))
/** The `font-weight` each font draws each saved weight in, as `textWeight` answers it. */
const FONT_WEIGHTS = Object.fromEntries(
  READER_FONTS.map((font) => [font, weightsOf((choice) => textWeight(font, choice))]),
)
/** The same for the reader's own font, static and then variable; the font underneath makes no difference. */
const OWN_WEIGHTS = [false, true].map((variable) =>
  weightsOf((choice) => textWeight(DEFAULT_PREFS.font, choice, { variable })),
)
/** The font stack with the reader's own font first, over each built-in one. */
const OWN_FAMILIES = Object.fromEntries(READER_FONTS.map((font) => [font, ownFontFamily(font)]))

/**
 * Loads the reader's own font before the page is drawn, on the pages of a book, as `OwnFontStore.load` does on one
 * opened from another page of the site, which then waits for this load instead. The text is hidden meanwhile, so it
 * first shows in its own font, for `HIDE_MS` at most. `own` is the font remembered, or null when it is off.
 */
const OWN_FONT_SCRIPT = `
if(own&&location.pathname.indexOf('/read/')===0&&typeof caches!=='undefined'){try{
var face=function(path,file,descriptors){return caches.match(path,{cacheName:${JSON.stringify(OWN_FONT_CACHE)}}).then(function(r){return r?r.arrayBuffer():null}).then(function(b){return b?new FontFace(${JSON.stringify(OWN_FONT_FAMILY)},b,descriptors[file.variable?1:0]).load():null})};
var italic=fontFile(own.italic);
var faces=[face(${JSON.stringify(OWN_FONT_PATHS.regular)},own,${JSON.stringify([faceDescriptors(false, 'normal'), faceDescriptors(true, 'normal')])})];
if(italic)faces.push(face(${JSON.stringify(OWN_FONT_PATHS.italic)},italic,${JSON.stringify([faceDescriptors(false, 'italic'), faceDescriptors(true, 'italic')])}).catch(function(){return null}));
var reveal=function(){d.removeAttribute(${JSON.stringify(HIDE_ATTRIBUTE)})};
d.setAttribute(${JSON.stringify(HIDE_ATTRIBUTE)},'loading');
setTimeout(reveal,${HIDE_MS});
window.__folioOwnFont=Promise.all(faces).then(function(found){if(!found[0])return 'missing';found.forEach(function(f){if(f)document.fonts.add(f)});return 'ready'}).catch(function(){return 'missing'}).then(function(state){reveal();return state});
}catch(e){}}`

export const BOOT_SCRIPT = `(function(){
var d=document.documentElement,D=${JSON.stringify(DEFAULT_PREFS)},L=${JSON.stringify(LEADING_VALUES)},M=${JSON.stringify(MEASURE_VALUES)},F=${JSON.stringify(FONT_SIZES)},R=${JSON.stringify(FONT_FAMILIES)},T=${JSON.stringify(DEFAULT_THEMES)},J=${JSON.stringify([textFlow(false), textFlow(true)])},N=${JSON.stringify(THEME_TOKENS)},W=${JSON.stringify(FONT_WEIGHTS)},S=${JSON.stringify(LETTER_SPACING_VALUES)},O=${JSON.stringify(WORD_SPACING_VALUES)},G=${JSON.stringify(MARGIN_VALUES)};
function get(s,k){try{return s.getItem(k)}catch(e){return null}}
function pick(t,k,f){return t.hasOwnProperty(k)?t[k]:t[f]}
var site=get(localStorage,${JSON.stringify(SITE_THEME_KEY)});
var dark=site?site==='dark':true;
d.classList.toggle('dark',dark);
var p=null;try{p=JSON.parse(get(localStorage,${JSON.stringify(PREFS_KEY)})||'null')}catch(e){}
var more=false;try{more=matchMedia(${JSON.stringify(MORE_CONTRAST_QUERY)}).matches}catch(e){}
var slow=false;try{slow=matchMedia(${JSON.stringify(SLOW_SCREEN_QUERY)}).matches}catch(e){}
if(!p||typeof p!=='object'){p={theme:T[dark?1:0][more?1:0]}}
var eink=typeof p.eink==='boolean'?p.eink:slow;
d.setAttribute('data-reader-eink',eink?'on':'off');
var theme=${JSON.stringify(READER_THEMES)}.indexOf(p.theme)>=0?p.theme:D.theme;
var size=F.indexOf(p.fontSize)>=0?p.fontSize:D.fontSize;
d.setAttribute('data-reader-theme',theme);
if(theme==='custom'&&!eink){var k=null;try{k=JSON.parse(get(localStorage,${JSON.stringify(CUSTOM_TOKENS_KEY)})||'null')}catch(e){}
if(k&&typeof k==='object')for(var i=0;i<N.length;i++){var v=k[N[i]];if(typeof v==='string'&&/^\\d{1,3} \\d{1,3} \\d{1,3}$/.test(v))d.style.setProperty('--r-'+N[i],v)}}
d.setAttribute('data-reader-sidebar',p.sidebarHidden===true?'hidden':'shown');
d.setAttribute('data-reader-ask',p.askOpen===true?'open':'closed');
d.setAttribute('data-reader-layout',p.layout==='scroll'?'scroll':'pages');
d.setAttribute('data-reader-vertical',p.vertical===false?'off':'on');
var font=R.hasOwnProperty(p.font)?p.font:D.font;
function fontFile(f){return f&&typeof f==='object'&&typeof f.name==='string'&&typeof f.variable==='boolean'?f:null}
var own=null;if(p.ownFont===true)try{own=fontFile(JSON.parse(get(localStorage,${JSON.stringify(OWN_FONT_KEY)})||'null'))}catch(e){}
d.style.setProperty('--reader-font',(own?${JSON.stringify(OWN_FAMILIES)}:R)[font]);
d.style.setProperty('--reader-own-font',own?${JSON.stringify(OWN_FONT_NAME)}:'initial');
d.setAttribute('data-reader-face',${JSON.stringify(FONT_FACES)}[font]);
d.style.setProperty('--reader-font-size',size+'px');
d.style.setProperty('--reader-leading',String(L[p.leading]||L[D.leading]));
d.style.setProperty('--reader-measure',(M[p.measure]||M[D.measure])+'px');
var flow=p.justify===false?J[0]:J[1];
d.style.setProperty('--reader-align',flow.align);
d.style.setProperty('--reader-hyphens',flow.hyphens);
d.style.setProperty('--reader-weight',String(pick(own?${JSON.stringify(OWN_WEIGHTS)}[own.variable?1:0]:W[font],p.weight,D.weight)));
d.style.setProperty('--reader-letter-spacing',pick(S,p.letterSpacing,D.letterSpacing));
d.style.setProperty('--reader-word-spacing',pick(O,p.wordSpacing,D.wordSpacing));
d.style.setProperty('--reader-margin',String(pick(G,p.margins,D.margins)));
var q=location.search;
if(/[?&]iframe=true(?:&|$)/.test(q))d.setAttribute('data-embed','on');
if(/[?&]hideTopBar=true(?:&|$)/.test(q)){try{localStorage.setItem('hideTopBar','true')}catch(e){}}
if(get(localStorage,'hideTopBar')==='true')d.setAttribute('data-hide-top-bar','on');
if(get(sessionStorage,'reader-fullscreen')==='on')d.setAttribute('data-reader-fullscreen-pending','on');
addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__folioInstallPrompt=e});${OWN_FONT_SCRIPT}
})()`
