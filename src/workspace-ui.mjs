import { uiFont } from './ui-design.mjs';

export const appCss = `
.app-body{--gutter:clamp(1rem,4vw,3.5rem);--panel-padding:clamp(1rem,2.5vw,1.65rem);--sin-chart-1:var(--sin-accent);--sin-chart-2:#0f766e;--sin-chart-3:#b45309;--sin-chart-4:#be123c;--sin-chart-5:#1d4ed8;--sin-chart-6:#6d28d9;--sin-chart-7:#047857;--sin-chart-8:#475569;--sin-inner-radius:clamp(4px,calc(var(--sin-radius) - 4px),12px);--sin-control-radius:clamp(4px,calc(var(--sin-radius) - 6px),10px);--pd-bg:var(--sin-canvas);--pd-surface:var(--sin-surface);--pd-surface-subtle:var(--sin-surface-subtle);--pd-border:var(--sin-border);--pd-border-strong:var(--sin-input-border);--pd-text:var(--sin-text);--pd-text-muted:var(--sin-muted);--pd-accent:var(--sin-accent);--pd-accent-surface:var(--sin-accent-surface);--pd-accent-text:var(--sin-accent-text);--pd-accent-contrast:var(--sin-on-accent);--pd-focus:var(--sin-focus);--pd-success-surface:var(--sin-success-surface);--pd-success-text:var(--sin-success-text);--pd-warning-surface:var(--sin-warning-surface);--pd-warning-text:var(--sin-warning-text);--pd-danger-surface:var(--sin-danger-surface);--pd-danger-text:var(--sin-danger-text);--pd-radius:calc(var(--sin-radius) * .75);margin:0;min-height:100vh;background:var(--sin-canvas);color:var(--sin-text);font:1rem/1.55 ${uiFont}}
.app-body[data-scheme="dark"]{--sin-chart-1:var(--sin-accent);--sin-chart-2:#2dd4bf;--sin-chart-3:#fbbf24;--sin-chart-4:#fb7185;--sin-chart-5:#60a5fa;--sin-chart-6:#c084fc;--sin-chart-7:#4ade80;--sin-chart-8:#94a3b8}
.app-body[data-scheme="dark"] .app-panels>section,.app-body[data-scheme="dark"] .browse-detail-panel>.entity-detail,.app-body[data-scheme="dark"] .ops-metrics>div,.app-body[data-scheme="dark"] .ops-attention,.app-body[data-scheme="dark"] .ops-breakdown{box-shadow:inset 0 1px 0 rgba(255,255,255,.06)}
.app-body[data-typography="humanist"]{font-family:"Avenir Next","Segoe UI",Arial,sans-serif}
.app-body[data-typography="humanist"] :is(h1,.ops-metrics dd,.app-identity,.app-nav a[aria-current="page"]){font-weight:700}
.app-body[data-typography="editorial"]{line-height:1.65}
.app-body[data-typography="editorial"] :is(h1,h2,h3,.app-identity){font-family:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif;letter-spacing:-.02em;font-weight:700}
.app-body[data-typography="editorial"] .content-pattern>header h2{letter-spacing:-.025em}
.app-body[data-density="compact"]{--panel-padding:clamp(.9rem,2vw,1.25rem);--app-panel-gap:.85rem;--app-row-gap:.5rem;--app-row-padding:.65rem;--app-cell-padding:.48rem}
.app-body *{box-sizing:border-box}
.app-body main{width:min(100%,74rem);min-width:0;margin-inline:auto;padding:clamp(1.8rem,5vw,4rem) var(--gutter) 4rem}
.app-body h1,.app-body h2,.app-body h3{line-height:1.12;overflow-wrap:anywhere;text-wrap:balance}
.app-body h1{margin:0;font-size:clamp(2.25rem,5vw,3.7rem);font-weight:700;letter-spacing:-.034em;scroll-margin-top:1rem}
.app-body h2{font-size:clamp(1.25rem,2.7vw,1.65rem);font-weight:700;letter-spacing:-.024em}
.app-body h3{font-size:1.12rem;letter-spacing:-.022em}
.app-body p{margin:.65rem 0;color:var(--sin-muted);overflow-wrap:anywhere}
.app-body a{color:var(--sin-accent-text);text-decoration-thickness:1px;text-underline-offset:.2em}
.app-body a:hover{text-decoration-thickness:2px}
.app-body :focus-visible{outline:2px solid var(--sin-focus);outline-offset:4px;border-radius:3px}
.app-body .skip-link{position:absolute;top:.65rem;left:var(--gutter);z-index:2;padding:.6rem .9rem;border:1px solid var(--sin-border);border-radius:.5rem;background:var(--sin-surface)}
.app-body .skip-link:not(:focus){clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}
.app-problem{max-width:40rem;padding:var(--panel-padding);border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface)}
.app-problem h1{font-size:clamp(1.8rem,4vw,2.65rem);text-wrap:wrap}
.app-problem .problem-code{margin:0 0 .5rem;font-size:.875rem;font-weight:600;font-variant-numeric:tabular-nums}
.app-problem a{display:inline-flex;align-items:center;min-height:44px;margin-top:.55rem;font-weight:600}
.app-page-heading{margin-bottom:clamp(1.1rem,2.6vw,1.75rem)}
.app-body main:has(>.app-panels>:first-child:is(.ops-overview,.content-pattern)) .app-page-heading{margin-bottom:.35rem;padding-bottom:0;border-bottom:0}
.app-body main:has(>.app-panels>:first-child:is(.ops-overview,.content-pattern)) .app-page-heading h1{font-size:.78rem;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--sin-muted)}
.app-body main:has(>.app-panels>:first-child.ops-overview) .ops-overview:first-child .ops-eyebrow{display:none}
.app-panels{display:grid;gap:var(--app-panel-gap,1.25rem);min-width:0}
.app-panels>section,.browse-detail-panel>.entity-detail,.layout-content>section{min-width:0;margin:0;padding:var(--panel-padding);border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface);color:var(--sin-text);box-shadow:0 1px 2px rgba(15,23,42,.04)}
.app-panels>section:is(.kanban-board,.calendar-view,.schedule-view,.timeline-view,.tree-view,.deck-panel,.tabs-panel,.accordion-panel,.stepper-panel,.split-pane-panel,.command-palette-panel,.text-block),.app-panels>section:has(>.entity-card-grid,>.entity-table,>.workflow-rows,>.workflow-register-table),.browse-list>section{padding:0;border:0;border-radius:0;background:transparent;box-shadow:none}
.app-body[data-scheme="dark"] .app-panels>section:is(.kanban-board,.calendar-view,.schedule-view,.timeline-view,.tree-view,.deck-panel,.tabs-panel,.accordion-panel,.stepper-panel,.split-pane-panel,.command-palette-panel,.text-block),.app-body[data-scheme="dark"] .app-panels>section:has(>.entity-card-grid,>.entity-table,>.workflow-rows,>.workflow-register-table),.app-body[data-scheme="dark"] .browse-list>section{box-shadow:none}
.app-panels section>h2:first-child,.app-panels section>h3:first-child{margin:0 0 .75rem}
.app-panels section>p:last-child{margin-bottom:0}
.app-panels .text-block>h2:first-child{margin-bottom:.35rem}
.text-block p{max-width:66ch}
.app-panels>section:has(>form.entity-entry),.app-panels>section:has(>form.workflow-entry),.form-pattern{max-width:48rem}
.app-body .layout-stack,.app-body .layout-regions{padding:0;border:0;background:none}
.layout-content{display:grid;gap:1rem;min-width:0}
.layout-regions>.layout-content{grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr))}
.theme-component{display:contents}
.app-body pre{white-space:pre-wrap;overflow-wrap:anywhere}
input[hidden],select[hidden],label[hidden]{display:none}
.pallattu-input-mount{display:block;width:100%;min-width:0}

.app-masthead{background:var(--sin-navigation-surface,var(--sin-surface));border-bottom:1px solid var(--sin-border)}
.app-masthead-inner{display:flex;align-items:center;justify-content:space-between;gap:.6rem 1.2rem;width:min(100%,74rem);min-height:4.5rem;margin-inline:auto;padding:.8rem var(--gutter)}
.app-body .app-identity{display:inline-flex;align-items:center;gap:.65rem;color:var(--sin-text);font-weight:700;letter-spacing:-.025em;text-decoration:none;overflow-wrap:anywhere;line-height:1.28}
.app-identity svg{width:2rem;height:2rem;flex:none}
.app-monogram{display:grid;place-items:center;width:2rem;height:2rem;flex:none;border-radius:calc(min(var(--sin-radius),12px) * .72);background:var(--sin-accent);color:var(--sin-on-accent);font-size:.82rem;font-weight:700;letter-spacing:-.02em;line-height:1;box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 1px 2px rgba(15,23,42,.12)}
.app-nav{display:flex;align-items:center;gap:.4rem .45rem;flex-wrap:wrap;min-width:0}
.app-body .app-nav a{display:flex;align-items:center;gap:.48rem;padding:.46rem .65rem;border-radius:.55rem;color:var(--sin-muted);text-decoration:none;font-size:.87rem;font-weight:600;overflow-wrap:anywhere;transition:background-color .14s ease,color .14s ease,box-shadow .14s ease}
.app-nav-icon{width:1rem;height:1rem;flex:none;opacity:.7;transition:opacity .14s ease}
.app-nav-count{margin-inline-start:auto;padding:.08rem .44rem;border-radius:999px;background:var(--sin-canvas);border:1px solid var(--sin-border);color:var(--sin-muted);font-size:.72rem;font-weight:700;line-height:1.35;font-variant-numeric:tabular-nums}
.app-nav-count[data-alert="true"]{background:var(--sin-warning-surface);border-color:transparent;color:var(--sin-warning-text)}
.app-nav-count-muted{opacity:.8}
.app-body .app-nav a:hover .app-nav-icon,.app-body .app-nav a[aria-current="page"] .app-nav-icon{opacity:1}
.app-body .app-nav a:hover,.app-body .app-nav a[aria-current="page"]{background:var(--sin-accent-surface);color:var(--sin-accent-text)}
.app-body .app-nav a[aria-current="page"]{font-weight:700;box-shadow:inset 0 0 0 1px var(--sin-border)}
.app-body .app-nav a[aria-current="page"] .app-nav-count:not([data-alert="true"]){background:var(--sin-surface);color:var(--sin-accent-text)}
.app-body .app-nav a:focus-visible{outline-offset:2px}
.app-body .app-nav .back-to-apps{margin-inline-start:.25rem;padding-inline-start:.8rem;border-inline-start:1px solid var(--sin-border);border-start-start-radius:0;border-end-start-radius:0}
.app-body .preview-note{display:inline-flex;align-items:center;gap:.45rem;margin:0 0 .8rem;padding:.24rem .68rem;border:1px solid var(--sin-border);border-radius:999px;background:var(--sin-surface);color:var(--sin-muted);font-size:.8rem}
.app-body .preview-note::before{content:"";width:.42rem;height:.42rem;flex:none;border-radius:50%;background:var(--sin-accent)}
.app-body .preview-note strong{color:var(--sin-text)}

.app-body :is(input,select,textarea,button){max-width:100%;font:inherit}
.app-body :is(input:not([type=checkbox],[type=radio],[type=hidden],[class*="pui-"]),select:not([class*="pui-"]),textarea:not([class*="pui-"])){min-width:0;width:100%;min-height:2.65rem;padding:.52rem .68rem;border:1px solid var(--sin-input-border);border-radius:var(--sin-control-radius);background:var(--sin-surface);color:var(--sin-text)}
.app-body :is(input[type=checkbox],input[type=radio]){width:1.05em;height:1.05em;margin:0;vertical-align:middle;accent-color:var(--sin-accent)}
.app-body button:not([class*="pui-"]){min-height:2.65rem;padding:.52rem .92rem;border:1px solid var(--sin-input-border);border-radius:var(--sin-control-radius);background:var(--sin-surface);color:var(--sin-text);font-size:.88rem;font-weight:700;cursor:pointer;transition:background-color .14s ease,border-color .14s ease,color .14s ease,transform .08s ease}
.app-body button:not([class*="pui-"]):hover:not(:disabled){border-color:var(--sin-accent);background:var(--sin-accent-surface);color:var(--sin-accent-text)}
.app-body button:not([class*="pui-"]):active:not(:disabled){transform:translateY(1px)}
.app-body button:not([class*="pui-"]):disabled{opacity:.5;cursor:not-allowed}
.app-body :is(.entity-controls,.entity-detail form){display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr));align-items:end;gap:.8rem}
.app-body :is(.workflow-entry,.entity-entry){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:.95rem 1.15rem}
.app-body :is(.workflow-entry,.entity-entry,.entity-controls,.entity-detail form) label:not([class*="pui-"]){display:grid;gap:.3rem;min-width:0;color:var(--sin-text);font-size:.86rem;font-weight:600}
.app-body .entity-entry label.entity-checkbox{display:inline-flex;align-items:center;gap:.45rem;grid-column:1/-1}
.app-body .workflow-entry label:not([class*="pui-"]){margin-bottom:.25rem}
.app-body :is(.workflow-entry,.entity-entry)>button,.app-body :is(.workflow-entry,.entity-entry) button[type="submit"]{grid-column:1/-1;justify-self:start;margin-top:.2rem}
@media(max-width:600px){.app-body :is(.workflow-entry,.entity-entry){grid-template-columns:minmax(0,1fr)}}
.app-body .workflow-entry [aria-invalid="true"]{border-color:var(--sin-danger-text)}
.workflow-field-error{display:block;margin-top:.3rem;color:var(--sin-danger-text);font-size:.82rem;font-weight:600}
.app-body .workflow-confirmation{flex:1 0 100%;margin:0 0 .35rem;padding:.55rem .8rem;border-inline-start:.25rem solid var(--sin-success-text);border-radius:.35rem;color:var(--sin-text);background:var(--sin-success-surface);font-weight:600}
.app-page-heading>.workflow-confirmation{margin-top:.8rem}
.app-body .workflow-form-error{padding:.7rem .85rem;border:1px solid var(--sin-danger-text);border-radius:.65rem;color:var(--sin-danger-text);background:var(--sin-danger-surface)}
.app-body :is(.workflow-entry,.entity-entry,.entity-controls,.entity-detail form)>button,.app-body :is(.workflow-entry,.entity-entry,.entity-controls,.entity-detail form) button[type="submit"]{justify-self:start;border-color:var(--sin-accent);background:var(--sin-accent);color:var(--sin-on-accent);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),0 1px 2px rgba(15,23,42,.12);transition:background-color .14s ease,box-shadow .14s ease,transform .08s ease}
.app-body :is(.workflow-entry,.entity-entry,.entity-controls,.entity-detail form)>button:hover:not(:disabled),.app-body :is(.workflow-entry,.entity-entry,.entity-controls,.entity-detail form) button[type="submit"]:hover:not(:disabled){background:color-mix(in srgb,var(--sin-accent) 88%,var(--sin-text));border-color:color-mix(in srgb,var(--sin-accent) 88%,var(--sin-text));color:var(--sin-on-accent)}
.app-body .workflow-entry{margin:0 0 1.25rem}
.workflow-entry+.empty-state,.entity-entry+.empty-state{margin-top:1rem}
.workflow-rows,.entity-saved,.records-list{display:grid;gap:var(--app-row-gap,.65rem);margin:0;padding:0;list-style:none}
.workflow-rows{gap:0;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface);overflow:hidden}
.entity-saved{margin-top:1rem}
.entity-saved>li,.records-list>li{min-width:0;padding:var(--app-row-padding,.88rem) 1.05rem;border:1px solid var(--sin-border);border-radius:var(--sin-inner-radius);background:var(--sin-surface);box-shadow:0 1px 2px rgba(15,23,42,.03);overflow-wrap:anywhere;transition:border-color .14s ease,box-shadow .14s ease}
.workflow-rows>li{min-width:0;padding:var(--app-row-padding,.92rem) 1.15rem;border:0;border-bottom:1px solid var(--sin-border);border-radius:0;background:transparent;box-shadow:none;overflow-wrap:anywhere;transition:background-color .14s ease}
.workflow-rows>li:last-child{border-bottom:0}
.workflow-rows>li[data-tone="warning"]{border-inline-start:3px solid var(--sin-warning-text)}
.workflow-rows>li[data-tone="danger"]{border-inline-start:3px solid var(--sin-danger-text)}
.workflow-rows>li:hover{background:var(--sin-surface-subtle)}
.workflow-record-heading{display:flex;align-items:center;justify-content:space-between;gap:.45rem .85rem;flex-wrap:wrap}
.workflow-record-heading strong{font-size:1rem;font-weight:700;letter-spacing:-.015em}
.app-body .workflow-record-heading a{color:var(--sin-text);text-decoration:none}
.app-body .workflow-record-heading a:hover{color:var(--sin-accent-text);text-decoration:underline;text-underline-offset:.18em}
.record-state{display:inline-flex;align-items:center;gap:.35rem;padding:.2rem .58rem;border-radius:999px;background:var(--sin-accent-surface);color:var(--sin-accent-text);font-size:.75rem;font-weight:700;line-height:1.4;white-space:nowrap}
.record-state::before{content:"";width:.4rem;height:.4rem;flex:none;border-radius:50%;background:currentColor}
[data-tone="success"] .record-state{background:var(--sin-success-surface);color:var(--sin-success-text)}
[data-tone="warning"] .record-state{background:var(--sin-warning-surface);color:var(--sin-warning-text)}
[data-tone="danger"] .record-state{background:var(--sin-danger-surface);color:var(--sin-danger-text)}
.record-status-pill{display:inline-flex;align-items:center;gap:.4rem;margin:0 0 .65rem;padding:.24rem .68rem;border-radius:999px;background:var(--sin-accent-surface);color:var(--sin-accent-text);font-size:.82rem;font-weight:700}
.record-status-pill[data-tone="success"]{background:var(--sin-success-surface);color:var(--sin-success-text)}
.record-status-pill[data-tone="warning"]{background:var(--sin-warning-surface);color:var(--sin-warning-text)}
.record-status-pill[data-tone="danger"]{background:var(--sin-danger-surface);color:var(--sin-danger-text)}
.workflow-rows .workflow-run{margin:.5rem 0 0;color:var(--sin-muted);font-size:.8rem}
.workflow-deadline-rel{color:var(--sin-text);font-weight:600}
.workflow-deadline-exact{color:var(--sin-muted);font-size:.78rem}
.workflow-rows form{display:flex;align-items:center;flex-wrap:wrap;gap:.45rem .65rem;margin:.7rem 0 0}
.workflow-rows form label{display:inline-flex;align-items:center;gap:.4rem;font-size:.84rem;color:var(--sin-text)}
.workflow-rows form.workflow-decision-form{padding:.75rem .95rem;border:0;border-inline-start:2px solid var(--sin-accent);border-radius:0 var(--sin-control-radius) var(--sin-control-radius) 0;background:var(--sin-surface-subtle)}
.workflow-rows .workflow-decision-form label:has(textarea){display:grid;flex-basis:100%;max-width:34rem}
.workflow-deadline-tag{display:inline-block;border:1px solid currentColor;border-radius:.4rem;padding:.12rem .4rem;font-size:.76rem;font-weight:700}
.workflow-deadline-tag[data-tone="warning"]{border-color:transparent;border-radius:999px;padding:.14rem .5rem;background:var(--sin-warning-surface);color:var(--sin-warning-text)}
.workflow-deadline-tag[data-tone="danger"]{border-color:transparent;border-radius:999px;padding:.14rem .5rem;background:var(--sin-danger-surface);color:var(--sin-danger-text)}
.workflow-decision-options{display:flex;flex-wrap:wrap;align-items:center;gap:.45rem;margin-top:.72rem;padding-top:.68rem;border-top:1px solid var(--sin-border)}
.workflow-decision-options>details{min-width:0;max-width:100%}
.workflow-decision-options>details[open]{flex-basis:100%}
.workflow-decision-options summary{list-style:none;display:inline-flex;align-items:center;gap:.42rem;width:fit-content;min-height:2.28rem;padding:.4rem .78rem;border:1px solid var(--sin-border);border-radius:.55rem;background:var(--sin-surface);color:var(--sin-text);cursor:pointer;font-size:.83rem;font-weight:600;box-shadow:0 1px 2px rgba(15,23,42,.04);transition:background-color .14s ease,border-color .14s ease,color .14s ease}
.workflow-decision-options summary::-webkit-details-marker{display:none}
.action-icon{width:.92rem;height:.92rem;flex:none;opacity:.85}
.workflow-decision-options summary:has([data-action-tone="success"]) .action-icon{color:var(--sin-success-text)}
.workflow-decision-options summary:has([data-action-tone="danger"]) .action-icon{color:var(--sin-danger-text)}
.workflow-decision-options summary:hover,.workflow-decision-options details[open]>summary{border-color:var(--sin-accent);background:var(--sin-accent-surface);color:var(--sin-accent-text)}
.workflow-decision-options summary:has([data-action-tone="success"]):hover,.workflow-decision-options details[open]>summary:has([data-action-tone="success"]){border-color:var(--sin-success-text);background:var(--sin-success-surface);color:var(--sin-success-text)}
.workflow-decision-options summary:has([data-action-tone="danger"]):hover,.workflow-decision-options details[open]>summary:has([data-action-tone="danger"]){border-color:var(--sin-danger-text);background:var(--sin-danger-surface);color:var(--sin-danger-text)}
.workflow-decision-options button{display:inline-flex;align-items:center;gap:.4rem;min-height:2.3rem;padding:.42rem .85rem}
.workflow-decision-options button[data-action-tone="success"]{background:var(--sin-success-text);border-color:var(--sin-success-text);color:var(--sin-canvas)}
.workflow-decision-options button[data-action-tone="danger"]{background:var(--sin-danger-text);border-color:var(--sin-danger-text);color:var(--sin-canvas)}
.workflow-rows .workflow-decision-options form{margin:.5rem 0 0}
.workflow-history{margin-top:1.35rem}
.workflow-history ol{list-style:none;margin:.65rem 0;padding:0;border-inline-start:2px solid var(--sin-border)}
.workflow-history li{padding:.2rem .75rem .7rem;overflow-wrap:anywhere}
.workflow-history li span,.workflow-history time{color:var(--sin-muted);font-size:.83rem}
.app-body .workflow-history li p{margin:.15rem 0}
.workflow-history-reason{white-space:pre-wrap}
.workflow-rows form .workflow-field-error{flex-basis:100%;margin:0}
.workflow-rows>li{scroll-margin-top:1rem}
.empty-state{padding:.75rem .9rem;border:1px dashed var(--sin-border);border-radius:var(--sin-inner-radius);background:var(--sin-surface-subtle);font-size:.92rem}

.entity-table{max-width:100%;overflow:auto;margin:.65rem 0;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface)}
.app-body table{width:100%;border-collapse:collapse;font-size:.9rem;text-align:start;font-variant-numeric:tabular-nums}
.app-body caption{text-align:start;padding:.67rem .8rem;color:var(--sin-muted);font-size:.8rem;font-weight:600}
.app-body :is(th,td){padding:var(--app-cell-padding,.68rem) .85rem;text-align:start;border-bottom:1px solid var(--sin-border);overflow-wrap:break-word}
.app-body th{background:var(--sin-surface-subtle);color:var(--sin-muted);font-size:.73rem;font-weight:700;letter-spacing:.045em;text-transform:uppercase}
.app-body tbody tr:hover{background:var(--sin-canvas)}
.app-body tbody tr:last-child td{border-bottom:0}
.entity-table tr[data-selected]{background:var(--sin-accent-surface)}
.entity-table td a{font-weight:600}
.entity-adaptive-table :is(th,td):last-child{white-space:nowrap;overflow-wrap:normal}
.entity-pager,.workflow-pagination{display:flex;align-items:center;gap:.75rem;flex-wrap:wrap;color:var(--sin-muted);font-size:.83rem}
.workflow-pagination{margin-top:.8rem}
.workflow-filter-panel{margin:0 0 .85rem;padding:0;border:0;border-radius:0;background:transparent}
.workflow-filters{display:flex;align-items:end;gap:.65rem;flex-wrap:wrap;scroll-margin-top:1rem}
.workflow-filters label{display:grid;gap:.3rem;flex:1 1 11rem;min-width:0;font-size:.86rem;font-weight:600}
.workflow-filters a{align-self:center;font-size:.88rem}
.app-body .workflow-result-count{margin:0;font-size:.82rem}
.workflow-filter-footer{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.35rem .75rem;margin-top:.55rem}
.workflow-jump-bar{margin:.45rem 0 .65rem;text-align:end}
.app-body .workflow-jump-link{font-size:.82rem;font-weight:600;text-decoration:none}
.app-body .workflow-jump-link:hover{text-decoration:underline}
.browse-detail-pattern{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,.85fr);align-items:start;gap:1.25rem}
.browse-detail-pattern[data-selection-active="false"]{grid-template-columns:minmax(0,1fr)}
.browse-detail-pattern[data-selection-active="false"]>.browse-detail-panel{display:none}
.browse-detail-pattern>div{min-width:0}
.browse-detail-panel{position:sticky;top:5rem}
.entity-detail a{display:inline-block;margin-bottom:.5rem;font-size:.88rem}
.entity-lifecycle-form{margin-top:.85rem}
.entity-portability{margin-top:1.15rem;padding:.75rem .9rem;border:1px solid var(--sin-border);border-radius:var(--sin-inner-radius);background:var(--sin-surface-subtle)}
.entity-portability summary{cursor:pointer;font-size:.9rem;font-weight:600}
.entity-export-links{display:flex;flex-wrap:wrap;gap:.75rem;margin:.7rem 0}
.entity-import-form,.entity-import-preview form{display:grid;gap:.65rem;margin-top:.65rem}
.entity-import-issues ul{margin:.3rem 0 .65rem;padding-inline-start:1.2rem}
.entity-detail dl{display:grid;grid-template-columns:minmax(0,.85fr) minmax(0,1fr);gap:.4rem .85rem;margin:.45rem 0 .9rem}
.entity-conflict ul{display:grid;gap:.45rem;list-style:none;margin:.65rem 0;padding:0}
.entity-conflict li{padding:.6rem .7rem;border:1px solid var(--sin-border);border-radius:.55rem;overflow-wrap:anywhere}
.entity-detail .entity-conflict dl{margin-bottom:0}
.entity-detail dt,.record-facts dt,.workflow-values dt,.workflow-register-cards dt{color:var(--sin-muted);font-size:.78rem;font-weight:600;overflow-wrap:anywhere}
.entity-detail dd,.record-facts dd,.workflow-values dd,.workflow-register-cards dd{margin:0;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.record-facts,.workflow-values,.workflow-register-cards dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,8.75rem),1fr));gap:.5rem .8rem;margin:.55rem 0 0}
.record-facts>div{min-width:0;padding:.55rem .25rem .55rem 0;border:0;border-top:1px solid var(--sin-border);border-radius:0;background:transparent}
.record-facts>div[data-tone="warning"],.workflow-values>div[data-tone="warning"]{border-inline-start:3px solid var(--sin-warning-text)}
.record-facts>div[data-tone="danger"],.workflow-values>div[data-tone="danger"]{border-inline-start:3px solid var(--sin-danger-text)}
.record-facts>div[data-tone="success"],.workflow-values>div[data-tone="success"]{border-inline-start:3px solid var(--sin-success-text)}
.record-facts>div[data-tone="warning"] dd,.workflow-values>div[data-tone="warning"] dd{color:var(--sin-warning-text);font-weight:600}
.record-facts>div[data-tone="danger"] dd,.workflow-values>div[data-tone="danger"] dd{color:var(--sin-danger-text);font-weight:600}
.record-facts>div[data-tone="success"] dd,.workflow-values>div[data-tone="success"] dd{color:var(--sin-success-text);font-weight:600}
.app-panels .entity-detail{margin-top:.8rem}
.app-panels .browse-detail-panel .entity-detail{margin-top:0}
.browse-detail-panel .entity-detail dl{grid-template-columns:minmax(0,1fr);gap:.16rem}
.browse-detail-panel .entity-detail dd+dt{margin-top:.55rem}
.browse-detail-panel .entity-detail .empty-state{margin-top:.4rem}
.entity-mobile-cards,.workflow-register-cards{display:none;list-style:none;margin:.75rem 0;padding:0}
:is(.entity-mobile-cards,.workflow-register-cards)>li{min-width:0;margin:0;padding:var(--app-row-padding,.8rem) .9rem;border:1px solid var(--sin-border);border-radius:var(--sin-inner-radius);background:var(--sin-surface)}
.entity-mobile-cards dl{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:.22rem .65rem;margin:0 0 .5rem}
.entity-mobile-cards dt{color:var(--sin-muted);font-size:.8rem;font-weight:600;overflow-wrap:anywhere}
.entity-mobile-cards dd{margin:0;overflow-wrap:anywhere}
:is(.entity-mobile-cards,.workflow-register-cards) a{display:inline-block;padding:.28rem 0;font-weight:600}
.entity-mobile-cards li[data-selected]{background:var(--sin-accent-surface)}
.workflow-register-cards .record-state{margin-left:.45rem}
.entity-card-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,17.5rem),1fr));gap:1rem;margin:.85rem 0;padding:0;list-style:none}
.entity-card-grid>li{display:flex;flex-direction:column;gap:.55rem;min-width:0;padding:1.15rem 1.25rem;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface);box-shadow:0 1px 2px rgba(15,23,42,.04);transition:border-color .14s ease,transform .14s ease,box-shadow .14s ease}
.entity-card-grid>li:hover{border-color:color-mix(in srgb,var(--sin-accent) 48%,var(--sin-border));transform:translateY(-1px);box-shadow:0 10px 22px -12px rgba(15,23,42,.16)}
.entity-card-grid>li[data-selected]{border-color:var(--sin-accent);background:var(--sin-accent-surface)}
.entity-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:.5rem}
.entity-card-title{margin:0;font-size:1rem;font-weight:700;letter-spacing:-.018em;color:var(--sin-text);line-height:1.28;overflow-wrap:anywhere}
.entity-card-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.35rem .65rem;margin:0;padding-top:.45rem;border-top:1px solid var(--sin-border)}
.entity-card-facts dt{color:var(--sin-muted);font-size:.72rem;font-weight:600;overflow-wrap:anywhere}
.entity-card-facts dd{margin:.06rem 0 0;font-size:.84rem;font-weight:600;color:var(--sin-text);overflow-wrap:anywhere}
.entity-card-footer{margin-top:auto;padding-top:.55rem;border-top:1px solid var(--sin-border);display:flex;justify-content:flex-end}
.entity-card-footer a{font-size:.83rem;font-weight:700;text-decoration:none}
.ops-overview-strip{padding:0 0 1rem;border:0;border-bottom:1px solid var(--sin-border);border-radius:0;background:transparent;display:grid;gap:.65rem;box-shadow:none}
.ops-overview-strip .ops-hero{padding:0;border:0;border-radius:0;background:none;box-shadow:none;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.5rem 1rem}
.ops-overview-strip .ops-hero-copy{display:flex;align-items:baseline;flex-wrap:wrap;gap:.2rem .65rem;flex:1 1 16rem;min-width:0}
.ops-overview-strip .ops-eyebrow{margin:0;font-size:.68rem}
.ops-overview-strip .ops-hero h2{margin:0;font-size:1.08rem;letter-spacing:-.018em;max-width:none}
.ops-overview-strip .ops-hero p:not(.ops-eyebrow){display:none}
.ops-overview-strip .ops-actions{margin:0;gap:.4rem}
.app-body .ops-overview-strip .ops-actions a{padding:.34rem .7rem;font-size:.8rem}
.ops-overview-strip .ops-metrics{display:flex;flex-wrap:wrap;gap:.45rem;margin:0}
.ops-overview-strip .ops-metrics>div{flex:0 1 auto;display:inline-flex;align-items:baseline;gap:.45rem;padding:.38rem .72rem;border:1px solid var(--sin-border);border-radius:999px;background:var(--sin-surface);box-shadow:none}
.ops-overview-strip .ops-metrics dt{font-size:.76rem;white-space:nowrap}
.ops-overview-strip .ops-metrics dd:not(.ops-metric-action){margin:0;font-size:.92rem;line-height:1.2}
.ops-overview-strip .ops-metrics .ops-metric-action{display:none}
.ops-overview-strip .ops-attention{margin-top:.35rem;padding:.85rem 1rem;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface);box-shadow:none}

.content-pattern{display:grid;gap:1rem;min-width:0}
.content-sections{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:1rem;min-width:0}
.content-pattern>header{padding:clamp(1.2rem,3.8vw,2.7rem);border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-accent-surface)}
.content-pattern>header h2{margin:0;color:var(--sin-text);font-size:clamp(1.4rem,3.6vw,2.5rem)}
.content-pattern>header p{max-width:60ch;margin:.55rem 0 0}
.app-panels:has(.ops-overview) .content-pattern{margin-top:.25rem;padding-top:1rem;border-top:1px solid var(--sin-border)}
.app-panels:has(.ops-overview) .content-pattern>header{padding:0;border:0;background:none}
.app-panels:has(.ops-overview) .content-pattern>header h2{font-size:1.05rem;letter-spacing:-.015em}
.app-panels:has(.ops-overview) .content-pattern>header p{font-size:.86rem;margin:.2rem 0 0}
.app-panels:has(.ops-overview) .content-sections{gap:.75rem}
.app-panels:has(.ops-overview) .content-sections>section{padding:.8rem .95rem;background:var(--sin-surface-subtle);box-shadow:none}
.app-panels:has(.ops-overview) .content-sections h3{font-size:.88rem}
.app-panels:has(.ops-overview) .content-sections p{font-size:.83rem;margin:.25rem 0 0}
.app-body .form-pattern-intro{max-width:65ch;margin:0 0 .55rem}
.ops-hero{padding:0 0 1rem;border:0;border-bottom:1px solid var(--sin-border);border-radius:0;background:none;box-shadow:none}
.ops-hero .ops-eyebrow{margin:0 0 .4rem;color:var(--sin-accent-text);font-size:.72rem;font-weight:700;letter-spacing:.09em;text-transform:uppercase}
.ops-hero h2{max-width:26ch;margin:0;font-size:clamp(1.6rem,4vw,3rem);letter-spacing:-.03em}
.ops-hero p{max-width:65ch}
.ops-actions{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin-top:1rem}
.app-body .ops-actions a{display:inline-flex;align-items:center;padding:.48rem .85rem;border:1px solid var(--sin-border);border-radius:var(--sin-control-radius);background:var(--sin-surface);color:var(--sin-text);font-size:.84rem;font-weight:600;text-decoration:none;box-shadow:0 1px 2px rgba(15,23,42,.04);transition:background-color .14s ease,border-color .14s ease,color .14s ease}
.app-body .ops-actions a:first-child{background:var(--sin-accent);color:var(--sin-on-accent);border-color:var(--sin-accent);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),0 1px 2px rgba(15,23,42,.12)}
.app-body .ops-actions a:hover{border-color:var(--sin-accent);color:var(--sin-accent-text)}
.app-body .ops-actions a:first-child:hover{background:color-mix(in srgb,var(--sin-accent) 88%,var(--sin-text));border-color:color-mix(in srgb,var(--sin-accent) 88%,var(--sin-text));color:var(--sin-on-accent)}
.app-body .ops-actions a:active{transform:translateY(1px)}
.ops-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,10.5rem),1fr));gap:.75rem;margin:.95rem 0 0}
.ops-metrics>div{min-width:0;padding:.95rem 1.05rem;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface);box-shadow:0 1px 2px rgba(15,23,42,.03)}
.ops-metrics>div.ops-metric-linked{position:relative;transition:border-color .15s ease,box-shadow .15s ease,transform .15s ease}
.ops-metrics>div.ops-metric-linked:hover,.ops-metrics>div.ops-metric-linked:has(:focus-visible){border-color:var(--sin-accent);background:var(--sin-surface);box-shadow:0 8px 20px -6px rgba(15,23,42,.1);transform:translateY(-1px)}
.ops-metrics dt{display:flex;align-items:center;gap:.4rem;color:var(--sin-muted);font-size:.8rem;font-weight:600}
.ops-metrics>div[data-tone] dt::before{content:"";width:.45rem;height:.45rem;flex:none;border-radius:50%}
.ops-metrics>div[data-tone="success"] dt::before{background:var(--sin-success-text)}
.ops-metrics>div[data-tone="warning"] dt::before{background:var(--sin-warning-text)}
.ops-metrics>div[data-tone="danger"] dt::before{background:var(--sin-danger-text)}
.ops-metrics dd:not(.ops-metric-action){margin:.24rem 0 0;font-size:clamp(1.12rem,2.1vw,1.82rem);letter-spacing:-.035em;font-weight:700;line-height:1.1;white-space:nowrap;font-variant-numeric:tabular-nums}
.ops-metrics>div[data-tone="success"] dd:not(.ops-metric-action){color:var(--sin-success-text)}
.ops-metrics>div[data-tone="warning"] dd:not(.ops-metric-action){color:var(--sin-warning-text)}
.ops-metrics>div[data-tone="danger"] dd:not(.ops-metric-action){color:var(--sin-danger-text)}
.ops-metrics .ops-metric-action{margin:.46rem 0 0;font-size:.76rem;font-weight:600;letter-spacing:0;opacity:.88}
.ops-metrics>div.ops-metric-linked:hover .ops-metric-action{opacity:1}
.app-body .ops-metric-link{text-decoration:none}
.ops-metric-link::after{content:"";position:absolute;inset:0;border-radius:var(--sin-radius)}
.ops-metric-link:hover{text-decoration:underline}
.ops-insights{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:.85rem;margin-top:.85rem;align-items:start}
.ops-insights-side{display:grid;gap:.85rem;min-width:0}
.ops-attention,.ops-breakdown{margin-top:.85rem;padding:.95rem 1.05rem;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface);box-shadow:0 1px 2px rgba(15,23,42,.03);min-width:0}
.ops-insights .ops-attention,.ops-insights .ops-breakdown{margin-top:0}
.ops-breakdown-head{display:flex;justify-content:space-between;align-items:baseline;gap:.5rem;margin-bottom:.65rem;font-size:.82rem}
.ops-breakdown-title{font-weight:700;color:var(--sin-text)}
.ops-breakdown-total{color:var(--sin-muted);font-size:.78rem;font-variant-numeric:tabular-nums}
.app-body .ops-attention-all{font-size:.78rem;font-weight:600;text-decoration:none}
.app-body .ops-attention-all:hover{text-decoration:underline}
.ops-attention-list{list-style:none;margin:0;padding:0}
.ops-attention-list li{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.58rem 0;border-top:1px solid var(--sin-border)}
.ops-attention-list li:first-child{border-top:0;padding-top:.1rem}
.ops-attention-list li:last-child{padding-bottom:.1rem}
.ops-attention-main{min-width:0;display:grid;gap:.12rem}
.app-body .ops-attention-title{color:var(--sin-text);font-size:.88rem;font-weight:600;text-decoration:none;overflow-wrap:anywhere}
.app-body a.ops-attention-title:hover{color:var(--sin-accent-text);text-decoration:underline}
.ops-attention-meta{color:var(--sin-muted);font-size:.76rem}
.ops-attention-right{display:flex;align-items:center;gap:.5rem;flex:none}
.ops-attention-amount{font-size:.83rem;font-weight:700;color:var(--sin-text);font-variant-numeric:tabular-nums}
.ops-breakdown-bar{display:flex;gap:2px;height:.5rem;border-radius:999px;overflow:hidden;background:var(--sin-canvas)}
.ops-bar-segment{min-width:6px;background:var(--sin-accent)}
.ops-bar-segment[data-tone="warning"]{background:var(--sin-warning-text)}
.ops-bar-segment[data-tone="danger"]{background:var(--sin-danger-text)}
.ops-bar-segment[data-tone="success"]{background:var(--sin-success-text)}
.ops-breakdown-legend,.ops-cat-list{display:grid;gap:.48rem;margin:.72rem 0 0;padding:0;list-style:none;font-size:.8rem;font-variant-numeric:tabular-nums}
.ops-breakdown-legend li,.ops-cat-list li{display:grid;grid-template-columns:minmax(0,1fr) 4.2rem auto;align-items:center;gap:.65rem;color:var(--sin-muted)}
.ops-legend-meta{display:inline-flex;align-items:center;gap:.4rem;min-width:0}
.ops-legend-dot{width:.48rem;height:.48rem;border-radius:50%;flex:none;background:var(--sin-accent)}
.ops-breakdown-legend li[data-tone="warning"] .ops-legend-dot,.ops-breakdown-legend li[data-tone="warning"] .ops-legend-fill{background:var(--sin-warning-text)}
.ops-breakdown-legend li[data-tone="danger"] .ops-legend-dot,.ops-breakdown-legend li[data-tone="danger"] .ops-legend-fill{background:var(--sin-danger-text)}
.ops-breakdown-legend li[data-tone="success"] .ops-legend-dot,.ops-breakdown-legend li[data-tone="success"] .ops-legend-fill{background:var(--sin-success-text)}
.ops-legend-label,.ops-cat-label{color:var(--sin-text);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ops-legend-track{height:.34rem;border-radius:999px;background:var(--sin-canvas);overflow:hidden}
.ops-legend-fill{display:block;height:100%;border-radius:999px;background:var(--sin-accent)}
.ops-legend-nums,.ops-cat-nums{display:inline-flex;align-items:baseline;justify-content:flex-end;gap:.38rem;min-width:3.8rem}
.ops-legend-count,.ops-cat-nums strong{color:var(--sin-text);font-weight:700}
.ops-legend-pct,.ops-cat-nums span{color:var(--sin-muted);font-size:.74rem}
@media(max-width:920px){.ops-insights{grid-template-columns:minmax(0,1fr)}}
[data-table-mount]{min-width:0;--pd-surface:var(--sin-surface);--pd-border:var(--sin-border);--pd-text:var(--sin-text);--pd-accent:var(--sin-accent)}
/* The pinned table pack puts its toolbar first under the root. */
[data-table-mount] .pt-table-root>div:first-child{flex-wrap:wrap}
[data-table-mount] .pt-table-root>div:first-child>div{min-width:0;max-width:100%;flex-wrap:wrap}
.pallattu-chart-mount:not([hidden]){min-height:210px}
.pallattu-deck-mount:not([hidden]){min-height:250px}
.pallattu-deck-mount .pd-chart-export-bar{display:none}
:is(.chart-panel,.deck-panel,.split-pane-panel,.action-menu-panel,.dialog-panel,.tabs-panel,.command-palette-panel,.query-builder-panel,.data-ingest-panel,.accordion-panel,.stepper-panel)>h2,:is(.kanban-board .kanban-head,.timeline-view .timeline-head,.schedule-view .schedule-head,.calendar-view .calendar-head,.tree-view .tree-head) h2{font-size:1rem;letter-spacing:-.015em;line-height:1.25}

.app-masthead .app-nav{gap:.25rem}
.app-masthead .app-nav a{padding:.34rem .54rem;font-size:.82rem}
@media(max-width:790px){
 .app-masthead-inner{padding:.55rem var(--gutter);gap:.4rem .75rem;flex-wrap:wrap;justify-content:flex-start}
 .app-masthead .app-nav{flex-wrap:nowrap;overflow-x:auto;max-width:100%;scrollbar-width:none;align-items:center}
 .app-masthead .app-nav::-webkit-scrollbar{display:none}
 .app-masthead .app-nav a{flex:0 0 auto;white-space:nowrap;padding:.36rem .55rem}
}
@media(max-width:650px){
 .app-masthead-inner{flex-wrap:wrap;justify-content:flex-start}
 .app-nav{gap:.4rem .35rem}
 .app-body .app-nav a{padding:.4rem .55rem}
 .browse-detail-pattern{grid-template-columns:minmax(0,1fr)}
 .entity-adaptive-table,.workflow-register-table,.pallattu-table-mount{display:none}
 .entity-mobile-cards,.workflow-register-cards{display:grid;gap:.55rem}
 .browse-detail-pattern[data-selection-active="true"]>.browse-list,.browse-detail-pattern[data-selection-active="false"]>.browse-detail-panel{display:none}
 [data-table-mount] .pt-table-root>div:first-child>div{flex-basis:100%}
 [data-table-mount] .pt-table-root>div:first-child details>div{inset-inline-start:0;inline-size:max-content;max-inline-size:calc(100vw - 4rem)}
}
@media(max-width:430px){
 .app-body,.app-body[data-density="compact"]{--panel-padding:.88rem}
 .app-body main{padding-top:1.55rem}
 .ops-metrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem}
 .ops-metrics>div{padding:.7rem}
 .app-body .entity-controls{grid-template-columns:repeat(2,minmax(0,1fr));gap:.65rem}
 .entity-controls:not(.entity-controls-compact) label:has(input[name$=".q"]){grid-column:1/-1}
}
.app-body .entity-controls-compact{display:block}
.entity-primary-controls{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.55rem;align-items:end}
.entity-secondary-controls{display:flex;align-items:start;gap:.35rem .75rem;flex-wrap:wrap;margin-top:.45rem}
.entity-secondary-controls details[open]{flex-basis:100%}
.entity-secondary-controls summary{width:fit-content;max-width:100%;min-height:2.65rem;padding:.6rem .75rem;border:1px solid var(--sin-input-border);border-radius:.6rem;background:var(--sin-surface);cursor:pointer;color:var(--sin-text);font-size:.86rem;font-weight:700}
.entity-secondary-controls summary:hover,.entity-secondary-controls details[open]>summary{border-color:var(--sin-accent);background:var(--sin-accent-surface);color:var(--sin-accent-text)}
.entity-secondary-controls a{display:inline-flex;align-items:center;min-height:2.65rem;font-size:.83rem}
.entity-secondary-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,9.5rem),1fr));gap:.6rem;margin-top:.55rem}

.kanban-board{display:grid;gap:.85rem}
.kanban-head{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.5rem}
.kanban-head h2{margin:0}
.kanban-queue-link{font-size:.84rem;font-weight:600;text-decoration:none}
.kanban-queue-link:hover{text-decoration:underline}
.kanban-lanes{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(14rem,1fr);gap:.75rem;overflow-x:auto;scroll-snap-type:x proximity;padding-bottom:.35rem;align-items:start}
.kanban-lane{display:grid;gap:.55rem;padding:.7rem;border:0;border-radius:var(--sin-radius);background:color-mix(in srgb,var(--sin-border) 34%,transparent);min-width:0;scroll-snap-align:start}
.kanban-lane-head{display:flex;align-items:center;justify-content:space-between;gap:.4rem;padding-bottom:.45rem;border-bottom:2px solid var(--sin-border)}
.kanban-lane[data-tone="warning"] .kanban-lane-head{border-bottom-color:var(--sin-warning-text)}
.kanban-lane[data-tone="danger"] .kanban-lane-head{border-bottom-color:var(--sin-danger-text)}
.kanban-lane[data-tone="success"] .kanban-lane-head{border-bottom-color:var(--sin-success-text)}
.kanban-lane-head h3{margin:0;font-size:.86rem;font-weight:700;letter-spacing:-.01em}
.kanban-lane-count{display:inline-flex;align-items:center;justify-content:center;min-width:1.45rem;padding:.08rem .42rem;border-radius:999px;background:var(--sin-surface);border:1px solid var(--sin-border);color:var(--sin-muted);font-size:.72rem;font-weight:700;font-variant-numeric:tabular-nums}
.kanban-cards{display:grid;gap:.5rem;margin:0;padding:0;list-style:none}
.kanban-card{display:grid;gap:.42rem;padding:.68rem .75rem;border:1px solid var(--sin-border);border-radius:var(--sin-control-radius);background:var(--sin-surface);box-shadow:0 1px 2px rgba(15,23,42,.04);min-width:0}
.kanban-card:hover{border-color:var(--sin-accent)}
.kanban-card-title{font-size:.88rem;font-weight:700;line-height:1.3;color:var(--sin-text);text-decoration:none;overflow-wrap:anywhere}
.app-body a.kanban-card-title:hover{color:var(--sin-accent-text);text-decoration:underline}
.kanban-card-chips{display:flex;flex-wrap:wrap;gap:.3rem}
.kanban-chip{display:inline-flex;align-items:center;padding:.12rem .45rem;border-radius:.38rem;background:var(--sin-surface-subtle);border:0;color:var(--sin-muted);font-size:.73rem;font-weight:600;max-width:100%;overflow-wrap:anywhere}
.kanban-empty{margin:0;padding:.65rem;border:1px dashed var(--sin-border);border-radius:.55rem;color:var(--sin-muted);font-size:.79rem;text-align:center}
.kanban-lanes[hidden],.calendar-fallback[hidden],.timeline-list[hidden]{display:none}
.pallattu-kanban-mount:not([hidden]){min-height:220px}
@media(max-width:650px){.kanban-lanes{grid-auto-flow:row;grid-auto-columns:unset;grid-template-columns:minmax(0,1fr);overflow-x:visible}}

.calendar-view{display:grid;gap:.85rem}
.calendar-head{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.5rem}
.calendar-head h2{margin:0}
.calendar-meta{color:var(--sin-muted);font-size:.8rem;font-weight:600;text-transform:capitalize}
.calendar-fallback{display:grid;gap:0;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface);overflow:hidden}
.calendar-day-group{display:grid;gap:.38rem;padding:.85rem 1rem;border:0;border-top:1px solid var(--sin-border);border-radius:0;background:transparent}
.calendar-day-group:first-child{border-top:0}
.calendar-day-group h3{margin:0;font-size:.84rem;font-weight:700;color:var(--sin-text);font-variant-numeric:tabular-nums}
.calendar-day-group ul{display:grid;gap:.32rem;margin:0;padding:0;list-style:none}
.calendar-event-row{display:flex;align-items:baseline;justify-content:space-between;gap:.65rem;flex-wrap:wrap;font-size:.84rem}
.calendar-event-title{font-weight:600;color:var(--sin-text)}
.calendar-event-meta{font-size:.77rem;color:var(--sin-muted);font-variant-numeric:tabular-nums}
.pallattu-calendar-mount:not([hidden]){min-height:300px}

.timeline-view{display:grid;gap:.85rem}
.timeline-head{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.5rem}
.timeline-head h2{margin:0}
.timeline-meta{color:var(--sin-muted);font-size:.8rem;font-weight:600;font-variant-numeric:tabular-nums}
.timeline-list{display:grid;gap:0;margin:0;padding:0;list-style:none;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface);overflow:hidden}
.timeline-item{display:grid;gap:.32rem;padding:.82rem 1rem;border:0;border-top:1px solid var(--sin-border);border-inline-start:3px solid var(--sin-accent);border-radius:0;background:transparent}
.timeline-item:first-child{border-top:0}
.timeline-item-head{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.45rem}
.timeline-item-title{font-size:.88rem;font-weight:700;color:var(--sin-text);text-decoration:none}
.app-body a.timeline-item-title:hover{color:var(--sin-accent-text);text-decoration:underline}
.timeline-item-meta{display:flex;align-items:center;flex-wrap:wrap;gap:.38rem;font-size:.75rem;color:var(--sin-muted)}
.timeline-badge{display:inline-flex;align-items:center;padding:.1rem .44rem;border-radius:999px;background:var(--sin-surface);border:1px solid var(--sin-border);font-weight:700;color:var(--sin-text)}
.timeline-badge[data-tone="warning"]{border-color:var(--sin-warning-text);color:var(--sin-warning-text)}
.timeline-badge[data-tone="danger"]{border-color:var(--sin-danger-text);color:var(--sin-danger-text)}
.timeline-badge[data-tone="success"]{border-color:var(--sin-success-text);color:var(--sin-success-text)}
.timeline-stamp{font-variant-numeric:tabular-nums}
.timeline-item-desc{margin:0;font-size:.81rem;color:var(--sin-muted)}
.pallattu-timeline-mount:not([hidden]){min-height:220px}

.schedule-view{display:grid;gap:.85rem}
.schedule-head{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.5rem}
.schedule-head h2{margin:0}
.schedule-meta{color:var(--sin-muted);font-size:.8rem;font-weight:600}
.schedule-grid{display:grid;gap:0;overflow-x:auto;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface)}
.schedule-lane{display:grid;grid-template-columns:minmax(7.5rem,11rem) minmax(14rem,1fr);align-items:center;gap:.75rem;padding:.7rem .95rem;border:0;border-top:1px solid var(--sin-border);border-radius:0;background:transparent}
.schedule-lane:first-child{border-top:0}
.schedule-resource{font-size:.84rem;font-weight:700;color:var(--sin-text);overflow-wrap:anywhere}
.schedule-track{position:relative;display:grid;gap:.32rem;min-height:1.95rem;padding:.25rem 0;border-inline-start:1px solid var(--sin-border);padding-inline-start:.6rem}
.schedule-bar{display:flex;align-items:center;justify-content:space-between;gap:.45rem;min-height:1.75rem;padding:.22rem .55rem;border-radius:.45rem;background:var(--sin-accent-surface);border-inline-start:3px solid var(--sin-accent);color:var(--sin-accent-text);font-size:.78rem;font-weight:600;min-width:0}
.schedule-bar-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.schedule-bar-time{flex:none;font-size:.71rem;opacity:.88;font-variant-numeric:tabular-nums}
.pallattu-schedule-mount:not([hidden]){min-height:280px;overflow:auto;border:1px solid var(--sin-border);border-radius:.75rem;background:var(--sin-surface)}
@media(max-width:650px){.schedule-lane{grid-template-columns:minmax(0,1fr);gap:.4rem}.schedule-track{border-inline-start:0;border-top:1px solid var(--sin-border);padding-inline-start:0;padding-top:.45rem}}

.chart-panel{display:grid;gap:.75rem}
.chart-panel h2{margin:0}
.chart-fallback{display:grid;gap:.75rem;align-items:center}
.chart-fallback[data-kind="donut"],.chart-fallback[data-kind="pie"]{grid-template-columns:minmax(0,13rem) minmax(0,1fr)}
.sin-chart-svg{display:block;width:100%;max-width:100%;height:auto}
.sin-chart-legend{display:grid;gap:.42rem;margin:0;padding:0;list-style:none;font-size:.82rem;font-variant-numeric:tabular-nums}
.sin-chart-legend li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:.48rem}
.sin-chart-swatch{width:.62rem;height:.62rem;border-radius:3px;flex:none}
.sin-chart-label{color:var(--sin-text);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sin-chart-val{color:var(--sin-muted);font-weight:600}
@media(max-width:650px){.chart-fallback[data-kind="donut"],.chart-fallback[data-kind="pie"]{grid-template-columns:minmax(0,1fr)}}

.deck-panel{display:grid;gap:.85rem}
.deck-panel h2{margin:0}
.deck-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:.85rem}
.deck-widget{display:grid;gap:.55rem;align-content:start;padding:1rem 1.1rem;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface);min-width:0}
.deck-widget h3{margin:0;font-size:.95rem;font-weight:700}
.deck-kpi-value{margin:0;font-size:clamp(1.5rem,3vw,2.15rem);font-weight:700;letter-spacing:-.04em;color:var(--sin-accent-text);font-variant-numeric:tabular-nums}
.deck-kpi-note{margin:0;font-size:.8rem;color:var(--sin-muted)}
.pallattu-deck-mount:not([hidden]){min-height:300px}

.query-builder-panel{display:grid;gap:.85rem}
.query-builder-panel h2{margin:0}
.pallattu-query-mount:not([hidden]){padding:.65rem;border:1px solid var(--sin-border);border-radius:var(--sin-inner-radius);background:var(--sin-surface-subtle)}
.query-results-head{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.5rem;font-size:.83rem;color:var(--sin-muted)}
.query-results-count{font-weight:700;color:var(--sin-text);font-variant-numeric:tabular-nums}

.data-ingest-panel{display:grid;gap:.75rem}
.data-ingest-panel h2{margin:0}
.ingest-schema-list{display:flex;flex-wrap:wrap;gap:.38rem;margin:0;padding:0;list-style:none}
.ingest-schema-list li{display:inline-flex;align-items:center;gap:.32rem;padding:.24rem .55rem;border:1px solid var(--sin-border);border-radius:999px;background:var(--sin-surface-subtle);font-size:.78rem;font-weight:600}
.ingest-schema-list span{color:var(--sin-muted);font-size:.72rem}
.ingest-sample{padding:.65rem .8rem;border:1px solid var(--sin-border);border-radius:var(--sin-inner-radius);background:var(--sin-surface-subtle);font-size:.78rem;overflow-x:auto}
.ingest-sample summary{cursor:pointer;font-weight:600;font-size:.83rem}
.ingest-sample pre{margin:.5rem 0 0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.75rem;white-space:pre}
.pallattu-ingest-mount:not([hidden]){display:grid;gap:.75rem}
.ingest-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:.5rem}

.tabs-fallback[hidden],.accordion-fallback[hidden],.stepper-fallback[hidden],.tree-fallback[hidden],.command-fallback[hidden]{display:none}
.tabs-panel,.accordion-panel,.stepper-panel,.tree-view,.command-palette-panel{display:grid;gap:.85rem}
.tabs-panel h2,.accordion-panel h2,.stepper-panel h2,.tree-view h2,.command-palette-panel h2{margin:0}
.tabs-fallback{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:.75rem}
.tabs-fallback-item{padding:.9rem 1.05rem;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface)}
.tabs-fallback-item h3{margin:0 0 .35rem;font-size:.92rem;font-weight:700;display:flex;align-items:center;gap:.45rem}
.tabs-fallback-badge,.tree-badge{display:inline-flex;align-items:center;padding:.08rem .42rem;border-radius:999px;border:1px solid var(--sin-border);background:var(--sin-surface-subtle);font-size:.72rem;font-weight:600;color:var(--sin-muted)}
.tabs-fallback-item p,.accordion-fallback-item p,.stepper-fallback-desc{margin:0;font-size:.84rem;color:var(--sin-muted);line-height:1.45}
.accordion-fallback{display:grid;gap:0;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface);overflow:hidden}
.accordion-fallback-item{padding:.85rem 1.05rem;border:0;border-top:1px solid var(--sin-border);border-radius:0;background:transparent}
.accordion-fallback-item:first-child{border-top:0}
.accordion-fallback-item summary{cursor:pointer;font-weight:700;font-size:.9rem;color:var(--sin-text)}
.accordion-fallback-item p{margin-top:.45rem}
.stepper-fallback{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr));gap:.75rem;margin:0;padding:0;list-style:none}
.stepper-fallback-step{display:grid;gap:.25rem;padding:.85rem .95rem;border:1px solid var(--sin-border);border-top:3px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface)}
.stepper-fallback-step[data-status="completed"]{border-top-color:var(--sin-success-text)}
.stepper-fallback-step[data-status="current"]{border-top-color:var(--sin-accent)}
.stepper-fallback-step[data-status="error"]{border-top-color:var(--sin-danger-text)}
.stepper-fallback-title{font-weight:700;font-size:.88rem;color:var(--sin-text);text-decoration:none}
.app-body a.stepper-fallback-title:hover{color:var(--sin-accent-text);text-decoration:underline}
.tree-head{display:flex;align-items:baseline;justify-content:space-between;gap:.5rem;flex-wrap:wrap}
.tree-meta{font-size:.8rem;font-weight:600;color:var(--sin-muted);font-variant-numeric:tabular-nums}
.tree-fallback{display:grid;gap:.6rem;margin:0;padding:0;list-style:none}
.tree-group{display:grid;gap:.4rem;padding:.85rem 1rem;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface)}
.tree-group-head{display:flex;align-items:center;justify-content:space-between;gap:.5rem;font-weight:700;font-size:.88rem}
.tree-group ul{display:grid;gap:.3rem;margin:0;padding-left:.85rem;list-style:none;border-inline-start:1px solid var(--sin-border)}
.tree-leaf{display:flex;align-items:center;justify-content:space-between;gap:.5rem;font-size:.84rem;color:var(--sin-text)}
.command-fallback{display:flex;flex-wrap:wrap;gap:.45rem}
.command-fallback-link{display:inline-flex;align-items:center;gap:.45rem;padding:.4rem .72rem;border:1px solid var(--sin-border);border-radius:.55rem;background:var(--sin-canvas);color:var(--sin-text);text-decoration:none;font-size:.83rem;font-weight:600}
.command-fallback-link:hover{border-color:var(--sin-accent);color:var(--sin-accent-text)}
.command-fallback-link kbd{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.72rem;padding:.05rem .35rem;border:1px solid var(--sin-border);border-radius:.3rem;color:var(--sin-muted)}
.dialog-fallback[hidden],.menu-fallback[hidden],.split-fallback[hidden]{display:none}
.dialog-panel,.action-menu-panel,.split-pane-panel{display:grid;gap:.85rem}
.dialog-panel h2,.action-menu-panel h2,.split-pane-panel h2{margin:0}
.dialog-fallback,.menu-fallback{padding:.68rem .85rem;border:1px solid var(--sin-border);border-radius:var(--sin-inner-radius);background:var(--sin-surface-subtle)}
.dialog-fallback summary,.menu-fallback summary{cursor:pointer;font-weight:700;font-size:.88rem;color:var(--sin-text)}
.dialog-fallback-body{margin-top:.55rem;display:grid;gap:.45rem}
.dialog-fallback-body h3{margin:0;font-size:.95rem;font-weight:700}
.dialog-fallback-body p{margin:0;font-size:.84rem;color:var(--sin-muted)}
.dialog-fallback-action{margin:0}
.dialog-fallback-action a{font-weight:600;text-decoration:none}
.menu-fallback-list{display:grid;gap:.35rem;margin:.55rem 0 0;padding:0;list-style:none}
.menu-fallback-list a{display:flex;align-items:center;justify-content:space-between;gap:.5rem;padding:.38rem .55rem;border:1px solid var(--sin-border);border-radius:.45rem;background:var(--sin-surface);color:var(--sin-text);text-decoration:none;font-size:.84rem;font-weight:600}
.menu-fallback-list a:hover{border-color:var(--sin-accent);color:var(--sin-accent-text)}
.menu-fallback-list kbd{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.72rem;color:var(--sin-muted)}
.split-fallback{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:.75rem}
.split-fallback-pane{padding:.9rem 1.05rem;border:1px solid var(--sin-border);border-radius:var(--sin-radius);background:var(--sin-surface)}
.split-fallback-pane h3{margin:0 0 .35rem;font-size:.92rem;font-weight:700}
.split-fallback-pane p{margin:0;font-size:.84rem;color:var(--sin-muted);line-height:1.45}
@media(prefers-reduced-motion:reduce){.app-body *{transition-duration:.01ms!important;animation-duration:.01ms!important}.ops-metrics>div.ops-metric-linked:hover,.app-body button:active,.app-body .ops-actions a:active{transform:none}}
`;

