// Finds where a text caret would land if the user clicked at (x, y) inside
// `root`, so the I-beam can snap to that insertion point and line instead of
// following the raw pointer.

export interface CaretSnap {
  x: number; // horizontal position of the insertion point (gap between glyphs)
  y: number; // vertical centre of the line
  height: number; // height of the line box for the glyphs at that point
}

interface CaretHit {
  node: Node;
  offset: number;
}

const caretFromPoint = (x: number, y: number): CaretHit | null => {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    return pos ? { node: pos.offsetNode, offset: pos.offset } : null;
  }
  if (doc.caretRangeFromPoint) {
    const range = doc.caretRangeFromPoint(x, y);
    return range ? { node: range.startContainer, offset: range.startOffset } : null;
  }
  return null;
};

const textNodesIn = (root: HTMLElement): Text[] => {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.textContent && n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  });
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
};

const charRect = (node: Text, start: number, end: number): DOMRect | null => {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const rects = range.getClientRects();
  // A character straddling a soft wrap can report two rects; take the last
  // non-empty one for the "before" side and the first for the "after" side.
  for (let i = 0; i < rects.length; i++) {
    if (rects[i].height > 0) return rects[i];
  }
  return null;
};

const distanceToRect = (x: number, y: number, r: DOMRect) => {
  const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
  const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
  // Weight vertical distance so the nearest *line* wins over horizontal reach.
  return dy * 4 + dx;
};

export const snapCaret = (root: HTMLElement, x: number, y: number): CaretSnap | null => {
  const nodes = textNodesIn(root);
  if (!nodes.length) return null;

  // 1. Find the line fragment closest to the pointer and pull the pointer into
  //    it. This locks the beam onto a line even over padding or line gaps.
  let best: DOMRect | null = null;
  let bestDist = Infinity;
  const range = document.createRange();
  for (const node of nodes) {
    range.selectNodeContents(node);
    const rects = range.getClientRects();
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      if (r.width === 0 || r.height === 0) continue;
      const d = distanceToRect(x, y, r);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
  }
  if (!best) return null;

  const lineY = best.top + best.height / 2;
  const probeX = Math.min(Math.max(x, best.left + 0.5), best.right - 0.5);

  // 2. Ask the browser where a click at that point would put the caret.
  const hit = caretFromPoint(probeX, lineY);
  if (!hit || hit.node.nodeType !== Node.TEXT_NODE || !root.contains(hit.node)) {
    return { x: x < best.left ? best.left : best.right, y: lineY, height: best.height };
  }

  // 3. Measure the glyph on either side of that offset and use whichever sits
  //    on the target line (handles offsets at soft-wrap boundaries).
  const text = hit.node as Text;
  const len = text.length;
  const onLine = (r: DOMRect | null) => r && Math.abs(r.top + r.height / 2 - lineY) < r.height / 2;

  const after = hit.offset < len ? charRect(text, hit.offset, hit.offset + 1) : null;
  if (after && onLine(after)) {
    return { x: after.left, y: after.top + after.height / 2, height: after.height };
  }
  const before = hit.offset > 0 ? charRect(text, hit.offset - 1, hit.offset) : null;
  if (before && onLine(before)) {
    return { x: before.right, y: before.top + before.height / 2, height: before.height };
  }
  return { x: probeX, y: lineY, height: best.height };
};
