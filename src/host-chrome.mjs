import { esc } from './render.mjs';
import { sinthetoMark } from './ui-design.mjs';

export const hostChromeCss = `
.host-bar{position:sticky;top:0;z-index:30;background:color-mix(in srgb,var(--sin-surface,#ffffff) 88%,transparent);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border-bottom:1px solid var(--sin-border,#e7e3ef)}
.host-bar-inner{width:min(100%,var(--host-max,86rem));min-height:3.75rem;margin-inline:auto;padding:.45rem var(--host-gutter,clamp(1rem,3vw,2rem));display:flex;align-items:center;justify-content:space-between;gap:.65rem 1.25rem}
.host-brand-wrap{display:inline-flex;align-items:center;gap:.55rem;min-width:0;flex:none}
.host-brand{display:inline-flex;align-items:center;gap:.55rem;color:var(--sin-text,#211b34);text-decoration:none;font-size:1.1rem;font-weight:700;letter-spacing:-.035em;white-space:nowrap}
.host-brand svg{width:1.85rem;height:1.85rem;flex:none}
.host-badge{display:inline-flex;align-items:center;padding:.12rem .5rem;border:1px solid var(--sin-border,#e7e3ef);border-radius:999px;background:var(--sin-accent-surface,#f1ebfc);color:var(--sin-accent-text,#412594);font-size:.73rem;font-weight:700;text-decoration:none;white-space:nowrap}
.host-nav{display:flex;align-items:center;gap:.2rem .3rem;min-width:0}
.host-nav a{display:inline-flex;align-items:center;padding:.34rem .6rem;border-radius:.45rem;color:var(--sin-muted,#595568);text-decoration:none;font-size:.87rem;font-weight:600;white-space:nowrap;flex:0 0 auto;transition:background-color .14s ease,color .14s ease}
.host-nav a:hover,.host-nav a[aria-current="page"]{background:var(--sin-accent-surface,#f1ebfc);color:var(--sin-accent-text,#412594)}
.host-nav a[aria-current="page"]{font-weight:700}
.host-right{display:inline-flex;align-items:center;gap:.65rem;flex:none}
@media(max-width:760px){
  .host-bar-inner{gap:.45rem .65rem;flex-wrap:nowrap;overflow:hidden}
  .host-nav{flex:1 1 auto;overflow-x:auto;scrollbar-width:none;justify-content:flex-end}
  .host-nav::-webkit-scrollbar{display:none}
  .host-nav a{padding:.3rem .48rem;font-size:.82rem}
  .host-right{display:none}
}
@media(max-width:460px){
  .host-brand{font-size:1rem;gap:.4rem}
  .host-brand svg{width:1.65rem;height:1.65rem}
  .host-badge{display:none}
}
`;

export function renderHostHeader({
  brandHref = '/',
  brandLabel = 'Sintheto',
  brandAriaLabel = '',
  badge = '',
  badgeHref = '',
  navItems = [],
  navLabel = 'Workspace',
  rightHtml = '',
  headerClass = ''
} = {}) {
  const cls = 'host-bar' + (headerClass ? ' ' + headerClass : '');
  const ariaAttr = brandAriaLabel ? ' aria-label="' + esc(brandAriaLabel) + '"' : '';
  const badgeHtml = badge
    ? (badgeHref
      ? '<a class="host-badge" href="' + esc(badgeHref) + '">' + esc(badge) + '</a>'
      : '<span class="host-badge">' + esc(badge) + '</span>')
    : '';
  const navHtml = navItems.length
    ? '<nav class="host-nav" aria-label="' + esc(navLabel) + '">' +
      navItems.map(item =>
        '<a href="' + esc(item.href) + '"' + (item.current ? ' aria-current="page"' : '') + '>' + esc(item.label) + '</a>'
      ).join('') + '</nav>'
    : '';
  const right = rightHtml ? '<span class="host-right">' + rightHtml + '</span>' : '';
  return '<header class="' + esc(cls) + '"><div class="host-bar-inner">' +
    '<span class="host-brand-wrap"><a class="host-brand" href="' + esc(brandHref) + '"' + ariaAttr + '>' +
    sinthetoMark + '<span>' + esc(brandLabel) + '</span></a>' + badgeHtml + '</span>' +
    navHtml + right + '</div></header>';
}
