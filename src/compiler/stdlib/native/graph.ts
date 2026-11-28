/**
 * Native PowerScript Standard Library: stdlib/graph
 * Graph representation and traversal/shortest-path/MST/SCC algorithms in native PowerScript.
 */
export const GRAPH_STDLIB_SOURCE = `
// stdlib/graph — Graph Algorithms (BFS, DFS, Dijkstra, Bellman-Ford, Floyd-Warshall, TopoSort, Kruskal, Prim, Tarjan SCC)
import { DisjointSet } from "stdlib/trees"

const GRAPH_INF = 1000000000000000

// Adjacency-list Graph supporting directed/undirected & weighted/unweighted edges.
export class Graph {
  priv n: int
  priv isDirected: bool
  priv adj: array
  priv edgeList: array

  init(numVertices: int, directed: bool = false) {
    if numVertices < 0 {
      throw "ValueError: Graph vertex count must be non-negative"
    }
    self.n = numVertices
    self.isDirected = directed
    self.adj = []
    self.edgeList = []
    var i = 0
    while i < numVertices {
      self.adj.push([])
      i += 1
    }
  }

  priv fn checkVertex(v: int) -> void {
    if v < 0 or v >= self.n {
      throw "BoundsError: Graph vertex index out of bounds"
    }
  }

  pub fn vertexCount() -> int {
    return self.n
  }

  pub fn directed() -> bool {
    return self.isDirected
  }

  pub fn addEdge(u: int, v: int, weight: number = 1) -> void {
    self.checkVertex(u)
    self.checkVertex(v)
    self.adj[u].push({ to: v, weight: weight })
    self.edgeList.push([u, v, weight])
    if !self.isDirected and u != v {
      self.adj[v].push({ to: u, weight: weight })
    }
  }

  pub fn neighbors(u: int) -> array {
    self.checkVertex(u)
    return self.adj[u].clone()
  }

  pub fn getEdges() -> array {
    return self.edgeList.clone()
  }
}

// Breadth-First Search traversal order starting at \`start\`. Time: O(V + E).
export fn bfs(g: any, start: int) -> array {
  var n = g.vertexCount()
  if start < 0 or start >= n {
    throw "BoundsError: bfs start vertex out of bounds"
  }
  var visited = []
  var i = 0
  while i < n {
    visited.push(false)
    i += 1
  }
  var order = []
  var q = [start]
  visited[start] = true
  var head = 0
  while head < len(q) {
    var u = q[head]
    head += 1
    order.push(u)
    var nbrs = g.neighbors(u)
    var k = 0
    var nLen = len(nbrs)
    while k < nLen {
      var v = nbrs[k].to
      if !visited[v] {
        visited[v] = true
        q.push(v)
      }
      k += 1
    }
  }
  return order
}

// Iterative Depth-First Search traversal order. Time: O(V + E).
export fn dfs(g: any, start: int) -> array {
  var n = g.vertexCount()
  if start < 0 or start >= n {
    throw "BoundsError: dfs start vertex out of bounds"
  }
  var visited = []
  var i = 0
  while i < n {
    visited.push(false)
    i += 1
  }
  var order = []
  var st = [start]
  while len(st) > 0 {
    var u = st.pop()
    if visited[u] {
      continue
    }
    visited[u] = true
    order.push(u)
    var nbrs = g.neighbors(u)
    var k = len(nbrs) - 1
    while k >= 0 {
      var v = nbrs[k].to
      if !visited[v] {
        st.push(v)
      }
      k -= 1
    }
  }
  return order
}

fn dfsHelper(g: any, u: int, visited: array, order: array) -> void {
  visited[u] = true
  order.push(u)
  var nbrs = g.neighbors(u)
  var i = 0
  var nLen = len(nbrs)
  while i < nLen {
    var v = nbrs[i].to
    if !visited[v] {
      dfsHelper(g, v, visited, order)
    }
    i += 1
  }
}

// Recursive Depth-First Search traversal order. Time: O(V + E).
export fn dfsRecursive(g: any, start: int) -> array {
  var n = g.vertexCount()
  if start < 0 or start >= n {
    throw "BoundsError: dfsRecursive start vertex out of bounds"
  }
  var visited = []
  var i = 0
  while i < n {
    visited.push(false)
    i += 1
  }
  var order = []
  dfsHelper(g, start, visited, order)
  return order
}

// Reconstruct path from predecessor array \`prevArr\` produced by BFS / Dijkstra / Bellman-Ford.
export fn reconstructPath(prevArr: array, src: int, dst: int) -> array {
  var n = len(prevArr)
  if src < 0 or src >= n or dst < 0 or dst >= n {
    return []
  }
  if src != dst and prevArr[dst] == -1 {
    return []
  }
  var rev = []
  var cur = dst
  var steps = 0
  while cur != -1 and steps <= n {
    rev.push(cur)
    if cur == src {
      break
    }
    cur = prevArr[cur]
    steps += 1
  }
  if len(rev) == 0 or rev[len(rev) - 1] != src {
    return []
  }
  rev.reverse()
  return rev
}

// Shortest path in unweighted graph using BFS. Returns vertex sequence or []. Time: O(V + E).
export fn shortestPathUnweighted(g: any, src: int, dst: int) -> array {
  var n = g.vertexCount()
  if src < 0 or src >= n or dst < 0 or dst >= n {
    throw "BoundsError: shortestPathUnweighted vertex out of bounds"
  }
  if src == dst {
    return [src]
  }
  var visited = []
  var prevArr = []
  var i = 0
  while i < n {
    visited.push(false)
    prevArr.push(-1)
    i += 1
  }
  var q = [src]
  visited[src] = true
  var head = 0
  while head < len(q) {
    var u = q[head]
    head += 1
    if u == dst {
      return reconstructPath(prevArr, src, dst)
    }
    var nbrs = g.neighbors(u)
    var k = 0
    var nLen = len(nbrs)
    while k < nLen {
      var v = nbrs[k].to
      if !visited[v] {
        visited[v] = true
        prevArr[v] = u
        q.push(v)
      }
      k += 1
    }
  }
  return []
}

// Dijkstra's Single-Source Shortest Paths (non-negative weights). Returns { dist, prev }. Time: O((V+E) log V).
export fn dijkstra(g: any, src: int) -> dict {
  var n = g.vertexCount()
  if src < 0 or src >= n {
    throw "BoundsError: dijkstra source vertex out of bounds"
  }
  var dist = []
  var prevArr = []
  var settled = []
  var i = 0
  while i < n {
    dist.push(GRAPH_INF)
    prevArr.push(-1)
    settled.push(false)
    i += 1
  }
  dist[src] = 0
  // Binary min-heap of [distance, vertex]
  var pq = [[0, src]]
  while len(pq) > 0 {
    var bestItem = pq[0]
    var tailItem = pq.pop()
    if len(pq) > 0 {
      pq[0] = tailItem
      var idx = 0
      var pLen = len(pq)
      while true {
        var l = idx * 2 + 1
        var r = idx * 2 + 2
        var sm = idx
        if l < pLen and pq[l][0] < pq[sm][0] {
          sm = l
        }
        if r < pLen and pq[r][0] < pq[sm][0] {
          sm = r
        }
        if sm == idx {
          break
        }
        var tSwap = pq[idx]
        pq[idx] = pq[sm]
        pq[sm] = tSwap
        idx = sm
      }
    }
    var d = bestItem[0]
    var u = bestItem[1]
    if settled[u] or d > dist[u] {
      continue
    }
    settled[u] = true
    var nbrs = g.neighbors(u)
    var k = 0
    var nLen = len(nbrs)
    while k < nLen {
      var edge = nbrs[k]
      var v = edge.to
      var w = edge.weight
      if w < 0 {
        throw "ValueError: Dijkstra does not support negative edge weights; use bellmanFord"
      }
      if dist[u] + w < dist[v] {
        dist[v] = dist[u] + w
        prevArr[v] = u
        pq.push([dist[v], v])
        var upIdx = len(pq) - 1
        while upIdx > 0 {
          var parIdx = floor((upIdx - 1) / 2)
          if pq[upIdx][0] < pq[parIdx][0] {
            var uSwap = pq[upIdx]
            pq[upIdx] = pq[parIdx]
            pq[parIdx] = uSwap
            upIdx = parIdx
          } else {
            break
          }
        }
      }
      k += 1
    }
  }
  return { dist: dist, prev: prevArr }
}

// Bellman-Ford Single-Source Shortest Paths with negative cycle detection. Time: O(V * E).
export fn bellmanFord(g: any, src: int) -> dict {
  var n = g.vertexCount()
  if src < 0 or src >= n {
    throw "BoundsError: bellmanFord source vertex out of bounds"
  }
  var dist = []
  var prevArr = []
  var i = 0
  while i < n {
    dist.push(GRAPH_INF)
    prevArr.push(-1)
    i += 1
  }
  dist[src] = 0
  var dir = g.directed()
  var rawEdges = g.getEdges()
  var relaxEdges = []
  var rIdx = 0
  while rIdx < len(rawEdges) {
    var re = rawEdges[rIdx]
    relaxEdges.push([re[0], re[1], re[2]])
    if !dir and re[0] != re[1] {
      relaxEdges.push([re[1], re[0], re[2]])
    }
    rIdx += 1
  }
  var eLen = len(relaxEdges)
  var iter = 0
  while iter < n - 1 {
    var changed = false
    var j = 0
    while j < eLen {
      var e = relaxEdges[j]
      var u = e[0]
      var v = e[1]
      var w = e[2]
      if dist[u] < GRAPH_INF and dist[u] + w < dist[v] {
        dist[v] = dist[u] + w
        prevArr[v] = u
        changed = true
      }
      j += 1
    }
    if !changed {
      break
    }
    iter += 1
  }
  var hasNegativeCycle = false
  var cIdx = 0
  while cIdx < eLen {
    var ce = relaxEdges[cIdx]
    if dist[ce[0]] < GRAPH_INF and dist[ce[0]] + ce[2] < dist[ce[1]] {
      hasNegativeCycle = true
      break
    }
    cIdx += 1
  }
  return { hasNegativeCycle: hasNegativeCycle, dist: dist, prev: prevArr }
}

// Floyd-Warshall All-Pairs Shortest Paths. Time: O(V^3), Space: O(V^2).
export fn floydWarshall(numVertices: int, edges: array, directed: bool = true) -> dict {
  var dist = []
  var i = 0
  while i < numVertices {
    var rowArr = []
    var j = 0
    while j < numVertices {
      rowArr.push(i == j ? 0 : GRAPH_INF)
      j += 1
    }
    dist.push(rowArr)
    i += 1
  }
  var eIdx = 0
  var eLen = len(edges)
  while eIdx < eLen {
    var e = edges[eIdx]
    var u = e[0]
    var v = e[1]
    var w = e[2]
    if w < dist[u][v] {
      dist[u][v] = w
    }
    if !directed and w < dist[v][u] {
      dist[v][u] = w
    }
    eIdx += 1
  }
  var k = 0
  while k < numVertices {
    i = 0
    while i < numVertices {
      if dist[i][k] < GRAPH_INF {
        var j = 0
        while j < numVertices {
          if dist[k][j] < GRAPH_INF and dist[i][k] + dist[k][j] < dist[i][j] {
            dist[i][j] = dist[i][k] + dist[k][j]
          }
          j += 1
        }
      }
      i += 1
    }
    k += 1
  }
  var hasNegativeCycle = false
  var d = 0
  while d < numVertices {
    if dist[d][d] < 0 {
      hasNegativeCycle = true
      break
    }
    d += 1
  }
  return { hasNegativeCycle: hasNegativeCycle, dist: dist }
}

// Kahn's Topological Sort returning { order, hasCycle }. Time: O(V + E).
export fn kahnTopologicalSort(g: any) -> dict {
  if !g.directed() {
    throw "GraphError: Topological sort requires a directed graph"
  }
  var n = g.vertexCount()
  var indeg = []
  var i = 0
  while i < n {
    indeg.push(0)
    i += 1
  }
  var u = 0
  while u < n {
    var nbrs = g.neighbors(u)
    var k = 0
    var nLen = len(nbrs)
    while k < nLen {
      var v = nbrs[k].to
      indeg[v] = indeg[v] + 1
      k += 1
    }
    u += 1
  }
  var q = []
  i = 0
  while i < n {
    if indeg[i] == 0 {
      q.push(i)
    }
    i += 1
  }
  var order = []
  var head = 0
  while head < len(q) {
    var cur = q[head]
    head += 1
    order.push(cur)
    var nbrs = g.neighbors(cur)
    var k = 0
    var nLen = len(nbrs)
    while k < nLen {
      var nxt = nbrs[k].to
      indeg[nxt] = indeg[nxt] - 1
      if indeg[nxt] == 0 {
        q.push(nxt)
      }
      k += 1
    }
  }
  return { order: order, hasCycle: len(order) != n }
}

// Topological sort returning ordering array or throwing on cycle. Time: O(V + E).
export fn topologicalSort(g: any) -> array {
  var res = kahnTopologicalSort(g)
  if res.hasCycle {
    throw "GraphError: Cycle detected during topologicalSort"
  }
  return res.order
}

// Cycle detection for both directed (3-color DFS) and undirected (parent-tracked DFS) graphs. Time: O(V + E).
export fn hasCycle(g: any) -> bool {
  var n = g.vertexCount()
  if g.directed() {
    // 0 = unvisited, 1 = visiting, 2 = visited
    var color = []
    var i = 0
    while i < n {
      color.push(0)
      i += 1
    }
    var st = []
    var s = 0
    while s < n {
      if color[s] == 0 {
        st.push([s, 0])
        color[s] = 1
        while len(st) > 0 {
          var frame = st[len(st) - 1]
          var u = frame[0]
          var idx = frame[1]
          var nbrs = g.neighbors(u)
          if idx < len(nbrs) {
            frame[1] = idx + 1
            var v = nbrs[idx].to
            if color[v] == 1 {
              return true
            }
            if color[v] == 0 {
              color[v] = 1
              st.push([v, 0])
            }
          } else {
            color[u] = 2
            st.pop()
          }
        }
      }
      s += 1
    }
    return false
  }
  var visited = []
  var j = 0
  while j < n {
    visited.push(false)
    j += 1
  }
  var stU = []
  var stPar = []
  var root = 0
  while root < n {
    if !visited[root] {
      visited[root] = true
      stU.push(root)
      stPar.push(-1)
      while len(stU) > 0 {
        var u = stU.pop()
        var parV = stPar.pop()
        var nbrs = g.neighbors(u)
        var k = 0
        var nLen = len(nbrs)
        while k < nLen {
          var v = nbrs[k].to
          if !visited[v] {
            visited[v] = true
            stU.push(v)
            stPar.push(u)
          } elif v != parV {
            return true
          }
          k += 1
        }
      }
    }
    root += 1
  }
  return false
}

// Bipartite graph check via 2-coloring BFS. Time: O(V + E).
export fn isBipartite(g: any) -> bool {
  var n = g.vertexCount()
  var side = []
  var i = 0
  while i < n {
    side.push(-1)
    i += 1
  }
  var start = 0
  while start < n {
    if side[start] == -1 {
      side[start] = 0
      var q = [start]
      var head = 0
      while head < len(q) {
        var u = q[head]
        head += 1
        var nbrs = g.neighbors(u)
        var k = 0
        var nLen = len(nbrs)
        while k < nLen {
          var v = nbrs[k].to
          if side[v] == -1 {
            side[v] = 1 - side[u]
            q.push(v)
          } elif side[v] == side[u] {
            return false
          }
          k += 1
        }
      }
    }
    start += 1
  }
  return true
}

// Connected components of an undirected graph. Time: O(V + E).
export fn connectedComponents(g: any) -> array {
  var n = g.vertexCount()
  var visited = []
  var i = 0
  while i < n {
    visited.push(false)
    i += 1
  }
  var comps = []
  var start = 0
  while start < n {
    if !visited[start] {
      var comp = []
      var q = [start]
      visited[start] = true
      var head = 0
      while head < len(q) {
        var u = q[head]
        head += 1
        comp.push(u)
        var nbrs = g.neighbors(u)
        var k = 0
        var nLen = len(nbrs)
        while k < nLen {
          var v = nbrs[k].to
          if !visited[v] {
            visited[v] = true
            q.push(v)
          }
          k += 1
        }
      }
      comps.push(comp)
    }
    start += 1
  }
  return comps
}

// Kruskal's Minimum Spanning Tree using DisjointSet. Time: O(E log E).
export fn kruskalMST(numVertices: int, edges: array) -> dict {
  var sortedEdges = edges.clone()
  sortedEdges.sort((a, b) => a[2] - b[2])
  var dsu = new DisjointSet(numVertices)
  var mstEdges = []
  var totalWeight = 0
  var i = 0
  var eLen = len(sortedEdges)
  while i < eLen {
    var e = sortedEdges[i]
    var u = e[0]
    var v = e[1]
    var w = e[2]
    if dsu.union(u, v) {
      mstEdges.push([u, v, w])
      totalWeight = totalWeight + w
    }
    i += 1
  }
  return { totalWeight: totalWeight, edges: mstEdges }
}

// Prim's Minimum Spanning Tree from start vertex. Time: O((V + E) log V).
export fn primMST(g: any, start: int = 0) -> dict {
  var n = g.vertexCount()
  if n == 0 {
    return { totalWeight: 0, edges: [] }
  }
  if start < 0 or start >= n {
    throw "BoundsError: primMST start vertex out of bounds"
  }
  var inMst = []
  var i = 0
  while i < n {
    inMst.push(false)
    i += 1
  }
  var mstEdges = []
  var totalWeight = 0
  inMst[start] = true
  // Heap elements: [weight, from, to]
  var pq = []
  var pushEdge = (w, fromV, toV) => {
    pq.push([w, fromV, toV])
    var idx = len(pq) - 1
    while idx > 0 {
      var parIdx = floor((idx - 1) / 2)
      if pq[idx][0] < pq[parIdx][0] {
        var tmp = pq[idx]
        pq[idx] = pq[parIdx]
        pq[parIdx] = tmp
        idx = parIdx
      } else {
        break
      }
    }
  }
  var initNbrs = g.neighbors(start)
  var k = 0
  while k < len(initNbrs) {
    pushEdge(initNbrs[k].weight, start, initNbrs[k].to)
    k += 1
  }
  while len(pq) > 0 {
    var best = pq[0]
    var last = pq.pop()
    if len(pq) > 0 {
      pq[0] = last
      var idx = 0
      var pLen = len(pq)
      while true {
        var l = idx * 2 + 1
        var r = idx * 2 + 2
        var sm = idx
        if l < pLen and pq[l][0] < pq[sm][0] {
          sm = l
        }
        if r < pLen and pq[r][0] < pq[sm][0] {
          sm = r
        }
        if sm == idx {
          break
        }
        var tSwap = pq[idx]
        pq[idx] = pq[sm]
        pq[sm] = tSwap
        idx = sm
      }
    }
    var w = best[0]
    var fromV = best[1]
    var toV = best[2]
    if inMst[toV] {
      continue
    }
    inMst[toV] = true
    totalWeight = totalWeight + w
    mstEdges.push([fromV, toV, w])
    var nextNbrs = g.neighbors(toV)
    var m = 0
    while m < len(nextNbrs) {
      var nx = nextNbrs[m]
      if !inMst[nx.to] {
        pushEdge(nx.weight, toV, nx.to)
      }
      m += 1
    }
  }
  return { totalWeight: totalWeight, edges: mstEdges }
}

// Tarjan's Strongly Connected Components for directed graphs. Time: O(V + E).
export fn tarjanSCC(g: any) -> array {
  var n = g.vertexCount()
  var disc = []
  var low = []
  var onStack = []
  var i = 0
  while i < n {
    disc.push(-1)
    low.push(0)
    onStack.push(false)
    i += 1
  }
  var timerState = [0]
  var st = []
  var sccs = []
  var visitScc = (u) => {
    disc[u] = timerState[0]
    low[u] = timerState[0]
    timerState[0] = timerState[0] + 1
    st.push(u)
    onStack[u] = true
    var nbrs = g.neighbors(u)
    var k = 0
    var nLen = len(nbrs)
    while k < nLen {
      var v = nbrs[k].to
      if disc[v] == -1 {
        visitScc(v)
        if low[v] < low[u] {
          low[u] = low[v]
        }
      } elif onStack[v] {
        if disc[v] < low[u] {
          low[u] = disc[v]
        }
      }
      k += 1
    }
    if low[u] == disc[u] {
      var comp = []
      while len(st) > 0 {
        var w = st.pop()
        onStack[w] = false
        comp.push(w)
        if w == u {
          break
        }
      }
      sccs.push(comp)
    }
  }
  var v = 0
  while v < n {
    if disc[v] == -1 {
      visitScc(v)
    }
    v += 1
  }
  return sccs
}

// Kosaraju's two-pass Strongly Connected Components for directed graphs. Time: O(V + E).
export fn kosarajuSCC(g: any) -> array {
  var n = g.vertexCount()
  var visited = []
  var revAdj = []
  var i = 0
  while i < n {
    visited.push(false)
    revAdj.push([])
    i += 1
  }
  var u = 0
  while u < n {
    var nbrs = g.neighbors(u)
    var k = 0
    while k < len(nbrs) {
      revAdj[nbrs[k].to].push(u)
      k += 1
    }
    u += 1
  }
  var orderStack = []
  var passOne = (node) => {
    if visited[node] {
      return
    }
    visited[node] = true
    var nbrs = g.neighbors(node)
    var k = 0
    while k < len(nbrs) {
      var nx = nbrs[k].to
      if !visited[nx] {
        passOne(nx)
      }
      k += 1
    }
    orderStack.push(node)
  }
  u = 0
  while u < n {
    if !visited[u] {
      passOne(u)
    }
    u += 1
  }
  i = 0
  while i < n {
    visited[i] = false
    i += 1
  }
  var gatherComp = (node, comp) => {
    visited[node] = true
    comp.push(node)
    var rNbrs = revAdj[node]
    var k = 0
    while k < len(rNbrs) {
      var prevV = rNbrs[k]
      if !visited[prevV] {
        gatherComp(prevV, comp)
      }
      k += 1
    }
  }
  var sccs = []
  var idx = len(orderStack) - 1
  while idx >= 0 {
    var root = orderStack[idx]
    if !visited[root] {
      var comp = []
      gatherComp(root, comp)
      sccs.push(comp)
    }
    idx -= 1
  }
  return sccs
}

// Edmonds-Karp Maximum Flow using BFS augmenting paths with indexed residual edges. Time: O(V * E^2).
export fn edmondsKarp(g: any, source: int, sink: int) -> dict {
  var n = g.vertexCount()
  if source < 0 or source >= n or sink < 0 or sink >= n {
    throw "BoundsError: edmondsKarp source/sink vertex out of bounds"
  }
  if source == sink {
    return { maxFlow: 0 }
  }
  var residual = []
  var i = 0
  while i < n {
    residual.push([])
    i += 1
  }
  var u = 0
  while u < n {
    var nbrs = g.neighbors(u)
    var k = 0
    while k < len(nbrs) {
      var v = nbrs[k].to
      var cap = nbrs[k].weight
      if cap < 0 {
        throw "ValueError: edmondsKarp capacities must be non-negative"
      }
      if cap > 0 {
        var fwdIdx = len(residual[u])
        var revIdx = len(residual[v])
        if u == v {
          revIdx = fwdIdx + 1
        }
        residual[u].push({ to: v, rev: revIdx, cap: cap })
        residual[v].push({ to: u, rev: fwdIdx, cap: 0 })
      }
      k += 1
    }
    u += 1
  }
  var maxFlow = 0
  while true {
    var parentV = []
    var parentEdge = []
    i = 0
    while i < n {
      parentV.push(-1)
      parentEdge.push(-1)
      i += 1
    }
    parentV[source] = source
    var q = [source]
    var head = 0
    var foundSink = false
    while head < len(q) and !foundSink {
      var cur = q[head]
      head += 1
      var edges = residual[cur]
      var k = 0
      while k < len(edges) {
        var e = edges[k]
        if parentV[e.to] == -1 and e.cap > 0 {
          parentV[e.to] = cur
          parentEdge[e.to] = k
          if e.to == sink {
            foundSink = true
            break
          }
          q.push(e.to)
        }
        k += 1
      }
    }
    if !foundSink {
      break
    }
    var bottleneck = GRAPH_INF
    var vCur = sink
    while vCur != source {
      var p = parentV[vCur]
      var eIdx = parentEdge[vCur]
      var avail = residual[p][eIdx].cap
      if avail < bottleneck {
        bottleneck = avail
      }
      vCur = p
    }
    vCur = sink
    while vCur != source {
      var p2 = parentV[vCur]
      var eIdx2 = parentEdge[vCur]
      var fwd = residual[p2][eIdx2]
      var rIdx = fwd.rev
      fwd.cap = fwd.cap - bottleneck
      residual[vCur][rIdx].cap = residual[vCur][rIdx].cap + bottleneck
      vCur = p2
    }
    maxFlow = maxFlow + bottleneck
  }
  return { maxFlow: maxFlow }
}

// Johnson's All-Pairs Shortest Paths for sparse weighted graphs (supports negative edges). Time: O(V * E log V).
export fn johnsonAllPairs(g: any) -> dict {
  var n = g.vertexCount()
  var aug = new Graph(n + 1, true)
  var u = 0
  while u < n {
    aug.addEdge(n, u, 0)
    var nbrs = g.neighbors(u)
    var k = 0
    while k < len(nbrs) {
      aug.addEdge(u, nbrs[k].to, nbrs[k].weight)
      k += 1
    }
    u += 1
  }
  var bf = bellmanFord(aug, n)
  if bf.hasNegativeCycle {
    return { hasNegativeCycle: true, dist: [] }
  }
  var h = bf.dist
  var reweighted = new Graph(n, true)
  u = 0
  while u < n {
    var nbrs2 = g.neighbors(u)
    var k2 = 0
    while k2 < len(nbrs2) {
      var v2 = nbrs2[k2].to
      var wPrime = nbrs2[k2].weight + h[u] - h[v2]
      reweighted.addEdge(u, v2, wPrime)
      k2 += 1
    }
    u += 1
  }
  var distMat = []
  u = 0
  while u < n {
    var dj = dijkstra(reweighted, u)
    var row = []
    var v = 0
    while v < n {
      if dj.dist[v] >= GRAPH_INF {
        row.push(GRAPH_INF)
      } else {
        row.push(dj.dist[v] - h[u] + h[v])
      }
      v += 1
    }
    distMat.push(row)
    u += 1
  }
  return { hasNegativeCycle: false, dist: distMat }
}
`;