export const workspaceCss = `
.workspace-app{display:grid;grid-template-columns:15rem minmax(0,1fr)}
.workspace-rail{position:sticky;top:0;align-self:start;height:100svh;overflow:auto;min-width:0;display:flex;flex-direction:column;padding:1.25rem 1rem;border-inline-end:1px solid var(--sin-border);background:var(--sin-navigation-surface,var(--sin-surface))}
.workspace-rail .app-identity{padding:.2rem .38rem;margin-bottom:1.15rem}
.workspace-rail .app-nav{flex:1;display:flex;flex-direction:column;align-items:stretch;gap:.25rem;padding-top:.85rem;border-top:1px solid var(--sin-border)}
.workspace-rail .app-nav a{display:flex;width:100%}
.workspace-rail .app-nav .back-to-apps{margin:auto 0 0;padding:.7rem .65rem .45rem;border-inline-start:0;border-top:1px solid var(--sin-border);border-radius:.55rem;color:var(--sin-muted)}
.workspace-rail .app-nav .back-to-apps::before{content:"← ";font-weight:600}
.workspace-app main{padding-top:clamp(1.35rem,2.8vw,2.1rem)}
.workspace-app .app-page-heading{margin-bottom:.9rem}
.workspace-app h1{font-size:clamp(1.6rem,2.8vw,2.05rem);letter-spacing:-.03em}
.workspace-app .ops-hero{display:flex;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;gap:.85rem 1.5rem;padding:0 0 1.1rem;border:0;border-bottom:1px solid var(--sin-border);border-radius:0;background:none;box-shadow:none}
.workspace-app .ops-hero-copy{min-width:0;flex:1 1 18rem;max-width:100%}
.workspace-app .ops-hero h2{max-width:34ch;font-size:clamp(1.15rem,1.9vw,1.42rem);letter-spacing:-.022em}
.workspace-app .ops-hero p{font-size:.9rem;margin:.3rem 0 0}
.workspace-app .ops-actions{margin-top:0;flex:0 1 auto;min-width:0;max-width:100%}
.workspace-app .ops-overview:not(.ops-overview-strip) .ops-metrics{gap:1px;background:var(--sin-border);border:1px solid var(--sin-border);border-radius:var(--sin-radius);overflow:hidden}
.workspace-app .ops-overview:not(.ops-overview-strip) .ops-metrics>div{border:0;border-radius:0;box-shadow:none;background:var(--sin-surface)}
@media(max-width:790px){
 .workspace-app{display:block}
 .workspace-rail{position:static;height:auto;padding:.7rem var(--gutter) .6rem;border-inline-end:0;border-bottom:1px solid var(--sin-border)}
 .workspace-rail .app-identity{padding:0;margin-bottom:.45rem}
 .workspace-rail .app-nav{flex-direction:row;flex-wrap:nowrap;overflow-x:auto;max-width:100%;scrollbar-width:none;align-items:center;gap:.4rem .35rem;padding-top:.45rem}
 .workspace-rail .app-nav::-webkit-scrollbar{display:none}
 .workspace-rail .app-nav a{display:inline-flex;flex:0 0 auto;white-space:nowrap;width:auto;padding:.4rem .55rem}
 .workspace-rail .app-nav .back-to-apps{margin:0;margin-inline-start:.2rem;padding:.4rem .55rem .4rem .75rem;border-top:0;border-inline-start:1px solid var(--sin-border);border-start-start-radius:0;border-end-start-radius:0}
}
`;

