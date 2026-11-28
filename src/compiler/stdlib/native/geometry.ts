/**
 * Native PowerScript Standard Library: stdlib/geometry
 * Pure static 2D computational geometry algorithms in native PowerScript.
 * Strictly excludes all physics-engine, rigid-body, force, or simulation mechanics.
 */
export const GEOMETRY_STDLIB_SOURCE = `
// stdlib/geometry — Pure Mathematical 2D Computational Geometry (Points, Segments, Polygons, Convex Hull, Closest Pair)
import { sqrt, abs } from "stdlib/math"
import { mergeSort } from "stdlib/sorting"

const GEO_EPS = 0.000000001

export struct Point2D {
  x: number = 0
  y: number = 0
}

export fn point2D(xVal: number, yVal: number) -> any {
  return Point2D { x: xVal, y: yVal }
}

// Euclidean distance between two 2D points. Time: O(1).
export fn distanceEuclidean(p1: any, p2: any) -> number {
  var dx = p1.x - p2.x
  var dy = p1.y - p2.y
  return sqrt(dx * dx + dy * dy)
}

// Manhattan (L1) distance between two 2D points. Time: O(1).
export fn distanceManhattan(p1: any, p2: any) -> number {
  return abs(p1.x - p2.x) + abs(p1.y - p2.y)
}

// Chebyshev (L-infinity) distance between two 2D points. Time: O(1).
export fn distanceChebyshev(p1: any, p2: any) -> number {
  var dx = abs(p1.x - p2.x)
  var dy = abs(p1.y - p2.y)
  return dx > dy ? dx : dy
}

// 2D vector dot product (a . b).
export fn dot2D(a: any, b: any) -> number {
  return a.x * b.x + a.y * b.y
}

// Signed 2D cross product (OA x OB). Positive -> counter-clockwise turn, Negative -> clockwise, 0 -> collinear.
export fn cross2D(o: any, a: any, b: any) -> number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

// Returns orientation of triplet (o, a, b): 0 (collinear), 1 (counter-clockwise), -1 (clockwise).
export fn orientation(o: any, a: any, b: any) -> int {
  var val = cross2D(o, a, b)
  if abs(val) <= GEO_EPS {
    return 0
  }
  return val > 0 ? 1 : -1
}

// Checks whether collinear point q lies on closed line segment [p, r].
export fn onSegment(p: any, q: any, r: any) -> bool {
  if abs(cross2D(p, q, r)) > GEO_EPS {
    return false
  }
  var minX = p.x < r.x ? p.x : r.x
  var maxX = p.x > r.x ? p.x : r.x
  var minY = p.y < r.y ? p.y : r.y
  var maxY = p.y > r.y ? p.y : r.y
  return q.x >= minX - GEO_EPS and q.x <= maxX + GEO_EPS and q.y >= minY - GEO_EPS and q.y <= maxY + GEO_EPS
}

// Static geometric segment intersection predicate for segments (p1, q1) and (p2, q2). Time: O(1).
export fn segmentsIntersect(p1: any, q1: any, p2: any, q2: any) -> bool {
  var o1 = orientation(p1, q1, p2)
  var o2 = orientation(p1, q1, q2)
  var o3 = orientation(p2, q2, p1)
  var o4 = orientation(p2, q2, q1)

  if o1 != o2 and o3 != o4 {
    return true
  }
  if o1 == 0 and onSegment(p1, p2, q1) {
    return true
  }
  if o2 == 0 and onSegment(p1, q2, q1) {
    return true
  }
  if o3 == 0 and onSegment(p2, p1, q2) {
    return true
  }
  if o4 == 0 and onSegment(p2, q1, q2) {
    return true
  }
  return false
}

// Exact intersection coordinates of non-parallel intersecting segments (p1, q1) and (p2, q2), or null.
export fn segmentIntersectionPoint(p1: any, q1: any, p2: any, q2: any) -> any {
  var a1 = q1.y - p1.y
  var b1 = p1.x - q1.x
  var c1 = a1 * p1.x + b1 * p1.y

  var a2 = q2.y - p2.y
  var b2 = p2.x - q2.x
  var c2 = a2 * p2.x + b2 * p2.y

  var det = a1 * b2 - a2 * b1
  if abs(det) <= GEO_EPS {
    return null
  }
  var ix = (b2 * c1 - b1 * c2) / det
  var iy = (a1 * c2 - a2 * c1) / det
  var pt = point2D(ix, iy)
  if onSegment(p1, pt, q1) and onSegment(p2, pt, q2) {
    return pt
  }
  return null
}

// Orthogonal Euclidean distance from point p to closed line segment [a, b].
export fn pointToSegmentDistance(p: any, a: any, b: any) -> number {
  var dx = b.x - a.x
  var dy = b.y - a.y
  var lenSq = dx * dx + dy * dy
  if lenSq <= GEO_EPS {
    return distanceEuclidean(p, a)
  }
  var t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq
  if t < 0 {
    t = 0
  } elif t > 1 {
    t = 1
  }
  var proj = point2D(a.x + t * dx, a.y + t * dy)
  return distanceEuclidean(p, proj)
}

// Signed polygon area via Shoelace formula (positive for CCW vertex ordering). Time: O(n).
export fn polygonSignedArea(poly: array) -> number {
  var n = len(poly)
  if n < 3 {
    return 0
  }
  var acc = 0
  var i = 0
  while i < n {
    var nxt = (i + 1) % n
    acc = acc + (poly[i].x * poly[nxt].y - poly[nxt].x * poly[i].y)
    i += 1
  }
  return acc * 0.5
}

// Unsigned geometric polygon area via Shoelace formula. Time: O(n).
export fn polygonArea(poly: array) -> number {
  return abs(polygonSignedArea(poly))
}

// Perimeter of closed polygon given ordered vertices. Time: O(n).
export fn polygonPerimeter(poly: array) -> number {
  var n = len(poly)
  if n < 2 {
    return 0
  }
  var total = 0
  var i = 0
  while i < n {
    var nxt = (i + 1) % n
    total = total + distanceEuclidean(poly[i], poly[nxt])
    i += 1
  }
  return total
}

// Static geometric centroid of a non-degenerate simple polygon. Time: O(n).
export fn polygonCentroid(poly: array) -> any {
  var n = len(poly)
  if n == 0 {
    throw "EmptyCollectionError: polygonCentroid requires at least one point"
  }
  var signedA = polygonSignedArea(poly)
  if abs(signedA) <= GEO_EPS {
    var sx = 0
    var sy = 0
    var k = 0
    while k < n {
      sx = sx + poly[k].x
      sy = sy + poly[k].y
      k += 1
    }
    return point2D(sx / n, sy / n)
  }
  var cx = 0
  var cy = 0
  var i = 0
  while i < n {
    var nxt = (i + 1) % n
    var factor = poly[i].x * poly[nxt].y - poly[nxt].x * poly[i].y
    cx = cx + (poly[i].x + poly[nxt].x) * factor
    cy = cy + (poly[i].y + poly[nxt].y) * factor
    i += 1
  }
  var denom = 6 * signedA
  return point2D(cx / denom, cy / denom)
}

// Ray-casting point-in-polygon inclusion test (treats boundary points as inside). Time: O(n).
export fn pointInPolygon(pt: any, poly: array) -> bool {
  var n = len(poly)
  if n < 3 {
    return false
  }
  var inside = false
  var i = 0
  var j = n - 1
  while i < n {
    var a = poly[i]
    var b = poly[j]
    if onSegment(a, pt, b) {
      return true
    }
    var intersectY = (a.y > pt.y) != (b.y > pt.y)
    if intersectY {
      var xCross = ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x
      if pt.x < xCross {
        inside = !inside
      }
    }
    j = i
    i += 1
  }
  return inside
}

// Andrew's Monotone Chain 2D Convex Hull in counter-clockwise order. Time: O(n log n).
export fn convexHull(points: array) -> array {
  var n = len(points)
  if n <= 1 {
    return points.clone()
  }
  var sortedPts = mergeSort(points, (a, b) => {
    if a.x != b.x {
      return a.x < b.x ? -1 : 1
    }
    if a.y != b.y {
      return a.y < b.y ? -1 : 1
    }
    return 0
  })
  // Deduplicate identical consecutive points
  var uniquePts = [sortedPts[0]]
  var uIdx = 1
  while uIdx < n {
    var prevP = uniquePts[len(uniquePts) - 1]
    var curP = sortedPts[uIdx]
    if abs(curP.x - prevP.x) > GEO_EPS or abs(curP.y - prevP.y) > GEO_EPS {
      uniquePts.push(curP)
    }
    uIdx += 1
  }
  var m = len(uniquePts)
  if m <= 2 {
    return uniquePts
  }
  var lower = []
  var i = 0
  while i < m {
    while len(lower) >= 2 and cross2D(lower[len(lower) - 2], lower[len(lower) - 1], uniquePts[i]) <= GEO_EPS {
      lower.pop()
    }
    lower.push(uniquePts[i])
    i += 1
  }
  var upper = []
  i = m - 1
  while i >= 0 {
    while len(upper) >= 2 and cross2D(upper[len(upper) - 2], upper[len(upper) - 1], uniquePts[i]) <= GEO_EPS {
      upper.pop()
    }
    upper.push(uniquePts[i])
    i -= 1
  }
  lower.pop()
  upper.pop()
  var hull = []
  var k = 0
  while k < len(lower) {
    hull.push(lower[k])
    k += 1
  }
  k = 0
  while k < len(upper) {
    hull.push(upper[k])
    k += 1
  }
  return hull
}

fn closestPairRec(ptsX: array, ptsY: array) -> number {
  var n = len(ptsX)
  if n <= 3 {
    var best = 1000000000000000000
    var i = 0
    while i < n {
      var j = i + 1
      while j < n {
        var d = distanceEuclidean(ptsX[i], ptsX[j])
        if d < best {
          best = d
        }
        j += 1
      }
      i += 1
    }
    return best
  }
  var mid = floor(n / 2)
  var midPt = ptsX[mid]
  var leftX = []
  var rightX = []
  var i = 0
  while i < mid {
    leftX.push(ptsX[i])
    i += 1
  }
  while i < n {
    rightX.push(ptsX[i])
    i += 1
  }
  var leftY = []
  var rightY = []
  i = 0
  while i < len(ptsY) {
    var p = ptsY[i]
    if p.x < midPt.x or (p.x == midPt.x and p.y < midPt.y) {
      if len(leftY) < len(leftX) {
        leftY.push(p)
      } else {
        rightY.push(p)
      }
    } else {
      rightY.push(p)
    }
    i += 1
  }
  var dLeft = closestPairRec(leftX, leftY)
  var dRight = closestPairRec(rightX, rightY)
  var d = dLeft < dRight ? dLeft : dRight

  var strip = []
  i = 0
  while i < len(ptsY) {
    if abs(ptsY[i].x - midPt.x) < d {
      strip.push(ptsY[i])
    }
    i += 1
  }
  var sLen = len(strip)
  i = 0
  while i < sLen {
    var j = i + 1
    while j < sLen and (strip[j].y - strip[i].y) < d {
      var distIJ = distanceEuclidean(strip[i], strip[j])
      if distIJ < d {
        d = distIJ
      }
      j += 1
    }
    i += 1
  }
  return d
}

// Closest Pair of Points Euclidean distance via O(n log n) Divide & Conquer.
export fn closestPairDistance(points: array) -> number {
  var n = len(points)
  if n < 2 {
    throw "ValueError: closestPairDistance requires at least 2 points"
  }
  var ptsX = mergeSort(points, (a, b) => a.x != b.x ? (a.x < b.x ? -1 : 1) : (a.y < b.y ? -1 : (a.y > b.y ? 1 : 0)))
  var ptsY = mergeSort(points, (a, b) => a.y != b.y ? (a.y < b.y ? -1 : 1) : (a.x < b.x ? -1 : (a.x > b.x ? 1 : 0)))
  return closestPairRec(ptsX, ptsY)
}

// Checks whether static geometric circle centered at \`center\` with \`radius\` contains \`pt\`.
export fn circleContainsPoint(center: any, radius: number, pt: any) -> bool {
  if radius < 0 {
    return false
  }
  return distanceEuclidean(center, pt) <= radius + GEO_EPS
}
`;
