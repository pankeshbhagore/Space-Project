'use strict';
/**
 * 3-D K-d Tree  —  O(N log N) build, O(log N + k) range query, O(log N) NN
 *
 * Each item: { id: string, point: [x, y, z] }
 */

class KDNode {
  constructor(id, point, left = null, right = null) {
    this.id    = id;
    this.point = point;
    this.left  = left;
    this.right = right;
  }
}

class KDTree {
  /**
   * @param {{ id: string, point: [number,number,number] }[]} items
   */
  constructor(items) {
    this.root = this._build(items.slice(), 0);
  }

  _build(items, depth) {
    if (!items.length) return null;
    const ax  = depth % 3;
    items.sort((a, b) => a.point[ax] - b.point[ax]);
    const mid = items.length >> 1;
    return new KDNode(
      items[mid].id,
      items[mid].point,
      this._build(items.slice(0, mid),   depth + 1),
      this._build(items.slice(mid + 1),  depth + 1),
    );
  }

  /**
   * Return all items within `radius` of `qp`.
   * @param {number[]} qp     query point [x,y,z]
   * @param {number}   radius search radius (same units as points)
   * @returns {{ id: string, point: number[], dist: number }[]}
   */
  rangeQuery(qp, radius) {
    const out = [];
    this._range(this.root, qp, radius, radius * radius, 0, out);
    return out;
  }

  _range(node, qp, r, r2, depth, out) {
    if (!node) return;
    const d2 = dist2(node.point, qp);
    if (d2 <= r2) out.push({ id: node.id, point: node.point, dist: Math.sqrt(d2) });
    const ax   = depth % 3;
    const diff = qp[ax] - node.point[ax];
    const near = diff <= 0 ? node.left  : node.right;
    const far  = diff <= 0 ? node.right : node.left;
    this._range(near, qp, r, r2, depth + 1, out);
    if (diff * diff <= r2) this._range(far, qp, r, r2, depth + 1, out);
  }

  /**
   * Find nearest neighbour.
   * @param {number[]} qp  query point
   * @returns {{ id: string, dist: number } | null}
   */
  nearest(qp) {
    const best = { node: null, d2: Infinity };
    this._nn(this.root, qp, 0, best);
    return best.node ? { id: best.node.id, dist: Math.sqrt(best.d2) } : null;
  }

  _nn(node, qp, depth, best) {
    if (!node) return;
    const d2 = dist2(node.point, qp);
    if (d2 < best.d2) { best.d2 = d2; best.node = node; }
    const ax   = depth % 3;
    const diff = qp[ax] - node.point[ax];
    const near = diff <= 0 ? node.left  : node.right;
    const far  = diff <= 0 ? node.right : node.left;
    this._nn(near, qp, depth + 1, best);
    if (diff * diff < best.d2) this._nn(far, qp, depth + 1, best);
  }
}

function dist2(a, b) {
  return (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2;
}

module.exports = { KDTree };
