import { marked } from 'marked';
import DOMPurify from 'dompurify';

import { buildHighlights } from './highlights';

// Zoomed out below this scale (1 = 100%), notes close and doc icons hide so the process is unobscured.
export const OVERVIEW_BELOW = 0.6;

const CREDIT_URL = 'https://www.itba.ca';
const MIN_BODY = 40;            // smallest note body height, in screen pixels
const ICON = { x: -15, y: 9 };  // icon centre relative to a note's anchor (notes open 24px right of an 18px icon)
const REFRESH_DELAY = 150;      // ms to wait after an edit before re-reading the documentation

// Links in notes open in the system browser (the Modeler sends target=_blank links there)
DOMPurify.addHook('afterSanitizeAttributes', node => {
  if (node.tagName === 'A' && node.getAttribute('href')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

const md = text => DOMPurify.sanitize(marked.parse(text, { breaks: true }));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const textOf = bo => (bo.documentation || []).map(d => d.text || '').filter(Boolean).join('\n\n');

// A participant (pool) may carry documentation on itself and on its process.
function docsOf(el) {
  const bo = el.businessObject;
  if (!bo) return '';
  return [ textOf(bo), bo.processRef ? textOf(bo.processRef) : '' ].filter(Boolean).join('\n\n');
}

function typeLabel(el) {
  return (el.businessObject?.$type || el.type || '').replace(/^bpmn:/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
}
const nameOf = el => el.businessObject.name || typeLabel(el);

function rootOf(el) {
  let e = el;
  while (e.parent) e = e.parent;
  return e;
}

// Icons sit just outside the element: shapes at the top-right corner, connections beside the
// midpoint of their middle segment. Overlay positions are relative to the element's bounding box.
function badgePosition(el) {
  if (!el.waypoints) return { top: -22, right: -4 };
  const wp = el.waypoints;
  const minX = Math.min(...wp.map(p => p.x));
  const minY = Math.min(...wp.map(p => p.y));
  const i = Math.max(0, Math.floor((wp.length - 1) / 2));
  const a = wp[i], b = wp[i + 1] || wp[i];
  const mx = (a.x + b.x) / 2 - minX;
  const my = (a.y + b.y) / 2 - minY;
  const vertical = Math.abs(b.x - a.x) < Math.abs(b.y - a.y);
  return vertical ? { left: mx + 6, top: my - 9 } : { left: mx - 9, top: my - 24 };
}

function notePosition(el) {
  const p = badgePosition(el);
  return p.right !== undefined ? { top: p.top, right: p.right - 24 } : { top: p.top, left: p.left + 24 };
}

/**
 * Shows BPMN element documentation on the canvas: an "i" icon on every documented element,
 * hover-to-open notes (drag, resize, close), stepping through the notes one at a time,
 * highlight categories and an overview mode when zoomed out.
 *
 * Works in any bpmn-js instance (Modeler, Viewer). In Camunda Desktop Modeler there is one
 * instance per open diagram tab.
 */
export default class DocOverlay {

  constructor(eventBus, canvas, elementRegistry, overlays, injector) {
    this._eventBus = eventBus;
    this._canvas = canvas;
    this._registry = elementRegistry;
    this._overlays = overlays;
    this._selection = injector.get('selection', false);

    this._documented = [];
    this._openNotes = new Map();   // element id -> note state
    this._noteHeights = new Map(); // element id -> resized body height, kept while the diagram is open
    this._highlights = [];
    this._highlightKey = '';
    this._enabled = true;          // doc icons on
    this._overview = false;        // zoomed out below OVERVIEW_BELOW
    this._tourIndex = -1;          // position in _documented; -1 = not started
    this._topZ = 10;
    this._refreshTimer = null;

    this._container = canvas.getContainer();
    this._buildToolbar();

    this._onKeyDown = this._onKeyDown.bind(this);
    window.addEventListener('keydown', this._onKeyDown, true);

    eventBus.on('import.done', () => this.refresh());
    eventBus.on('diagram.clear', () => {
      // The overlays themselves are cleared with the diagram
      this._openNotes.clear();
      this._documented = [];
      this._tourIndex = -1;
    });
    // Documentation, names or layout changed: re-read after the edit settles
    eventBus.on('commandStack.changed', () => {
      clearTimeout(this._refreshTimer);
      this._refreshTimer = setTimeout(() => this.refresh(), REFRESH_DELAY);
    });
    // After a zoom, re-place open notes and their leader lines using the zoom bpmn-js just applied.
    // (bpmn-js hides overlays while zooming and re-shows them in this same event, so no stale frame.)
    eventBus.on('canvas.viewbox.changed', e => {
      this._updateZoom(e.viewbox.scale);
      this._openNotes.forEach(state => this._layoutNote(state, e.viewbox.scale));
    });
    // Selecting a documented element makes the ‹ › arrows continue from it
    eventBus.on('selection.changed', e => {
      const i = this._documented.indexOf(e.newSelection[0]);
      if (i >= 0) { this._tourIndex = i; this._updateTour(); }
    });
    eventBus.on('diagram.destroy', () => {
      clearTimeout(this._refreshTimer);
      window.removeEventListener('keydown', this._onKeyDown, true);
      this._toolbar.remove();
    });
  }

  // ---------- public API ----------

  /** Re-read documentation from the diagram and redraw icons, notes and highlight counts. */
  refresh() {
    const canvas = this._canvas, registry = this._registry;
    if (!canvas.getRootElement()) return;

    // Skip labels and root planes; dedupe by business object (collapsed subprocesses appear twice).
    const seen = new Set();
    const documented = registry.filter(el => {
      if (el.type === 'label' || !el.businessObject || !el.parent) return false;
      if (!docsOf(el) || seen.has(el.businessObject)) return false;
      seen.add(el.businessObject);
      return true;
    });

    // Reading order: the top-level diagram first, then subprocess planes; within a plane,
    // left to right (ties broken top to bottom), using each element's icon position.
    const planeOrder = registry.filter(el => !el.parent).map(r => r.id);
    const mainRoot = registry.filter(el => !el.parent)[0];
    const anchor = el => {
      if (!el.waypoints) return { x: el.x + el.width, y: el.y };
      const p = badgePosition(el);
      return { x: Math.min(...el.waypoints.map(w => w.x)) + p.left, y: Math.min(...el.waypoints.map(w => w.y)) + p.top };
    };
    const planeRank = el => { const r = rootOf(el); return r === mainRoot ? -1 : planeOrder.indexOf(r.id); };
    documented.sort((a, b) => {
      const pa = planeRank(a), pb = planeRank(b);
      if (pa !== pb) return pa - pb;
      const A = anchor(a), B = anchor(b);
      return Math.abs(A.x - B.x) > 5 ? A.x - B.x : A.y - B.y;
    });

    const current = this._documented[this._tourIndex];
    this._documented = documented;
    this._tourIndex = current ? documented.findIndex(el => el.id === current.id) : -1;

    // Icons
    this._overlays.remove({ type: 'itba-doc-badge' });
    documented.forEach(el => this._addBadge(el));

    // Open notes: close the ones that lost their documentation, refresh and re-place the rest
    [ ...this._openNotes.values() ].forEach(state => {
      const el = registry.get(state.el.id);
      if (!el || !documented.includes(el)) { this._closeNote(state.el.id); return; }
      state.el = el;
      state.wrap.querySelector('.hd .t').textContent = nameOf(el);
      state.wrap.querySelector('.bd').innerHTML = md(docsOf(el));
      this._overlays.remove(state.overlayId);
      state.overlayId = this._overlays.add(el, 'itba-doc-note', { position: notePosition(el), html: state.wrap, scale: false });
      this._layoutNote(state);
    });

    // Highlight menu
    this._highlights = buildHighlights(registry);
    const select = this._toolbar.querySelector('select');
    select.innerHTML = '<option value="">None</option>' + this._highlights
      .map(h => `<option value="${h.key}">${esc(h.label)} (${h.count})</option>`).join('');
    select.value = this._highlightKey;
    this._applyHighlight(this._highlightKey);

    this._updateTour();
    this._updateZoom(canvas.viewbox().scale);
  }

  /** Show or hide the doc icons (hiding them also closes every note). */
  setEnabled(enabled) {
    this._enabled = enabled;
    this._container.classList.toggle('itba-docs-off', !enabled);
    const btn = this._toolbar.querySelector('.docs-toggle');
    btn.classList.toggle('on', enabled);
    btn.setAttribute('aria-pressed', String(enabled));
    if (!enabled) this.closeAllNotes();
  }

  isEnabled() { return this._enabled; }

  /** Step to the next (dir = 1) or previous (dir = -1) documented element and open only its note. */
  step(dir) {
    const docs = this._documented, n = docs.length;
    if (!n || !this._enabled || this._overview) return;
    this._tourIndex = this._tourIndex < 0 ? (dir > 0 ? 0 : n - 1) : (this._tourIndex + dir + n) % n;
    const el = docs[this._tourIndex];
    [ ...this._openNotes.keys() ].filter(id => id !== el.id).forEach(id => this._closeNote(id));

    const root = rootOf(el);
    if (this._canvas.getRootElement() !== root) this._canvas.setRootElement(root);
    // Leave room on the right for the note (300px wide on screen) that opens beside the element
    this._canvas.scrollToElement(el, { top: 100, bottom: 100, left: 100, right: 360 });

    this._openNote(el);
    this._updateTour();
  }

  closeAllNotes() { [ ...this._openNotes.keys() ].forEach(id => this._closeNote(id)); }

  // ---------- toolbar ----------

  _buildToolbar() {
    const bar = this._toolbar = document.createElement('div');
    bar.className = 'itba-doc-toolbar';
    bar.innerHTML =
      '<button type="button" class="docs-toggle on" aria-pressed="true" title="Show or hide the documentation icons (D)">Docs</button>' +
      '<span class="tour">' +
        '<button type="button" class="prev" title="Previous documentation (← with nothing selected)" aria-label="Previous documentation">&lsaquo;</button>' +
        '<span class="pos" aria-live="polite"></span>' +
        '<button type="button" class="next" title="Next documentation (→ with nothing selected)" aria-label="Next documentation">&rsaquo;</button>' +
      '</span>' +
      '<label class="hl" title="Highlight a kind of element; everything else fades">Highlight ' +
        '<select><option value="">None</option></select></label>' +
      '<span class="zoom"></span>' +
      `<span class="credit">Plugin built by <a href="${CREDIT_URL}" target="_blank" rel="noopener noreferrer">ITBA</a> student innovators</span>`;

    // Keep clicks and drags on the toolbar away from the diagram
    [ 'mousedown', 'pointerdown', 'click', 'dblclick', 'wheel' ].forEach(t =>
      bar.addEventListener(t, e => e.stopPropagation()));

    bar.querySelector('.docs-toggle').addEventListener('click', () => this.setEnabled(!this._enabled));
    bar.querySelector('.prev').addEventListener('click', () => this.step(-1));
    bar.querySelector('.next').addEventListener('click', () => this.step(1));
    const select = bar.querySelector('select');
    select.addEventListener('change', () => {
      this._highlightKey = select.value;
      this._applyHighlight(select.value);
      select.blur();
    });

    this._container.appendChild(bar);
  }

  _updateTour() {
    const n = this._documented.length;
    this._toolbar.querySelector('.pos').textContent = `${this._tourIndex >= 0 ? this._tourIndex + 1 : '–'} / ${n}`;
    this._toolbar.querySelector('.prev').disabled = this._toolbar.querySelector('.next').disabled = !n;
  }

  // Overview mode: zoomed out below OVERVIEW_BELOW, every note closes and the doc icons and
  // ‹ › arrows hide, so the whole process is visible. Zooming back in restores the icons
  // (if Docs is on); notes stay closed until they are opened again.
  _updateZoom(scale) {
    const ov = scale < OVERVIEW_BELOW;
    const pct = Math.round(scale * 100) + '%';
    const threshold = Math.round(OVERVIEW_BELOW * 100) + '%';
    const label = this._toolbar.querySelector('.zoom');
    label.textContent = pct;
    label.title = ov
      ? `Overview: docs are hidden below ${threshold} zoom. Zoom in to show them.`
      : `Zoom ${pct}. Docs hide when zoomed out below ${threshold}.`;
    if (ov === this._overview) return;
    this._overview = ov;
    this._container.classList.toggle('itba-docs-overview', ov);
    if (ov) this.closeAllNotes();
  }

  _applyHighlight(key) {
    const canvas = this._canvas;
    const h = this._highlights.find(x => x.key === key);
    this._toolbar.querySelector('select').classList.toggle('active', !!h);
    this._registry.forEach(el => {
      if (!el.parent) return; // plane roots
      canvas.removeMarker(el, 'itba-hl-on');
      canvas.removeMarker(el, 'itba-hl-dim');
      if (!h) return;
      const isLabel = el.type === 'label';
      const target = isLabel ? el.labelTarget : el; // labels follow their element
      const on = !!target && h.bos.has(target.businessObject);
      // A highlighted element's label stays as-is (the purple outline would smear text)
      if (on && isLabel) return;
      canvas.addMarker(el, on ? 'itba-hl-on' : 'itba-hl-dim');
    });
  }

  // ---------- keyboard ----------

  // Only the diagram tab on screen reacts (the Modeler keeps one instance per open tab).
  _isActive() {
    return this._container.isConnected && this._container.getClientRects().length > 0;
  }

  _onKeyDown(e) {
    if (!this._isActive()) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;

    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // With something selected the arrows keep moving it, as usual in the Modeler
      if (e.shiftKey || !this._enabled || this._overview || !this._documented.length) return;
      if (this._selection && this._selection.get().length) return;
      e.preventDefault();
      e.stopPropagation();
      this.step(e.key === 'ArrowRight' ? 1 : -1);
    } else if (e.key === 'd' || e.key === 'D') {
      this.setEnabled(!this._enabled);
    } else if (e.key === 'Escape') {
      this.closeAllNotes();
    }
  }

  // ---------- icons ----------

  _addBadge(el) {
    const badge = document.createElement('div');
    badge.className = 'itba-doc-badge';
    badge.textContent = 'i';
    badge.title = 'Documentation';
    badge.addEventListener('mouseenter', () => this._openNote(el));
    badge.addEventListener('mousedown', e => e.stopPropagation());
    badge.addEventListener('click', e => {
      e.stopPropagation();
      this._openNote(el);
      // Selecting shows the full documentation in the properties panel
      if (this._selection) this._selection.select(el);
    });
    this._overlays.add(el, 'itba-doc-badge', { position: badgePosition(el), html: badge });
  }

  _highlightSource(el, on) {
    if (on) this._canvas.addMarker(el, 'itba-doc-source'); else this._canvas.removeMarker(el, 'itba-doc-source');
    const badge = this._overlays.get({ element: el, type: 'itba-doc-badge' })[0];
    if (badge) badge.html.classList.toggle('source', on);
  }

  // ---------- notes ----------

  _bringToFront(node) {
    const wrapper = node.closest('.djs-overlay');
    if (wrapper && wrapper.style.zIndex !== String(this._topZ)) wrapper.style.zIndex = String(++this._topZ);
  }

  // Note overlays are added with `scale: false`, so bpmn-js itself keeps them at a constant
  // on-screen size, in the same step that zooms the overlay layer. Units inside the wrapper are
  // therefore screen pixels. The drag offset is stored in diagram units and converted here, so a
  // dragged note stays beside the same spot of the diagram at any zoom.
  _layoutNote(state, scale) {
    const s = scale || this._canvas.viewbox().scale;
    const dx = state.offset.x * s, dy = state.offset.y * s;
    state.card.style.transform = `translate(${dx}px, ${dy}px)`;
    // Leader line: from the icon (which does scale with the diagram) to the nearest point on the note
    const ix = ICON.x * s, iy = ICON.y * s;
    const w = state.card.offsetWidth, h = state.card.offsetHeight;
    const ex = Math.min(Math.max(ix, dx), dx + w);
    const ey = Math.min(Math.max(iy, dy), dy + h);
    const line = state.wrap.querySelector('line'), dot = state.wrap.querySelector('circle');
    line.setAttribute('x1', ix); line.setAttribute('y1', iy);
    line.setAttribute('x2', ex); line.setAttribute('y2', ey);
    dot.setAttribute('cx', ex); dot.setAttribute('cy', ey);
    const far = Math.hypot(ex - ix, ey - iy) > 20;
    line.style.display = dot.style.display = far ? '' : 'none';
  }

  _openNote(el) {
    if (this._overview || !this._enabled) return;
    if (this._openNotes.has(el.id)) { this._bringToFront(this._openNotes.get(el.id).wrap); return; }

    const wrap = document.createElement('div');
    wrap.className = 'itba-note-wrap';
    wrap.innerHTML =
      '<svg class="leader"><line/><circle r="3"/></svg>' +
      '<div class="itba-doc-note">' +
      `<div class="hd" title="Drag to move · double-click to snap back"><span class="t">${esc(nameOf(el))}</span>` +
      '<button type="button" class="x" title="Close" aria-label="Close">&times;</button></div>' +
      `<div class="bd itba-md">${md(docsOf(el))}</div>` +
      '<div class="grip" title="Drag to resize · double-click to reset"></div></div>';
    const card = wrap.querySelector('.itba-doc-note');
    const header = card.querySelector('.hd');
    const body = card.querySelector('.bd');
    const grip = card.querySelector('.grip');
    const state = { el, wrap, card, offset: { x: 0, y: 0 }, overlayId: null };

    // Resize from the bottom edge. Notes don't scale with zoom, so heights are plain screen pixels.
    const applyHeight = h => {
      if (h == null) { body.style.height = ''; body.style.maxHeight = ''; }
      else { body.style.height = h + 'px'; body.style.maxHeight = 'none'; }
    };
    applyHeight(this._noteHeights.get(el.id));
    this._onDrag(grip, card, 'resizing', e => {
      const startY = e.clientY, startH = body.offsetHeight;
      return ev => {
        const h = Math.max(MIN_BODY, Math.round(startH + (ev.clientY - startY)));
        applyHeight(h);
        this._noteHeights.set(state.el.id, h);
        this._layoutNote(state);
      };
    });
    grip.addEventListener('dblclick', () => {
      this._noteHeights.delete(state.el.id);
      applyHeight(null);
      this._layoutNote(state);
    });

    header.querySelector('.x').addEventListener('click', e => { e.stopPropagation(); this._closeNote(state.el.id); });
    // Keep dragging and clicks inside the note from reaching the diagram. A plain wheel scrolls
    // the note's text; Ctrl/⌘+wheel is passed on so it zooms the diagram.
    [ 'mousedown', 'pointerdown', 'click', 'dblclick' ].forEach(t =>
      card.addEventListener(t, e => e.stopPropagation()));
    card.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); });
    card.addEventListener('mouseenter', () => { this._bringToFront(wrap); this._highlightSource(state.el, true); });
    card.addEventListener('mouseleave', () => this._highlightSource(state.el, false));
    card.addEventListener('pointerdown', () => this._bringToFront(wrap));

    // Drag by the header. Mouse movement (screen px) is converted to diagram units.
    this._onDrag(header, card, 'dragging', e => {
      const scale = this._canvas.viewbox().scale;
      const start = { x: e.clientX, y: e.clientY, ox: state.offset.x, oy: state.offset.y };
      return ev => {
        state.offset.x = start.ox + (ev.clientX - start.x) / scale;
        state.offset.y = start.oy + (ev.clientY - start.y) / scale;
        this._layoutNote(state);
      };
    });
    header.addEventListener('dblclick', e => {
      if (e.target.closest('button')) return;
      state.offset = { x: 0, y: 0 };
      this._layoutNote(state);
    });

    state.overlayId = this._overlays.add(el, 'itba-doc-note', { position: notePosition(el), html: wrap, scale: false });
    this._openNotes.set(el.id, state);
    this._bringToFront(wrap);
    this._layoutNote(state);
  }

  // Pointer-captured drag on `handle`; `start(e)` returns the move handler.
  _onDrag(handle, card, cls, start) {
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      card.classList.add(cls);
      const move = start(e);
      const up = () => {
        card.classList.remove(cls);
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  }

  _closeNote(id) {
    const state = this._openNotes.get(id);
    if (!state) return;
    this._highlightSource(state.el, false);
    this._overlays.remove(state.overlayId);
    this._openNotes.delete(id);
  }
}

DocOverlay.$inject = [ 'eventBus', 'canvas', 'elementRegistry', 'overlays', 'injector' ];
