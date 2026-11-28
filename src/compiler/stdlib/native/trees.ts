/**
 * Native PowerScript Standard Library: stdlib/trees
 * Trees, Heaps, Tries, Segment Tree, Fenwick Tree (BIT), and Disjoint Set (Union-Find).
 */
export const TREES_STDLIB_SOURCE = `
// stdlib/trees — MinHeap, MaxHeap, BinarySearchTree, AVLTree, Trie, SegmentTree, FenwickTree, DisjointSet

// Binary MinHeap. push/pop O(log n), peek O(1), fromArray O(n).
export class MinHeap {
  priv data: array

  init(initial: array = []) {
    self.data = []
    var n = len(initial)
    var i = 0
    while i < n {
      self.data.push(initial[i])
      i += 1
    }
    if n > 1 {
      var startIdx = floor((n - 2) / 2)
      while startIdx >= 0 {
        self.siftDown(startIdx)
        startIdx -= 1
      }
    }
  }

  static pub fn fromArray(items: array) -> any {
    return new MinHeap(items)
  }

  pub fn size() -> int {
    return len(self.data)
  }

  pub fn isEmpty() -> bool {
    return len(self.data) == 0
  }

  pub fn peek() -> any {
    return len(self.data) > 0 ? self.data[0] : null
  }

  pub fn push(val: any) -> int {
    self.data.push(val)
    var idx = len(self.data) - 1
    while idx > 0 {
      var parIdx = floor((idx - 1) / 2)
      if self.data[idx] < self.data[parIdx] {
        var tmp = self.data[idx]
        self.data[idx] = self.data[parIdx]
        self.data[parIdx] = tmp
        idx = parIdx
      } else {
        break
      }
    }
    return len(self.data)
  }

  pub fn pop() -> any {
    if len(self.data) == 0 {
      throw "EmptyHeapError: Cannot pop from empty MinHeap"
    }
    var topVal = self.data[0]
    var lastVal = self.data.pop()
    if len(self.data) > 0 {
      self.data[0] = lastVal
      self.siftDown(0)
    }
    return topVal
  }

  priv fn siftDown(startIdx: int) -> void {
    var n = len(self.data)
    var idx = startIdx
    while true {
      var l = idx * 2 + 1
      var r = idx * 2 + 2
      var smallest = idx
      if l < n and self.data[l] < self.data[smallest] {
        smallest = l
      }
      if r < n and self.data[r] < self.data[smallest] {
        smallest = r
      }
      if smallest == idx {
        break
      }
      var tmp = self.data[idx]
      self.data[idx] = self.data[smallest]
      self.data[smallest] = tmp
      idx = smallest
    }
  }

  pub fn toArray() -> array {
    return self.data.clone()
  }
}

// Binary MaxHeap. push/pop O(log n), peek O(1), fromArray O(n).
export class MaxHeap {
  priv data: array

  init(initial: array = []) {
    self.data = []
    var n = len(initial)
    var i = 0
    while i < n {
      self.data.push(initial[i])
      i += 1
    }
    if n > 1 {
      var startIdx = floor((n - 2) / 2)
      while startIdx >= 0 {
        self.siftDown(startIdx)
        startIdx -= 1
      }
    }
  }

  static pub fn fromArray(items: array) -> any {
    return new MaxHeap(items)
  }

  pub fn size() -> int {
    return len(self.data)
  }

  pub fn isEmpty() -> bool {
    return len(self.data) == 0
  }

  pub fn peek() -> any {
    return len(self.data) > 0 ? self.data[0] : null
  }

  pub fn push(val: any) -> int {
    self.data.push(val)
    var idx = len(self.data) - 1
    while idx > 0 {
      var parIdx = floor((idx - 1) / 2)
      if self.data[idx] > self.data[parIdx] {
        var tmp = self.data[idx]
        self.data[idx] = self.data[parIdx]
        self.data[parIdx] = tmp
        idx = parIdx
      } else {
        break
      }
    }
    return len(self.data)
  }

  pub fn pop() -> any {
    if len(self.data) == 0 {
      throw "EmptyHeapError: Cannot pop from empty MaxHeap"
    }
    var topVal = self.data[0]
    var lastVal = self.data.pop()
    if len(self.data) > 0 {
      self.data[0] = lastVal
      self.siftDown(0)
    }
    return topVal
  }

  priv fn siftDown(startIdx: int) -> void {
    var n = len(self.data)
    var idx = startIdx
    while true {
      var l = idx * 2 + 1
      var r = idx * 2 + 2
      var largest = idx
      if l < n and self.data[l] > self.data[largest] {
        largest = l
      }
      if r < n and self.data[r] > self.data[largest] {
        largest = r
      }
      if largest == idx {
        break
      }
      var tmp = self.data[idx]
      self.data[idx] = self.data[largest]
      self.data[largest] = tmp
      idx = largest
    }
  }

  pub fn toArray() -> array {
    return self.data.clone()
  }
}

// Binary Search Tree with standard traversals and invariant checker
export class BinarySearchTree {
  priv rootNode: any
  priv count: int

  init() {
    self.rootNode = null
    self.count = 0
  }

  pub fn size() -> int {
    return self.count
  }

  pub fn isEmpty() -> bool {
    return self.count == 0
  }

  pub fn insert(val: any) -> bool {
    if self.rootNode == null {
      self.rootNode = { val: val, leftChild: null, rightChild: null }
      self.count += 1
      return true
    }
    var cur = self.rootNode
    while true {
      if val == cur.val {
        return false
      }
      if val < cur.val {
        if cur.leftChild == null {
          cur.leftChild = { val: val, leftChild: null, rightChild: null }
          self.count += 1
          return true
        }
        cur = cur.leftChild
      } else {
        if cur.rightChild == null {
          cur.rightChild = { val: val, leftChild: null, rightChild: null }
          self.count += 1
          return true
        }
        cur = cur.rightChild
      }
    }
    return false
  }

  pub fn contains(val: any) -> bool {
    var cur = self.rootNode
    while cur != null {
      if val == cur.val {
        return true
      }
      if val < cur.val {
        cur = cur.leftChild
      } else {
        cur = cur.rightChild
      }
    }
    return false
  }

  pub fn min() -> any {
    if self.rootNode == null {
      return null
    }
    var cur = self.rootNode
    while cur.leftChild != null {
      cur = cur.leftChild
    }
    return cur.val
  }

  pub fn max() -> any {
    if self.rootNode == null {
      return null
    }
    var cur = self.rootNode
    while cur.rightChild != null {
      cur = cur.rightChild
    }
    return cur.val
  }

  priv fn removeNode(node: any, val: any, stateBox: array) -> any {
    if node == null {
      return null
    }
    if val < node.val {
      node.leftChild = self.removeNode(node.leftChild, val, stateBox)
      return node
    }
    if val > node.val {
      node.rightChild = self.removeNode(node.rightChild, val, stateBox)
      return node
    }
    stateBox[0] = true
    if node.leftChild == null {
      return node.rightChild
    }
    if node.rightChild == null {
      return node.leftChild
    }
    var succ = node.rightChild
    while succ.leftChild != null {
      succ = succ.leftChild
    }
    node.val = succ.val
    var dummy = [false]
    node.rightChild = self.removeNode(node.rightChild, succ.val, dummy)
    return node
  }

  pub fn remove(val: any) -> bool {
    var removedBox = [false]
    self.rootNode = self.removeNode(self.rootNode, val, removedBox)
    if removedBox[0] {
      self.count -= 1
      return true
    }
    return false
  }

  priv fn walkInorder(node: any, out: array) -> void {
    if node == null {
      return
    }
    self.walkInorder(node.leftChild, out)
    out.push(node.val)
    self.walkInorder(node.rightChild, out)
  }

  priv fn walkPreorder(node: any, out: array) -> void {
    if node == null {
      return
    }
    out.push(node.val)
    self.walkPreorder(node.leftChild, out)
    self.walkPreorder(node.rightChild, out)
  }

  priv fn walkPostorder(node: any, out: array) -> void {
    if node == null {
      return
    }
    self.walkPostorder(node.leftChild, out)
    self.walkPostorder(node.rightChild, out)
    out.push(node.val)
  }

  pub fn inorder() -> array {
    var out = []
    self.walkInorder(self.rootNode, out)
    return out
  }

  pub fn preorder() -> array {
    var out = []
    self.walkPreorder(self.rootNode, out)
    return out
  }

  pub fn postorder() -> array {
    var out = []
    self.walkPostorder(self.rootNode, out)
    return out
  }

  pub fn levelOrder() -> array {
    if self.rootNode == null {
      return []
    }
    var out = []
    var q = [self.rootNode]
    var head = 0
    while head < len(q) {
      var cur = q[head]
      head += 1
      out.push(cur.val)
      if cur.leftChild != null {
        q.push(cur.leftChild)
      }
      if cur.rightChild != null {
        q.push(cur.rightChild)
      }
    }
    return out
  }

  priv fn calcHeight(node: any) -> int {
    if node == null {
      return 0
    }
    var lh = self.calcHeight(node.leftChild)
    var rh = self.calcHeight(node.rightChild)
    return 1 + (lh > rh ? lh : rh)
  }

  pub fn height() -> int {
    return self.calcHeight(self.rootNode)
  }

  pub fn isValidBST() -> bool {
    var vals = self.inorder()
    var i = 1
    var n = len(vals)
    while i < n {
      if vals[i - 1] >= vals[i] {
        return false
      }
      i += 1
    }
    return true
  }
}

// Self-balancing AVL Tree with LL, RR, LR, RL rotations. O(log n) worst-case insert/search/delete.
export class AVLTree {
  priv rootNode: any
  priv count: int

  init() {
    self.rootNode = null
    self.count = 0
  }

  priv fn nodeH(node: any) -> int {
    return node == null ? 0 : node.h
  }

  priv fn updateH(node: any) -> void {
    var lh = self.nodeH(node.leftChild)
    var rh = self.nodeH(node.rightChild)
    node.h = 1 + (lh > rh ? lh : rh)
  }

  priv fn balanceFactor(node: any) -> int {
    return node == null ? 0 : self.nodeH(node.leftChild) - self.nodeH(node.rightChild)
  }

  priv fn rotateRight(y: any) -> any {
    var x = y.leftChild
    var t2 = x.rightChild
    x.rightChild = y
    y.leftChild = t2
    self.updateH(y)
    self.updateH(x)
    return x
  }

  priv fn rotateLeft(x: any) -> any {
    var y = x.rightChild
    var t2 = y.leftChild
    y.leftChild = x
    x.rightChild = t2
    self.updateH(x)
    self.updateH(y)
    return y
  }

  priv fn rebalance(node: any) -> any {
    self.updateH(node)
    var bf = self.balanceFactor(node)
    if bf > 1 {
      if self.balanceFactor(node.leftChild) < 0 {
        node.leftChild = self.rotateLeft(node.leftChild)
      }
      return self.rotateRight(node)
    }
    if bf < -1 {
      if self.balanceFactor(node.rightChild) > 0 {
        node.rightChild = self.rotateRight(node.rightChild)
      }
      return self.rotateLeft(node)
    }
    return node
  }

  priv fn insertRec(node: any, val: any, addedBox: array) -> any {
    if node == null {
      addedBox[0] = true
      return { val: val, leftChild: null, rightChild: null, h: 1 }
    }
    if val < node.val {
      node.leftChild = self.insertRec(node.leftChild, val, addedBox)
    } elif val > node.val {
      node.rightChild = self.insertRec(node.rightChild, val, addedBox)
    } else {
      return node
    }
    return self.rebalance(node)
  }

  priv fn removeRec(node: any, val: any, removedBox: array) -> any {
    if node == null {
      return null
    }
    if val < node.val {
      node.leftChild = self.removeRec(node.leftChild, val, removedBox)
    } elif val > node.val {
      node.rightChild = self.removeRec(node.rightChild, val, removedBox)
    } else {
      removedBox[0] = true
      if node.leftChild == null {
        return node.rightChild
      }
      if node.rightChild == null {
        return node.leftChild
      }
      var succ = node.rightChild
      while succ.leftChild != null {
        succ = succ.leftChild
      }
      node.val = succ.val
      var dummy = [false]
      node.rightChild = self.removeRec(node.rightChild, succ.val, dummy)
    }
    return self.rebalance(node)
  }

  pub fn insert(val: any) -> bool {
    var addedBox = [false]
    self.rootNode = self.insertRec(self.rootNode, val, addedBox)
    if addedBox[0] {
      self.count += 1
      return true
    }
    return false
  }

  pub fn remove(val: any) -> bool {
    var removedBox = [false]
    self.rootNode = self.removeRec(self.rootNode, val, removedBox)
    if removedBox[0] {
      self.count -= 1
      return true
    }
    return false
  }

  pub fn contains(val: any) -> bool {
    var cur = self.rootNode
    while cur != null {
      if val == cur.val {
        return true
      }
      if val < cur.val {
        cur = cur.leftChild
      } else {
        cur = cur.rightChild
      }
    }
    return false
  }

  pub fn size() -> int {
    return self.count
  }

  pub fn height() -> int {
    return self.nodeH(self.rootNode)
  }

  priv fn checkBal(node: any) -> bool {
    if node == null {
      return true
    }
    var bf = self.balanceFactor(node)
    if bf < -1 or bf > 1 {
      return false
    }
    return self.checkBal(node.leftChild) and self.checkBal(node.rightChild)
  }

  pub fn isBalanced() -> bool {
    return self.checkBal(self.rootNode)
  }

  priv fn walkIn(node: any, out: array) -> void {
    if node == null {
      return
    }
    self.walkIn(node.leftChild, out)
    out.push(node.val)
    self.walkIn(node.rightChild, out)
  }

  pub fn inorder() -> array {
    var out = []
    self.walkIn(self.rootNode, out)
    return out
  }
}

// Prefix Tree (Trie) supporting insert, search, prefix count, removal, and autocomplete
export class Trie {
  priv rootNode: any
  priv wordCount: int

  init() {
    self.rootNode = { children: {}, isEnd: false, passCount: 0 }
    self.wordCount = 0
  }

  pub fn size() -> int {
    return self.wordCount
  }

  pub fn insert(word: str) -> bool {
    if self.search(word) {
      return false
    }
    var cur = self.rootNode
    cur.passCount = cur.passCount + 1
    var n = len(word)
    var i = 0
    while i < n {
      var ch = word[i]
      if !cur.children.has(ch) {
        cur.children.set(ch, { children: {}, isEnd: false, passCount: 0 })
      }
      cur = cur.children.get(ch)
      cur.passCount = cur.passCount + 1
      i += 1
    }
    cur.isEnd = true
    self.wordCount += 1
    return true
  }

  priv fn findNode(prefix: str) -> any {
    var cur = self.rootNode
    var n = len(prefix)
    var i = 0
    while i < n {
      var ch = prefix[i]
      if !cur.children.has(ch) {
        return null
      }
      cur = cur.children.get(ch)
      i += 1
    }
    return cur
  }

  pub fn search(word: str) -> bool {
    var node = self.findNode(word)
    return node != null and node.isEnd == true
  }

  pub fn startsWith(prefix: str) -> bool {
    return self.findNode(prefix) != null
  }

  pub fn countPrefix(prefix: str) -> int {
    var node = self.findNode(prefix)
    return node == null ? 0 : node.passCount
  }

  priv fn collectWords(node: any, current: str, limit: int, out: array) -> void {
    if len(out) >= limit {
      return
    }
    if node.isEnd {
      out.push(current)
    }
    var chKeys = node.children.keys()
    chKeys.sort()
    var i = 0
    var n = len(chKeys)
    while i < n and len(out) < limit {
      var ch = chKeys[i]
      self.collectWords(node.children.get(ch), current + ch, limit, out)
      i += 1
    }
  }

  pub fn autocomplete(prefix: str, limit: int = 20) -> array {
    var startNode = self.findNode(prefix)
    if startNode == null or limit <= 0 {
      return []
    }
    var out = []
    self.collectWords(startNode, prefix, limit, out)
    return out
  }

  pub fn remove(word: str) -> bool {
    if !self.search(word) {
      return false
    }
    var cur = self.rootNode
    cur.passCount = cur.passCount - 1
    var n = len(word)
    var i = 0
    while i < n {
      var ch = word[i]
      var child = cur.children.get(ch)
      child.passCount = child.passCount - 1
      if child.passCount <= 0 {
        cur.children.delete(ch)
        self.wordCount -= 1
        return true
      }
      cur = child
      i += 1
    }
    cur.isEnd = false
    self.wordCount -= 1
    return true
  }
}

// Segment Tree supporting "sum", "min", and "max" range queries + point updates in O(log n).
export class SegmentTree {
  priv tree: array
  priv n: int
  priv mode: str

  init(arr: array, mode: str = "sum") {
    self.n = len(arr)
    self.mode = mode
    self.tree = []
    var total = self.n > 0 ? self.n * 4 : 4
    var i = 0
    while i < total {
      self.tree.push(0)
      i += 1
    }
    if self.n > 0 {
      self.build(arr, 1, 0, self.n - 1)
    }
  }

  priv fn combine(a: number, b: number) -> number {
    if self.mode == "min" {
      return a < b ? a : b
    }
    if self.mode == "max" {
      return a > b ? a : b
    }
    return a + b
  }

  priv fn build(arr: array, nodeIdx: int, l: int, r: int) -> void {
    if l == r {
      self.tree[nodeIdx] = arr[l]
      return
    }
    var mid = floor((l + r) / 2)
    self.build(arr, nodeIdx * 2, l, mid)
    self.build(arr, nodeIdx * 2 + 1, mid + 1, r)
    self.tree[nodeIdx] = self.combine(self.tree[nodeIdx * 2], self.tree[nodeIdx * 2 + 1])
  }

  priv fn updateRec(nodeIdx: int, l: int, r: int, targetIdx: int, val: number) -> void {
    if l == r {
      self.tree[nodeIdx] = val
      return
    }
    var mid = floor((l + r) / 2)
    if targetIdx <= mid {
      self.updateRec(nodeIdx * 2, l, mid, targetIdx, val)
    } else {
      self.updateRec(nodeIdx * 2 + 1, mid + 1, r, targetIdx, val)
    }
    self.tree[nodeIdx] = self.combine(self.tree[nodeIdx * 2], self.tree[nodeIdx * 2 + 1])
  }

  pub fn update(idx: int, val: number) -> void {
    if idx < 0 or idx >= self.n {
      throw "BoundsError: SegmentTree update index out of bounds"
    }
    self.updateRec(1, 0, self.n - 1, idx, val)
  }

  priv fn queryRec(nodeIdx: int, l: int, r: int, ql: int, qr: int) -> number {
    if ql <= l and r <= qr {
      return self.tree[nodeIdx]
    }
    var mid = floor((l + r) / 2)
    if qr <= mid {
      return self.queryRec(nodeIdx * 2, l, mid, ql, qr)
    }
    if ql > mid {
      return self.queryRec(nodeIdx * 2 + 1, mid + 1, r, ql, qr)
    }
    var leftVal = self.queryRec(nodeIdx * 2, l, mid, ql, qr)
    var rightVal = self.queryRec(nodeIdx * 2 + 1, mid + 1, r, ql, qr)
    return self.combine(leftVal, rightVal)
  }

  pub fn query(leftIdx: int, rightIdx: int) -> number {
    if self.n == 0 or leftIdx < 0 or rightIdx >= self.n or leftIdx > rightIdx {
      throw "BoundsError: Invalid SegmentTree query range"
    }
    return self.queryRec(1, 0, self.n - 1, leftIdx, rightIdx)
  }
}

fn bitLsb(x: int) -> int {
  var p = 1
  while x % (p * 2) == 0 {
    p = p * 2
  }
  return p
}

// Fenwick Tree (Binary Indexed Tree) for O(log n) point updates & prefix/range sums.
export class FenwickTree {
  priv bit: array
  priv n: int

  init(sizeVal: int) {
    if sizeVal < 0 {
      throw "ValueError: FenwickTree size must be non-negative"
    }
    self.n = sizeVal
    self.bit = []
    var i = 0
    while i <= sizeVal {
      self.bit.push(0)
      i += 1
    }
  }

  static pub fn fromArray(arr: array) -> any {
    var ft = new FenwickTree(len(arr))
    var i = 0
    var n = len(arr)
    while i < n {
      ft.add(i, arr[i])
      i += 1
    }
    return ft
  }

  pub fn add(idx0: int, delta: number) -> void {
    if idx0 < 0 or idx0 >= self.n {
      throw "BoundsError: FenwickTree index out of bounds"
    }
    var idx = idx0 + 1
    while idx <= self.n {
      self.bit[idx] = self.bit[idx] + delta
      idx = idx + bitLsb(idx)
    }
  }

  pub fn prefixSum(idx0: int) -> number {
    if idx0 < 0 {
      return 0
    }
    var clamped = idx0 >= self.n ? self.n - 1 : idx0
    var idx = clamped + 1
    var total = 0
    while idx > 0 {
      total = total + self.bit[idx]
      idx = idx - bitLsb(idx)
    }
    return total
  }

  pub fn rangeSum(leftIdx: int, rightIdx: int) -> number {
    if leftIdx > rightIdx or rightIdx < 0 or leftIdx >= self.n {
      return 0
    }
    var rSum = self.prefixSum(rightIdx)
    var lSum = leftIdx > 0 ? self.prefixSum(leftIdx - 1) : 0
    return rSum - lSum
  }
}

// Disjoint Set (Union-Find) with iterative path compression & union by size/rank.
export class DisjointSet {
  priv par: array
  priv rnk: array
  priv sz: array
  priv components: int
  priv n: int

  init(numItems: int) {
    if numItems < 0 {
      throw "ValueError: DisjointSet size must be non-negative"
    }
    self.n = numItems
    self.components = numItems
    self.par = []
    self.rnk = []
    self.sz = []
    var i = 0
    while i < numItems {
      self.par.push(i)
      self.rnk.push(0)
      self.sz.push(1)
      i += 1
    }
  }

  pub fn find(x: int) -> int {
    if x < 0 or x >= self.n {
      throw "BoundsError: DisjointSet element out of bounds"
    }
    var root = x
    while self.par[root] != root {
      root = self.par[root]
    }
    var cur = x
    while cur != root {
      var nxt = self.par[cur]
      self.par[cur] = root
      cur = nxt
    }
    return root
  }

  pub fn union(a: int, b: int) -> bool {
    var ra = self.find(a)
    var rb = self.find(b)
    if ra == rb {
      return false
    }
    if self.rnk[ra] < self.rnk[rb] {
      var tmp = ra
      ra = rb
      rb = tmp
    }
    self.par[rb] = ra
    self.sz[ra] = self.sz[ra] + self.sz[rb]
    if self.rnk[ra] == self.rnk[rb] {
      self.rnk[ra] = self.rnk[ra] + 1
    }
    self.components -= 1
    return true
  }

  pub fn connected(a: int, b: int) -> bool {
    return self.find(a) == self.find(b)
  }

  pub fn componentCount() -> int {
    return self.components
  }

  pub fn componentSize(x: int) -> int {
    return self.sz[self.find(x)]
  }
}
`;