export const editorialCss = `
.editorial-app{--app-panel-gap:1.85rem}
.editorial-app main{width:min(100%,66rem)}
.editorial-app .app-masthead{background:var(--sin-canvas)}
.editorial-app .content-pattern>header{padding:clamp(1.3rem,4vw,2.8rem) 0;border:0;border-bottom:1px solid var(--sin-border);border-radius:0;background:none;text-align:center}
.editorial-app .content-pattern>header h2{max-width:22ch;margin-inline:auto;font-size:clamp(2rem,5vw,3.6rem);letter-spacing:-.03em}
.editorial-app .content-pattern>header p{font-size:clamp(1rem,1.6vw,1.12rem);margin-inline:auto}
.editorial-app .content-sections>section{border:0;border-top:1px solid var(--sin-border);border-radius:0;background:transparent;box-shadow:none;padding:1rem 0}
.editorial-app .entity-card-grid>li{border-radius:calc(var(--sin-radius) * .65);box-shadow:none}
@media(min-width:791px){
 .editorial-app .app-masthead-inner{flex-direction:column;align-items:center;gap:.65rem;padding-block:1.1rem .8rem}
 .editorial-app .app-identity{font-size:1.3rem;letter-spacing:-.025em}
 .editorial-app .app-nav{justify-content:center;width:100%;padding-top:.55rem;border-top:1px solid var(--sin-border)}
}
`;

