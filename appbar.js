// حجز جزء من الشاشة كشريط المهام (Windows AppBar): البرامج الأخرى تفتح في المساحة الباقية.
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
const ABM_NEW = 0, ABM_REMOVE = 1, ABM_QUERYPOS = 2, ABM_SETPOS = 3, ABE_LEFT = 0, ABE_RIGHT = 2;
function hwndOf(win) { const b = win.getNativeWindowHandle(); return b.length >= 8 ? b.readBigInt64LE(0) : BigInt(b.readInt32LE(0)); }
function data(win, edge, rc) {
  return { cbSize: koffi.sizeof('APPBARDATA'), hWnd: hwndOf(win), uCallbackMessage: 0x0400 + 77, uEdge: edge, rc: rc || { left: 0, top: 0, right: 0, bottom: 0 }, lParam: 0 };
}
let registered = false;
/** يحجز شريطًا بعرض widthPx (بكسل الشاشة الحقيقي) على الطرف المطلوب داخل حدود الشاشة bounds. يعيد المستطيل النهائي. */
function dock(win, side, bounds, widthPx) {
  if (!load()) return null;
  const edge = side === 'left' ? ABE_LEFT : ABE_RIGHT;
  if (!registered) { SHAppBarMessage(ABM_NEW, data(win, edge)); registered = true; }
  const rc = { left: bounds.x, top: bounds.y, right: bounds.x + bounds.width, bottom: bounds.y + bounds.height };
  if (edge === ABE_LEFT) rc.right = rc.left + widthPx; else rc.left = rc.right - widthPx;
  const d = data(win, edge, rc);
  SHAppBarMessage(ABM_QUERYPOS, d);
  if (edge === ABE_LEFT) d.rc.right = d.rc.left + widthPx; else d.rc.left = d.rc.right - widthPx;
  SHAppBarMessage(ABM_SETPOS, d);
  return d.rc;
}
function undock(win) {
  if (!registered || !load()) return;
  try { SHAppBarMessage(ABM_REMOVE, data(win, ABE_RIGHT)); } catch (e) {}
  registered = false;
}
module.exports = { dock, undock, isDocked: () => registered };
