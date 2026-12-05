const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(process.argv[2] || (fs.existsSync('index.html') ? 'index.html' : 'Учебник HTML для детей.html'), 'utf8');
const script = html.match(/<script>([\s\S]*)<\/script>/)[1].replace(/init\(\);\s*$/, '');
const storage = new Map();
let denyStorage = false;
let acceptReset = false;
let nodes;
function node() {
  return {
    value: '', textContent: '', selectionStart: 0, selectionEnd: 0,
    attrs: {}, events: {},
    addEventListener(name, callback) { this.events[name] = callback; },
    dispatchEvent(event) { this.events[event.type]?.(event); },
    setAttribute(name, value) { this.attrs[name] = value; },
    removeAttribute(name) { delete this.attrs[name]; },
    focus() {},
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
    setRangeText(value, start, end) {
      this.value = this.value.slice(0, start) + value + this.value.slice(end);
      this.selectionStart = this.selectionEnd = start + value.length;
    }
  };
}
function resetNodes() {
  nodes = Object.fromEntries(['editor','preview','runBtn','resetBtn','draftStatus'].map(id => [id, node()]));
}
const context = {
  Map, Event, console,
  localStorage: {
    getItem(key) { if (denyStorage) throw Error('unavailable'); return storage.get(key) || null; },
    setItem(key, value) { if (denyStorage) throw Error('unavailable'); storage.set(key, value); }
  },
  document: { getElementById: id => nodes[id], querySelectorAll: () => [], execCommand: () => false },
  window: { confirm: () => acceptReset }
};
vm.createContext(context);
vm.runInContext(script, context);
const run = code => vm.runInContext(code, context);
const lessons = run('LESSONS');
const results = [];
function test(name, callback) {
  try { callback(); results.push({ name, result: 'PASS' }); }
  catch (error) { results.push({ name, result: 'FAIL', detail: error.message }); }
}
function open(id) {
  resetNodes();
  run(`setupSandbox(LESSONS.find(l => l.id === ${JSON.stringify(id)}))`);
}
function type(value, start = value.length, end = start) {
  nodes.editor.value = value;
  nodes.editor.setSelectionRange(start, end);
  nodes.editor.events.input();
}
function key(name, shift = false) {
  nodes.editor.events.keydown({key:name,shiftKey:shift,preventDefault(){}});
}
test('21 unique complete lessons and executable previews', () => {
  assert.equal(lessons.length,21);
  assert.equal(new Set(lessons.map(l=>l.id)).size,21);
  for (const lesson of lessons) {
    for (const property of ['goal','task','question','answer']) assert(lesson[property], lesson.id+' '+property);
    open(lesson.id);
    assert(nodes.preview.src.startsWith('data:text/html;'));
    assert(!nodes.preview.attrs.sandbox.includes('allow-same-origin'));
    assert(!/<style\b|\sstyle\s*=/.test(lesson.code));
  }
});
test('draft survives lessons and fresh page state', () => {
  open('intro'); type('<p>Работа ученика</p>'); open('skeleton'); open('intro');
  assert.equal(nodes.editor.value,'<p>Работа ученика</p>');
  run('drafts.clear()'); open('intro'); assert.equal(nodes.editor.value,'<p>Работа ученика</p>');
});
test('reset cancellation and accepted reset', () => {
  nodes.resetBtn.events.click(); assert.equal(nodes.editor.value,'<p>Работа ученика</p>');
  acceptReset=true; nodes.resetBtn.events.click(); assert.equal(nodes.editor.value,lessons[0].code); acceptReset=false;
});
test('corrupt storage and invalid file values', () => {
  storage.set('html-basics:draft:v1:images','{broken'); run('drafts.clear()'); open('images');
  assert.equal(nodes.editor.value,lessons.find(l=>l.id==='images').code);
  storage.set('html-basics:draft:v1:images',JSON.stringify({files:{'index.html':42},activeFile:'__proto__'}));
  run('drafts.clear()'); open('images'); assert.equal(nodes.editor.value,lessons.find(l=>l.id==='images').code);
});
test('unavailable storage preserves current-session draft', () => {
  denyStorage=true; open('images'); type('Мой черновик'); open('intro'); open('images');
  assert.equal(nodes.editor.value,'Мой черновик'); assert(nodes.draftStatus.textContent.includes('недоступно')); denyStorage=false;
});
test('Enter and single-line Tab/Shift+Tab', () => {
  open('intro'); type('  <p>Текст</p>'); key('Enter'); assert.equal(nodes.editor.value,'  <p>Текст</p>\n  ');
  key('Tab'); assert(nodes.editor.value.endsWith('\n    ')); key('Tab',true); assert(nodes.editor.value.endsWith('\n  '));
});
test('Tab with multiline selection preserves all text', () => {
  open('intro'); const value='<ul>\n<li>Один</li>\n<li>Два</li>\n</ul>';
  type(value,5,value.indexOf('</ul>')); key('Tab');
  assert.equal(nodes.editor.value,'<ul>\n  <li>Один</li>\n  <li>Два</li>\n</ul>');
});
test('Shift+Tab applies to all selected lines', () => {
  open('intro'); const value='  a\n  b\n  c'; type(value,0,value.length); key('Tab',true); assert.equal(nodes.editor.value,'a\nb\nc');
});
test('Enter at the beginning of indented line', () => {
  open('intro'); type('    text',0); key('Enter'); assert.equal(nodes.editor.value,'\n    text');
});
test('Escape followed by Tab releases keyboard focus', () => {
  let prevented=false; key('Escape'); nodes.editor.events.keydown({key:'Tab',preventDefault(){prevented=true;}}); assert.equal(prevented,false);
});
test('styles and script only applied when connected', () => {
  const lesson=lessons.find(l=>l.id==='assets'); const files=run('lessonFiles(LESSONS.find(l=>l.id==="assets"))');
  assert(run('buildDocument')({...files,'index.html':files['index.html'].replace(/<link[^>]*>/,'')}).includes('<style>')===false);
  assert(run('buildDocument')(files).includes(lesson.files['script.js']));
});
test('all bundled images resolve and unknown names stay visible', () => {
  for(const lesson of lessons.filter(l=>l.assets)) {
    const doc=run('buildDocument')({'index.html':lesson.code,...lesson.files},lesson.previewCss,lesson.assets);
    const source=[lesson.code,...Object.values(lesson.files||{})].join('\n');
    if(Object.keys(lesson.assets).some(name=>source.includes(name))) assert(doc.includes('data:image/svg+xml,'),lesson.id);
  }
  const image=lessons.find(l=>l.id==='images');
  const broken=run('buildDocument')({'index.html':image.code.replace('cat.svg','missing.svg')},null,image.assets);
  assert(broken.includes('src="missing.svg"'));
  assert(broken.includes('alt="Кот"'));
});
test('expanded editor preserves controls, text, selection and scroll', () => {
  open('intro');
  type('<p>Длинная строка для редактора</p>', 3, 10);
  const editor = nodes.editor;
  editor.selectionDirection = 'forward';
  editor.scrollLeft = 120;
  editor.scrollTop = 40;
  const toolbar = node();
  const pane = node();
  const home = {
    querySelector(selector) { return selector === '.preview-pane' ? nodes.preview : toolbar; },
    insertBefore(child) { child.parentElement = this; },
    append(child) { child.parentElement = this; }
  };
  pane.parentElement = home;
  editor.closest = () => pane;
  nodes.editorFullscreenBtn = node();
  nodes.editorFullscreenBtn.parentElement = { append(child) { child.parentElement = this; } };
  nodes.fullscreenBar = { append(child) { child.parentElement = this; } };
  nodes.fullscreenCodeBtn = node();
  nodes.fullscreenResultBtn = node();
  context.document.createComment = () => node();
  nodes.editorDialog = {
    ...node(), open: false,
    append(...children) { children.forEach(child => { child.parentElement = this; }); },
    showModal() { this.open = true; },
    close() { this.open = false; }
  };
  context.document.body = { classList: { add() {}, remove() {} } };
  run('setupEditorFullscreen()');
  nodes.editorFullscreenBtn.events.click();
  assert.equal(nodes.editorDialog.open, true);
  assert.equal(pane.parentElement, nodes.editorDialog);
  assert.equal(nodes.editorFullscreenBtn.attrs['aria-expanded'], 'true');
  nodes.runBtn.events.click();
  assert(nodes.preview.src.includes(encodeURIComponent(editor.value)));
  assert.equal(pane.hidden, true);
  assert.equal(nodes.preview.hidden, false);
  assert.equal(nodes.fullscreenResultBtn.attrs['aria-pressed'], 'true');
  const resultSource = nodes.preview.src;
  nodes.fullscreenCodeBtn.events.click();
  assert.equal(pane.hidden, false);
  assert.equal(nodes.preview.hidden, true);
  assert.equal(editor.selectionStart, 3);
  assert.equal(editor.selectionEnd, 10);
  nodes.fullscreenResultBtn.events.click();
  assert.equal(nodes.preview.src, resultSource);
  let cancelled = false;
  nodes.editorDialog.events.cancel({preventDefault(){cancelled=true;}});
  assert(cancelled);
  assert.equal(nodes.editorDialog.open, false);
  assert.equal(pane.parentElement, home);
  assert.equal(toolbar.parentElement, home);
  assert.equal(nodes.preview.parentElement, home);
  assert.equal(nodes.preview.hidden, false);
  assert.equal(editor.value, '<p>Длинная строка для редактора</p>');
  assert.equal(editor.selectionStart, 3);
  assert.equal(editor.selectionEnd, 10);
  assert.equal(editor.scrollLeft, 120);
  assert.equal(editor.scrollTop, 40);
});
console.log(JSON.stringify(results,null,2));
if(results.some(r=>r.result==='FAIL')) process.exitCode=1;