export const portalCss = `
.portal-app{display:flex;flex-direction:column;min-block-size:100dvh}
.portal-bar{position:sticky;inset-block-start:0;z-index:20;border-block-end:1px solid var(--sin-border);background:color-mix(in srgb,var(--sin-navigation-surface,var(--sin-surface)) 88%,transparent);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
.portal-bar-inner{inline-size:min(100%,86rem);margin-inline:auto;padding:.72rem var(--gutter);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.65rem 1.25rem}
.portal-bar .app-identity{font-size:1.05rem;letter-spacing:-.03em}
.portal-bar .app-nav{display:flex;flex-wrap:wrap;flex-wrap:balance;align-items:center;gap:.25rem;padding:.24rem;border:1px solid var(--sin-border);border-radius:999px;background:var(--sin-canvas)}
.portal-bar .app-nav a{border-radius:999px;padding:.4rem .78rem;font-size:.84rem}
.portal-bar .app-nav a[aria-current="page"]{background:var(--sin-accent);color:var(--sin-on-accent);box-shadow:none}
.portal-bar .app-nav a[aria-current="page"] .app-nav-count:not([data-alert="true"]){background:color-mix(in srgb,var(--sin-on-accent) 18%,transparent);border-color:transparent;color:var(--sin-on-accent)}
.portal-bar .app-nav .back-to-apps{margin-inline-start:.15rem;border-inline-start:1px solid var(--sin-border);border-radius:0 999px 999px 0}
.portal-app main{inline-size:min(100%,86rem);margin-inline:auto;padding-block:clamp(1.25rem,3vw,2.2rem) 3.5rem;container:portal-main / inline-size}
.portal-app .app-page-heading{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.5rem 1rem;margin-block-end:1.15rem;padding-block-end:.85rem;border-block-end:1px solid var(--sin-border)}
.portal-app h1{font-size:clamp(1.45rem,1rem + 1.5vw,2.2rem);letter-spacing:-.032em}
.portal-app .app-panels{display:grid;gap:1.25rem;align-items:stretch}
.portal-app .ops-overview{padding:0 0 1rem;border:0;border-bottom:1px solid var(--sin-border);border-radius:0;background:none;display:grid;gap:1rem 1.4rem;align-items:start}
.portal-app .ops-hero{padding:0;border:0;border-radius:0;background:none;box-shadow:none}
.portal-app .ops-hero h2{font-size:clamp(1.35rem,1rem + 1.2vw,1.95rem);max-width:24ch}
.portal-app .ops-metrics{margin:0;grid-template-columns:repeat(2,minmax(0,1fr));gap:.65rem}
.portal-app .ops-metrics>div{background:var(--sin-surface)}
@container portal-main (inline-size > 54rem){
 .portal-app .app-panels{grid-template-columns:repeat(2,minmax(0,1fr))}
 .portal-app .app-panels>:is(.ops-overview,.browse-detail-pattern,.content-pattern,.layout-regions,.layout-stack,.workflow-intake-card,.deck-panel,.tabs-panel,.text-block,.form-pattern),
 .portal-app .app-panels>section:has(.workflow-rows,.workflow-register-table,.entity-table,.form-pattern,.entity-entry){grid-column:1 / -1}
 .portal-app .ops-overview{grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)}
 .portal-app .ops-overview .ops-insights,.portal-app .ops-overview .ops-attention,.portal-app .ops-overview .ops-breakdown{grid-column:1 / -1}
}
@media(max-width:720px){
 .portal-bar-inner{padding:.5rem var(--gutter);gap:.4rem .75rem}
 .portal-bar .app-nav{border-radius:var(--sin-radius);inline-size:100%;flex-wrap:nowrap;overflow-x:auto;max-width:100%;scrollbar-width:none;align-items:center}
 .portal-bar .app-nav::-webkit-scrollbar{display:none}
 .portal-bar .app-nav a{flex:0 0 auto;white-space:nowrap}
 .portal-bar .app-nav .back-to-apps{border-inline-start:1px solid var(--sin-border);border-radius:0 999px 999px 0}
 .portal-app .ops-metrics{grid-template-columns:minmax(0,1fr)}
}
`;

