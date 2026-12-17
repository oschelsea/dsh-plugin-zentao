/** 面板样式。颜色只用 dsh 的主题变量，跟着深浅色一起变。 */
namespace MycoZentao {
  const CSS = `
.mz-theme {
  --mz-text: var(--dsw-alias-label-primary);
  --mz-text-2: var(--dsw-alias-label-secondary);
  --mz-text-3: var(--dsw-alias-label-tertiary);
  --mz-text-off: var(--dsw-alias-label-dimmed, var(--dsw-alias-label-tertiary));
  --mz-accent: var(--dsw-alias-state-business-primary);
  /* 和 dsh 的发送按钮同色，深色主题下白字才看得清 */
  --mz-button: var(--dsw-alias-brand-primary-new-colorprimary-new-color, var(--mz-accent));
  --mz-accent-bg: color-mix(in srgb, var(--mz-accent) 8%, transparent);
  --mz-error: var(--dsw-alias-state-error-primary);
  --mz-warn: var(--dsw-alias-state-warn-primary);
  --mz-ok: var(--dsw-alias-state-success-primary);
  --mz-bg: var(--dsw-alias-bg-base);
  --mz-raised: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base));
  --mz-hover: var(--dsw-alias-interactive-bg-hover);
  --mz-line: var(--dsw-alias-border-l3);
  --mz-line-2: var(--dsw-alias-border-l2);
  color: var(--mz-text);
  font-size: 13px;
  line-height: 1.5;
}
.mz-theme *, .mz-theme *::before { box-sizing: border-box; }
.mz-theme button, .mz-theme input, .mz-theme textarea { font-family: inherit; letter-spacing: inherit; }
.mz-theme :is(button, a, [tabindex]):focus-visible { outline: 2px solid var(--mz-accent); outline-offset: 1px; }
.mz-theme p, .mz-theme h2, .mz-theme h3 { margin: 0; }

.mz-page { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: auto; background: var(--mz-bg); }
.mz-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 12px 20px 0; }
/* 头部固定一行：迭代和产品的名称再长也只占这么宽，窗口窄时先缩它们，全名在悬停提示和下拉里看 */
.mz-top { flex-wrap: nowrap; }
.mz-top > * { flex: none; }
.mz-title { margin-right: 4px; font-size: 16px; font-weight: 600; }
.mz-top .mz-execution { flex: 0 1 auto; min-width: 120px; max-width: 360px; }
.mz-top .mz-products { flex: 0 1 auto; min-width: 110px; max-width: 240px; }
.mz-account { margin-left: auto; max-width: 140px; overflow: hidden; color: var(--mz-text-3); text-overflow: ellipsis; white-space: nowrap; }

.mz-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 28px; padding: 0 10px;
  border: 1px solid var(--mz-line); border-radius: 6px; background: none; color: var(--mz-text-2);
  font-size: 13px; text-decoration: none; white-space: nowrap; cursor: pointer;
}
.mz-btn:hover:not(:disabled) { background: var(--mz-hover); }
.mz-btn:disabled { opacity: .5; cursor: default; }
.mz-btn.accent { border-color: var(--mz-accent); color: var(--mz-accent); }
.mz-btn.primary { border-color: transparent; background: var(--mz-button); color: #fff; }
.mz-btn.primary:hover:not(:disabled) { background: color-mix(in srgb, var(--mz-button) 88%, #000); }
.mz-btn.push { margin-left: auto; }
.mz-btn.icon { width: 30px; padding: 0; }
.mz-icon-btn {
  display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 24px; padding: 0; border: 0;
  border-radius: 6px; background: none; color: var(--mz-text-3); cursor: pointer;
}
.mz-icon-btn:hover:not(:disabled) { background: var(--mz-hover); color: var(--mz-accent); }
.mz-icon-btn:disabled { color: var(--mz-accent); cursor: default; }
.mz-link {
  display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 2px 0; border: 0;
  background: none; color: var(--mz-accent); font-size: 13px; cursor: pointer;
}
/* 按钮按文字基线对齐时，图标仍然居中 */
.mz-icon { display: block; flex: none; align-self: center; }
.mz-icon.spin { animation: mz-spin .9s linear infinite; }
@keyframes mz-spin { to { transform: rotate(360deg); } }
.mz-link:disabled { color: var(--mz-text-off); cursor: default; }
.mz-link.danger { color: var(--mz-error); }

.mz-input {
  width: 100%; min-width: 0; min-height: 32px; padding: 4px 9px; border: 1px solid var(--mz-line); border-radius: 6px;
  outline: none; background: var(--mz-bg); color: var(--mz-text); font-size: 13px;
}
.mz-input:focus { border-color: var(--mz-accent); }
.mz-input::placeholder { color: var(--mz-text-3); }
textarea.mz-input { padding: 7px 9px; line-height: 1.6; resize: vertical; }
.mz-search { position: relative; flex: 1 1 150px; max-width: 200px; }
.mz-search .mz-input { min-height: 28px; height: 28px; }
/* 可以比输入框宽，长的关键字也能看全；盖在列表和分隔线上面 */
.mz-search-menu {
  position: absolute; z-index: 10; top: calc(100% + 4px); left: 0; width: max-content; min-width: 100%; max-width: 260px;
  padding: 3px; border: 1px solid var(--mz-line-2); border-radius: 8px; background: var(--mz-raised);
  box-shadow: 0 8px 28px rgb(0 0 0 / .18); font-size: 12px;
}
.mz-search-option { display: flex; align-items: center; gap: 4px; height: 24px; padding: 0 2px 0 6px; border-radius: 5px; cursor: pointer; }
.mz-search-option:is(:hover, .active) { background: var(--mz-hover); }
.mz-search-option span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; }
.mz-search-option button {
  display: inline-flex; flex: none; padding: 3px; border: 0; border-radius: 4px; background: none; color: var(--mz-text-3);
  cursor: pointer;
}
.mz-search-option button:hover { color: var(--mz-error); }
.mz-check { display: inline-flex; align-items: center; gap: 6px; color: var(--mz-text-2); cursor: pointer; }
.mz-theme input[type=checkbox] { flex: none; width: 14px; height: 14px; margin: 0; accent-color: var(--mz-accent); cursor: pointer; }

.mz-note { color: var(--mz-text-3); font-size: 12px; }
.mz-warn { color: var(--mz-warn); font-size: 12px; }
.mz-error { color: var(--mz-error); }
.mz-page > .mz-error, .mz-head > .mz-error, .mz-scroll > :is(.mz-note, .mz-empty, .mz-more) { margin: 12px 20px 0; }
.mz-page > .mz-error { display: flex; align-items: center; gap: 12px; }
.mz-empty { color: var(--mz-text-3); }
.mz-page > .mz-empty { margin: 20px; }

.mz-body {
  display: grid; grid-template-columns: minmax(0, 1fr); flex: 1; min-height: 0; margin-top: 12px;
  border-top: 1px solid var(--mz-line-2);
}
.mz-body.split { grid-template-columns: var(--mz-list-width) 1px minmax(0, 1fr); }
.mz-list { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
/* 标签和筛选行不跟着列表滚动 */
.mz-head { flex: none; padding-bottom: 12px; border-bottom: 1px solid var(--mz-line-2); }
.mz-scroll { flex: 1; min-height: 0; padding-bottom: 24px; overflow: auto; }
.mz-resizer { position: relative; z-index: 3; background: var(--mz-line-2); cursor: col-resize; touch-action: none; user-select: none; }
/* 线只有 1px，往详情一侧加宽可拖的范围，不压住列表的滚动条 */
.mz-resizer::before { content: ''; position: absolute; inset: 0 -6px 0 -1px; }
.mz-resizer:is(:hover, :active) { background: var(--mz-accent); box-shadow: 1px 0 0 var(--mz-accent); }
.mz-side { display: grid; min-width: 0; min-height: 0; }
.mz-side[hidden] { display: none; }
.mz-tabs { display: inline-flex; margin-right: 8px; }
.mz-tabs button {
  padding: 4px 12px; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--mz-text-2);
  font-size: 14px; cursor: pointer;
}
.mz-tabs button[aria-selected=true] { border-bottom-color: var(--mz-accent); color: var(--mz-text); font-weight: 600; }
.mz-more { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; color: var(--mz-text-3); }

/* 上面是标题和状态，下面是指派人、截止日期和操作 */
.mz-cards { display: grid; gap: 8px; margin: 12px 20px 0; container-type: inline-size; }
.mz-item {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 16px; align-items: start; padding: 10px 12px;
  border: 1px solid var(--mz-line); border-radius: 8px; background: none; color: var(--mz-text); cursor: pointer;
  user-select: none;
}
.mz-item:hover, .mz-item.on { border-color: var(--mz-accent); }
/* 选中的卡片边框本来就是主色，键盘焦点要另外画一圈 */
.mz-item:has(.mz-item-title:focus-visible) { outline: 2px solid var(--mz-accent); outline-offset: 1px; }
.mz-item.on { background: var(--mz-accent-bg); }
/* 子任务按层级缩进，左边一条竖线表示挂在上面的父任务下 */
.mz-item.child { position: relative; margin-left: calc(var(--mz-depth) * 20px); }
.mz-item.child::before {
  content: ''; position: absolute; top: -9px; bottom: -1px; left: -12px; width: 2px; background: var(--mz-line);
}
.mz-item .mz-item-title {
  grid-column: 1; padding: 0; border: 0; background: none; color: inherit; font-size: 14px; line-height: inherit;
  text-align: left; overflow-wrap: anywhere; cursor: inherit;
}
.mz-item .mz-item-title:focus-visible { outline: none; }
.mz-item-id { margin-right: 6px; color: var(--mz-accent); font-size: 13px; }
.mz-item-foot {
  grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px 12px;
}
/* 图标四周有留白，往外挪一点，和上面的文字对齐，也不把卡片撑高 */
.mz-item-tools { margin: -3px -6px -4px 0; }
.mz-item-actions { display: flex; gap: 2px; }
.mz-item-state, .mz-item-due {
  display: flex; gap: 10px; justify-content: flex-end; font-size: 12px; white-space: nowrap;
}
.mz-item-state { color: var(--mz-text-2); line-height: 21px; }
.mz-item-due { color: var(--mz-text-3); }
/* 放不下时日期和操作换到下一行，不把人名挤断 */
.mz-item-meta {
  display: flex; flex: 1 1 130px; flex-wrap: wrap; gap: 2px 12px; min-width: 0; color: var(--mz-text-3); font-size: 12px;
}
/* 打开详情后列表变窄：标题占满整行，状态和截止日期在第二行，指派人和操作在第三行 */
@container (max-width: 420px) {
  /* 三列让两行各分各的宽度，截止日期再长也不挤指派人 */
  .mz-item { grid-template-columns: auto minmax(0, 1fr) auto; }
  .mz-item .mz-item-title { grid-column: 1 / -1; }
  .mz-item-foot { display: contents; }
  .mz-item-state { grid-area: 2 / 1; justify-content: flex-start; }
  .mz-item-due { grid-area: 2 / 2 / auto / span 2; line-height: 21px; }
  .mz-item-meta { grid-area: 3 / 1 / auto / span 2; }
  .mz-item-tools { grid-area: 3 / 3; align-self: end; justify-self: end; }
}
.mz-status::before {
  content: ''; display: inline-block; width: 7px; height: 7px; margin-right: 6px; border-radius: 50%;
  background: var(--mz-text-off); vertical-align: 1px;
}
.mz-status.going::before { background: var(--mz-accent); }
.mz-status.hold::before { background: var(--mz-warn); }
.mz-status.done::before { background: var(--mz-ok); }
.mz-pri { color: var(--mz-text-3); }
.mz-pri.p1 { color: var(--mz-error); font-weight: 600; }
.mz-pri.p2 { color: var(--mz-warn); font-weight: 600; }
.mz-tag {
  display: inline-block; margin-right: 6px; padding: 0 6px; border: 1px solid var(--mz-line); border-radius: 4px;
  color: var(--mz-text-3); font-size: 12px; font-weight: 400; line-height: 18px; vertical-align: 1px;
}
.mz-tag.parent { border-color: var(--mz-accent); color: var(--mz-accent); }
.mz-tag.mismatch { border-color: var(--mz-warn); color: var(--mz-warn); font-weight: 600; }
.mz-tag.over { border-color: var(--mz-error); background: var(--mz-error); color: #fff; font-weight: 600; }
.mz-overdue { color: var(--mz-error); }

.mz-detail { min-width: 0; padding: 16px 24px 32px; overflow: auto; }
.mz-detail-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.mz-detail h2 { margin: 2px 0 14px; font-size: 18px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.mz-detail h3 { margin: 24px 0 8px; font-size: 14px; font-weight: 600; }
.mz-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.mz-actions ~ :is(.mz-note, .mz-warn) { margin-top: 8px; }
.mz-note > .mz-link { margin-left: 8px; font-size: 12px; }
.mz-link.push { margin-left: auto; }
.mz-fields {
  display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 8px 16px; margin: 18px 0 8px;
}
.mz-fields dt { color: var(--mz-text-3); }
.mz-fields dd { margin: 0; overflow-wrap: anywhere; }
.mz-rich { display: grid; gap: 8px; }
.mz-text { line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.mz-task {
  display: flex; gap: 12px; width: 100%; padding: 8px 10px; border: 0; border-radius: 8px; background: none;
  color: var(--mz-text-2); font-size: 13px; text-align: left; cursor: pointer;
}
.mz-task:hover { background: var(--mz-hover); }
.mz-task > span { flex: none; }
.mz-task > .mz-task-title { flex: 1; min-width: 0; color: var(--mz-text); overflow-wrap: anywhere; }
.mz-action { margin-bottom: 14px; }
.mz-images { display: flex; flex-wrap: wrap; gap: 8px; }
.mz-attachments + .mz-images { margin-top: 8px; }
.mz-image {
  display: grid; place-items: center; width: 160px; height: 100px; padding: 0; overflow: hidden;
  border: 1px solid var(--mz-line); border-radius: 8px; background: var(--mz-hover); color: var(--mz-text-3);
  font-size: 12px; cursor: zoom-in;
}
.mz-image:disabled { cursor: default; }
.mz-image img { width: 100%; height: 100%; object-fit: cover; }
.mz-preview { max-width: none; max-height: none; padding: 0; border: 0; background: none; outline: none; cursor: zoom-out; }
.mz-preview img { display: block; max-width: 92vw; max-height: 90vh; border-radius: 8px; background: var(--mz-bg); }
.mz-attachments { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.mz-attachments li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; }
.mz-attachments li > span:first-child { min-width: 0; overflow-wrap: anywhere; }
.mz-attachments p { flex-basis: 100%; }

.mz-login { display: grid; gap: 14px; width: min(380px, calc(100% - 32px)); margin: 12vh auto 0; }
.mz-login h2 { font-size: 20px; font-weight: 600; }

/* 弹窗用原生 dialog，由浏览器管焦点和遮罩 */
dialog.mz-theme::backdrop { background: var(--dsw-alias-bg-mask-1, rgb(0 0 0 / .45)); }
.mz-dialog {
  width: min(520px, calc(100vw - 32px)); max-height: calc(100vh - 48px); padding: 20px 24px; overflow: auto;
  border: 1px solid var(--mz-line-2); border-radius: 12px; background: var(--mz-raised);
  box-shadow: 0 12px 40px rgb(0 0 0 / .2);
}
.mz-dialog.wide { width: min(820px, calc(100vw - 32px)); }
.mz-dialog form { display: grid; gap: 14px; min-width: 0; }
.mz-dialog h2 { font-size: 16px; font-weight: 600; }
.mz-dialog-sub { color: var(--mz-text-2); overflow-wrap: anywhere; }
.mz-dialog-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
.mz-dialog-foot .mz-btn { min-width: 72px; min-height: 32px; }
.mz-field { display: grid; align-content: start; gap: 6px; min-width: 0; color: var(--mz-text-2); }
.mz-field-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.mz-required::after { content: ' *'; color: var(--mz-error); }
.mz-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }

.mz-select { min-width: 0; }
.mz-select-trigger {
  display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 4px 9px;
  border: 1px solid var(--mz-line); border-radius: 6px; background: var(--mz-bg); color: var(--mz-text);
  font-size: 13px; text-align: left; cursor: pointer;
}
.mz-select.small .mz-select-trigger, .mz-bar .mz-select-trigger { min-height: 28px; padding-block: 2px; }
.mz-select-trigger:hover:enabled, .mz-select-trigger[aria-expanded=true] { border-color: var(--mz-accent); }
.mz-select-trigger:disabled { opacity: .5; cursor: default; }
.mz-select-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mz-select-label.empty, .mz-select-suffix { color: var(--mz-text-3); }
.mz-select-suffix { flex: none; max-width: 45%; overflow: hidden; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.mz-select-caret { flex: none; width: 7px; height: 7px; margin: -3px 2px 0; border: solid var(--mz-text-3); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
.mz-menu {
  position: fixed; inset: auto; margin: 0; padding: 4px; overflow: auto; border: 1px solid var(--mz-line-2);
  border-radius: 8px; background: var(--mz-raised); box-shadow: 0 8px 28px rgb(0 0 0 / .18);
}
.mz-menu .mz-input { margin-bottom: 4px; }
.mz-option {
  display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 6px; cursor: pointer; user-select: none;
}
.mz-option.active, label.mz-option:hover { background: var(--mz-hover); }
.mz-option[aria-selected=true] { color: var(--mz-accent); }
.mz-menu .mz-note { padding: 6px 8px; }
.mz-menu-actions { display: flex; gap: 12px; margin-bottom: 2px; padding: 0 8px 4px; border-bottom: 1px solid var(--mz-line-2); }

.mz-new-task { display: grid; gap: 10px; min-width: 0; padding: 12px; border: 1px solid var(--mz-line-2); border-radius: 8px; }
.mz-new-head { display: flex; align-items: center; gap: 8px; }
.mz-new-head > .mz-input { flex: 1; }
.mz-new-fields { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) 96px 140px 140px; gap: 8px; }
.mz-left { justify-self: start; }
.mz-efforts { width: 100%; border-collapse: collapse; }
.mz-efforts :is(th, td) { padding: 6px 8px; border-bottom: 1px solid var(--mz-line-2); text-align: left; white-space: nowrap; }
.mz-efforts th { color: var(--mz-text-3); font-weight: 500; }
.mz-efforts .mz-effort-work { width: 100%; white-space: pre-line; overflow-wrap: anywhere; }
.mz-row { display: grid; grid-template-columns: 150px minmax(0, 1fr) 100px 100px 40px; gap: 8px; align-items: start; }
.mz-row .mz-link { min-height: 32px; }
/* 日报常有好几点，随内容增高 */
.mz-row textarea.mz-input { max-height: 240px; padding-block: 4px; field-sizing: content; line-height: 22px; }
.mz-rows { display: grid; gap: 8px; }
.mz-files { display: grid; gap: 4px; min-width: 0; margin: 0; padding: 0; list-style: none; }
.mz-files > * { display: flex; align-items: center; gap: 8px; min-width: 0; }
.mz-files li > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mz-presets { display: flex; flex-wrap: wrap; gap: 6px; }
.mz-presets button { min-width: 0; padding: 4px 8px; border: 0; background: none; color: var(--mz-text-2); font-size: 12px; cursor: pointer; }
.mz-preset { display: inline-flex; max-width: 100%; border-radius: 6px; background: var(--mz-hover); }
.mz-preset button:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mz-presets > button { color: var(--mz-accent); }

.mz-polish { display: grid; gap: 8px; min-width: 0; color: var(--mz-text-2); }
.mz-polish-row { display: grid; gap: 6px; min-width: 0; padding: 8px 10px; border: 1px solid var(--mz-line-2); border-radius: 6px; }
.mz-polish-text { max-height: 220px; overflow: auto; color: var(--mz-text); line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.mz-polish-text.old { opacity: .5; }
/* 底色让增减的空格也看得见 */
.mz-polish-text del { background: color-mix(in srgb, var(--mz-error) 12%, transparent); color: var(--mz-error); }
.mz-polish-text ins { background: color-mix(in srgb, var(--mz-ok) 16%, transparent); color: var(--mz-ok); font-weight: 600; text-decoration: none; }
.mz-polish-asked { margin: 4px 0 0; padding-left: 18px; }

.mz-summary { display: grid; gap: 10px; max-width: 960px; margin: 12px 20px 0; }
.mz-date { width: auto; min-height: 28px; height: 28px; }
.mz-summary-text { min-height: 220px; padding: 12px 14px; field-sizing: content; font-size: 14px; line-height: 1.8; }
.mz-summary-text:read-only { opacity: .6; }
.mz-basis summary { color: var(--mz-text-2); cursor: pointer; }
.mz-basis-task { margin-top: 10px; overflow-wrap: anywhere; }
.mz-basis-log { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 8px; margin-top: 4px; color: var(--mz-text-2); white-space: pre-line; }

.mz-toast {
  position: fixed; inset: 88px auto auto 50%; max-width: min(560px, 90vw); margin: 0; padding: 10px 16px;
  border: 1px solid var(--mz-line-2); border-radius: 8px; background: var(--mz-raised);
  box-shadow: 0 8px 28px rgb(0 0 0 / .2); overflow-wrap: anywhere; transform: translateX(-50%);
}

/* 窄窗口改为上下排列，整页滚动 */
@media (max-width: 1080px) {
  .mz-body.split { grid-template-columns: minmax(0, 1fr); flex: none; }
  .mz-body.split .mz-list { max-height: 45vh; }
  .mz-resizer { display: none; }
  .mz-side { border-top: 1px solid var(--mz-line-2); }
}
@media (max-width: 760px) {
  /* 一行放不下两个选择框，把它们放到第二行平分 */
  .mz-top { flex-wrap: wrap; row-gap: 4px; }
  .mz-top::after { content: ''; order: 1; flex-basis: 100%; }
  .mz-top :is(.mz-execution, .mz-products) { order: 2; flex: 1 1 0; max-width: none; }
  .mz-new-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
`

  export function installStyles(): void {
    const id = 'myco-zentao-css'
    const style = document.getElementById(id) ?? document.createElement('style')
    style.id = id
    style.textContent = CSS
    document.head.append(style)
  }
}
