// حجز جزء من الشاشة كشريط المهام (Windows AppBar): البرامج الأخرى تفتح في المساحة الباقية.
// كل نافذة تحجز مكانها بشكل مستقل (شاشة جوالي الجانبية، والشريط العلوي).
let koffi = null, SHAppBarMessage = null;
function load() {
  if (SHAppBarMessage) return true;
  try {
    koffi = require('koffi');
    const RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
    koffi.struct('APPBARDATA', { cbSize: 'uint32', hWnd: 'intptr', uCallbackMessage: 'uint32', uEdge: 'uint32', rc: RECT, lParam: 'intptr' });
    const shell32 = koffi.load('shell32.dll');
    SHAppBarMessage = shell32.func('uintptr SHAppBarMessage(uint32 dwMessage, _Inout_ APPBARDATA *pData)');
    return true;
  } catch (e) { console.error('appbar load', e); return false; }
}
const ABM_NEW = 0, ABM_REMOVE = 1, ABM_QUERYPOS = 2, ABM_SETPOS = 3;
const EDGE = { left: 0, top: 1, right: 2, bottom: 3 };
function hwndOf(win) { const b = win.getNativeWindowHandle(); return b.length >= 8 ? b.readBigInt64LE(0) : BigInt(b.readInt32LE(0)); }
function data(win, edge, rc) {
  return { cbSize: koffi.sizeof('APPBARDATA'), hWnd: hwndOf(win), uCallbackMessage: 0x0400 + 77, uEdge: edge, rc: rc || { left: 0, top: 0, right: 0, bottom: 0 }, lParam: 0 };
}
/** Sets the reserved strip's size along its edge (left/right: width, top/bottom: height). */
function sizeEdge(rc, edge, sizePx) {
  if (edge === EDGE.left) rc.right = rc.left + sizePx;
  else if (edge === EDGE.right) rc.left = rc.right - sizePx;
  else if (edge === EDGE.top) rc.bottom = rc.top + sizePx;
  else rc.top = rc.bottom - sizePx;
}
/** Windows that reserve space now (one entry per window). */
const docked = new Map();
/** يحجز شريطًا بحجم sizePx (بكسل الشاشة الحقيقي) على الطرف المطلوب داخل حدود الشاشة bounds. يعيد المستطيل النهائي. */
function dock(win, side, bounds, sizePx) {
  if (!load()) return null;
  const edge = EDGE[side];
  if (edge === undefined) return null;
  if (!docked.has(win)) { SHAppBarMessage(ABM_NEW, data(win, edge)); docked.set(win, edge); }
  const rc = { left: bounds.x, top: bounds.y, right: bounds.x + bounds.width, bottom: bounds.y + bounds.height };
  sizeEdge(rc, edge, sizePx);
  const d = data(win, edge, rc);
  SHAppBarMessage(ABM_QUERYPOS, d);
  sizeEdge(d.rc, edge, sizePx);
  SHAppBarMessage(ABM_SETPOS, d);
  return d.rc;
}
function undock(win) {
  if (!docked.has(win) || !load()) return;
  try { SHAppBarMessage(ABM_REMOVE, data(win, docked.get(win))); } catch (e) {}
  docked.delete(win);
}
// تجربة: وضع النافذة مباشرة عبر SetWindowPos (بالبكسل الفعلي)، بدل setBounds في Electron
let userSetWindowPos = null;
function setWindowRect(win, rc) {
  if (!load()) return { ok: false, err: 'load' };
  try {
    if (!userSetWindowPos) {
      const user32 = koffi.load('user32.dll');
      userSetWindowPos = user32.func('bool SetWindowPos(intptr hWnd, intptr hWndInsertAfter, int x, int y, int cx, int cy, uint32 flags)');
    }
    const SWP_NOZORDER = 0x0004, SWP_NOACTIVATE = 0x0010;
    const ok = userSetWindowPos(hwndOf(win), 0, rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top, SWP_NOZORDER | SWP_NOACTIVATE);
    return { ok: !!ok, err: ok ? '' : 'SetWindowPos returned 0' };
  } catch (e) { return { ok: false, err: String(e && e.message || e) }; }
}
// قراءة الموضع الحقيقي للنافذة من ويندوز (بالبكسل الفعلي)
let userGetWindowRect = null;
function getWindowRect(win) {
  if (!load()) return null;
  try {
    if (!userGetWindowRect) {
      const user32 = koffi.load('user32.dll');
      const RECT2 = koffi.struct('RECT2', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
      userGetWindowRect = user32.func('bool GetWindowRect(intptr hWnd, _Out_ RECT2 *rc)');
    }
    const out = {};
    const ok = userGetWindowRect(hwndOf(win), out);
    return ok ? { left: out.left, top: out.top, right: out.right, bottom: out.bottom } : null;
  } catch (e) { return null; }
}
module.exports = { dock, undock, setWindowRect, getWindowRect, isDocked: (win) => docked.has(win) };