export const boardCss = `
.board-app{display:flex;flex-direction:column;min-block-size:100dvh;background-color:var(--sin-canvas);background-image:radial-gradient(color-mix(in srgb,var(--sin-border) 75%,transparent) 1px,transparent 1px);background-size:20px 20px}
.board-bar{position:sticky;inset-block-start:0;z-index:20;border-block-end:1px solid var(--sin-border);background:color-mix(in srgb,var(--sin-navigation-surface,var(--sin-surface)) 90%,transparent);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
.board-bar-inner{inline-size:100%;max-width:none;margin-inline:auto;padding:.6rem var(--gutter);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.5rem 1rem}
.board-bar .app-nav{gap:.3rem}
.board-bar .app-nav a{padding:.38rem .72rem;border:1px solid transparent;border-radius:.55rem}
.board-bar .app-nav a[aria-current="page"]{border-color:var(--sin-accent);background:var(--sin-accent-surface);color:var(--sin-accent-text);box-shadow:none}
.board-app main{inline-size:100%;max-width:none;width:100%;margin-inline:auto;padding-block:clamp(.95rem,2vw,1.5rem) 3.5rem}
.board-app .app-page-heading{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.45rem 1rem;margin-block-end:1rem}
.board-app h1{font-size:clamp(1.45rem,1.1rem + 1.4vw,2.15rem);letter-spacing:-.03em}
.board-app .app-panels{gap:1.15rem}
.board-app .ops-overview{padding:0 0 1rem;border:0;border-bottom:1px solid var(--sin-border);border-radius:0;background:transparent}
.board-app .ops-hero{padding:0;border:0;background:none;box-shadow:none;display:flex;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;gap:.75rem 1.25rem}
.board-app .ops-hero h2{font-size:clamp(1.2rem,2vw,1.55rem)}
.board-app .ops-actions{margin-top:0}
@media(max-width:790px){
 .board-bar-inner{padding:.5rem var(--gutter);gap:.4rem .75rem}
 .board-bar .app-nav{flex-wrap:nowrap;overflow-x:auto;max-width:100%;scrollbar-width:none;align-items:center}
 .board-bar .app-nav::-webkit-scrollbar{display:none}
 .board-bar .app-nav a{flex:0 0 auto;white-space:nowrap}
}
`;

export const consoleCss = `
.console-app{display:flex;flex-direction:column;min-block-size:100dvh;--sin-radius:10px;--panel-padding:clamp(.85rem,2vw,1.25rem);--app-panel-gap:.75rem;--app-row-padding:.65rem;--app-cell-padding:.48rem}
.console-bar{background:var(--sin-text);color:var(--sin-canvas);border-block-end:3px solid var(--sin-accent)}
.console-bar-inner{inline-size:min(100%,84rem);margin-inline:auto;padding:.68rem var(--gutter);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.6rem 1.2rem}
.console-bar .app-identity{color:var(--sin-canvas)}
.console-bar .app-monogram{background:var(--sin-accent);color:var(--sin-on-accent)}
.console-bar .app-nav{gap:.25rem}
.console-bar .app-nav a{color:color-mix(in srgb,var(--sin-canvas) 78%,transparent);border-radius:.4rem;padding:.38rem .68rem}
.console-bar .app-nav a:hover{background:color-mix(in srgb,var(--sin-canvas) 14%,transparent);color:var(--sin-canvas)}
.console-bar .app-nav a[aria-current="page"]{background:var(--sin-accent);color:var(--sin-on-accent);box-shadow:none}
.console-bar .app-nav-count{background:color-mix(in srgb,var(--sin-canvas) 16%,transparent);border-color:transparent;color:var(--sin-canvas)}
.console-bar .app-nav-count[data-alert="true"]{background:var(--sin-warning-surface);color:var(--sin-warning-text)}
.console-bar .app-nav .back-to-apps{border-inline-start-color:color-mix(in srgb,var(--sin-canvas) 24%,transparent)}
.console-app[data-scheme="dark"] .console-bar{background:var(--sin-navigation-surface,var(--sin-surface));color:var(--sin-text)}
.console-app[data-scheme="dark"] .console-bar .app-identity{color:var(--sin-text)}
.console-app[data-scheme="dark"] .console-bar .app-nav a{color:var(--sin-muted)}
.console-app[data-scheme="dark"] .console-bar .app-nav a:hover{background:var(--sin-accent-surface);color:var(--sin-accent-text)}
.console-app[data-scheme="dark"] .console-bar .app-nav a[aria-current="page"]{background:var(--sin-accent);color:var(--sin-on-accent)}
.console-app[data-scheme="dark"] .console-bar .app-nav-count{background:var(--sin-canvas);border-color:var(--sin-border);color:var(--sin-muted)}
.console-app[data-scheme="dark"] .console-bar .app-nav .back-to-apps{border-inline-start-color:var(--sin-border)}
.console-app main{inline-size:min(100%,84rem);width:100%;margin-inline:auto;padding-block:clamp(1.15rem,2.5vw,1.9rem) 3.5rem}
.console-app .app-page-heading{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.5rem 1rem;margin-block-end:1rem;padding-block-end:.7rem;border-block-end:2px solid var(--sin-border)}
.console-app h1{font-size:clamp(1.38rem,1.05rem + 1.2vw,1.95rem);letter-spacing:-.028em}
.console-app .app-panels>section{box-shadow:none}
.console-app .ops-hero{padding:0 0 .85rem;background:transparent}
.console-app .ops-hero h2{font-size:clamp(1.22rem,2.1vw,1.6rem)}
@media(max-width:790px){
 .console-bar-inner{padding:.5rem var(--gutter);gap:.4rem .75rem}
 .console-bar .app-nav{flex-wrap:nowrap;overflow-x:auto;max-width:100%;scrollbar-width:none;align-items:center}
 .console-bar .app-nav::-webkit-scrollbar{display:none}
 .console-bar .app-nav a{flex:0 0 auto;white-space:nowrap}
}
`;

export const commandCss = `
.command-app{display:flex;flex-direction:column;min-block-size:100dvh;--panel-padding:clamp(.85rem,2vw,1.25rem)}
.command-bar{position:sticky;inset-block-start:0;z-index:20;background:linear-gradient(90deg,var(--sin-text) 0%,color-mix(in srgb,var(--sin-text) 82%,var(--sin-accent)) 100%);color:var(--sin-canvas);border-block-end:2px solid var(--sin-accent)}
.command-bar-inner{inline-size:min(100%,94rem);margin-inline:auto;padding:.72rem var(--gutter);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.65rem 1.25rem}
.command-bar .app-identity{color:var(--sin-canvas)}
.command-bar .app-monogram{background:var(--sin-accent);color:var(--sin-on-accent)}
.command-bar .app-nav{gap:.2rem}
.command-bar .app-nav a{color:color-mix(in srgb,var(--sin-canvas) 82%,transparent);border-radius:.45rem;padding:.34rem .54rem;font-size:.82rem}
.command-bar .app-nav a:hover{background:color-mix(in srgb,var(--sin-canvas) 14%,transparent);color:var(--sin-canvas)}
.command-bar .app-nav a[aria-current="page"]{background:var(--sin-surface);color:var(--sin-text);box-shadow:none}
.command-bar .app-nav-count{background:color-mix(in srgb,var(--sin-canvas) 18%,transparent);border-color:transparent;color:var(--sin-canvas)}
.command-bar .app-nav a[aria-current="page"] .app-nav-count:not([data-alert="true"]){background:var(--sin-accent-surface);color:var(--sin-accent-text)}
.command-bar .app-nav .back-to-apps{border-inline-start-color:color-mix(in srgb,var(--sin-canvas) 24%,transparent)}
.command-app[data-scheme="dark"] .command-bar{background:linear-gradient(90deg,var(--sin-navigation-surface,var(--sin-surface)) 0%,color-mix(in srgb,var(--sin-navigation-surface,var(--sin-surface)) 84%,var(--sin-accent-surface)) 100%);color:var(--sin-text)}
.command-app[data-scheme="dark"] .command-bar .app-identity{color:var(--sin-text)}
.command-app[data-scheme="dark"] .command-bar .app-nav a{color:var(--sin-muted)}
.command-app[data-scheme="dark"] .command-bar .app-nav a:hover{background:var(--sin-accent-surface);color:var(--sin-accent-text)}
.command-app[data-scheme="dark"] .command-bar .app-nav a[aria-current="page"]{background:var(--sin-accent-surface);color:var(--sin-accent-text);box-shadow:inset 0 0 0 1px var(--sin-accent)}
.command-app[data-scheme="dark"] .command-bar .app-nav-count{background:var(--sin-canvas);border-color:var(--sin-border);color:var(--sin-muted)}
.command-app[data-scheme="dark"] .command-bar .app-nav .back-to-apps{border-inline-start-color:var(--sin-border)}
.command-app main{inline-size:min(100%,94rem);width:100%;margin-inline:auto;padding-block:clamp(1.15rem,2.6vw,2rem) 3.5rem;container:command-main / inline-size}
.command-app .app-page-heading{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:.5rem 1rem;margin-block-end:1.1rem;padding-block-end:.75rem;border-block-end:1px solid var(--sin-border)}
.command-app h1{font-size:clamp(1.45rem,1.05rem + 1.3vw,2.05rem);letter-spacing:-.03em}
.command-app .app-panels{display:grid;gap:1rem;align-items:start}
.command-app .ops-overview{padding:0 0 1rem;border:0;border-bottom:1px solid var(--sin-border);border-radius:0;background:transparent}
.command-app .ops-hero{padding:0;border:0;background:none;box-shadow:none}
.command-app .ops-hero h2{font-size:clamp(1.18rem,1.8vw,1.5rem)}
@container command-main (inline-size > 58rem){
 .command-app .app-panels{grid-template-columns:repeat(2,minmax(0,1fr))}
 .command-app .app-panels>:is(.ops-overview,.deck-panel,.schedule-view,.calendar-view,.timeline-view,.tabs-panel,.accordion-panel,.stepper-panel,.tree-view,.command-palette-panel,.dialog-panel,.action-menu-panel,.split-pane-panel,.browse-detail-pattern,.content-pattern,.layout-regions,.layout-stack,.kanban-board,.query-builder-panel),
 .command-app .app-panels>section:has(.workflow-rows,.workflow-register-table,.entity-table,.pallattu-schedule-mount,.pallattu-calendar-mount,.pallattu-timeline-mount,.pallattu-kanban-mount,.pallattu-deck-mount,.pallattu-tabs-mount,.pallattu-accordion-mount,.pallattu-stepper-mount,.pallattu-tree-mount,.pallattu-split-mount){grid-column:1 / -1}
}
@media(min-width:901px){
 .command-app{display:grid;grid-template-columns:15.5rem minmax(0,1fr);align-items:start}
 .command-bar{position:sticky;top:0;height:100svh;overflow:auto;border-block-end:0;border-inline-end:2px solid var(--sin-accent);background:linear-gradient(180deg,var(--sin-text) 0%,color-mix(in srgb,var(--sin-text) 86%,var(--sin-accent)) 100%)}
 .command-bar-inner{height:100%;inline-size:100%;flex-direction:column;align-items:stretch;justify-content:flex-start;padding:1.15rem .9rem;gap:1rem}
 .command-bar .app-nav{flex:1;flex-direction:column;align-items:stretch;gap:.2rem;padding-top:.85rem;border-top:1px solid color-mix(in srgb,var(--sin-canvas) 16%,transparent)}
 .command-bar .app-nav a{width:100%;padding:.44rem .62rem;font-size:.84rem}
 .command-bar .app-nav .back-to-apps{margin:auto 0 0;padding:.65rem .62rem .4rem;border-inline-start:0;border-top:1px solid color-mix(in srgb,var(--sin-canvas) 16%,transparent);border-radius:.45rem}
 .command-app[data-scheme="dark"] .command-bar .app-nav{border-top-color:var(--sin-border)}
 .command-app[data-scheme="dark"] .command-bar .app-nav .back-to-apps{border-top-color:var(--sin-border)}
 .command-app main{inline-size:100%;max-width:86rem;padding:clamp(1.2rem,2.4vw,1.9rem) clamp(1.1rem,3vw,2.5rem) 3.5rem}
}
@media(max-width:900px){
 .command-bar-inner{padding:.5rem var(--gutter);gap:.4rem .75rem}
 .command-bar .app-nav{flex-wrap:nowrap;overflow-x:auto;max-width:100%;scrollbar-width:none;align-items:center}
 .command-bar .app-nav::-webkit-scrollbar{display:none}
 .command-bar .app-nav a{flex:0 0 auto;white-space:nowrap}
}
`;
