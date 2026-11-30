/**
 * Native PowerScript Standard Library: stdlib/collections
 * Core abstract data types & collections in native PowerScript:
 * Deque, LinkedList, HashMap, HashSet, PriorityQueue, LRUCache.
 */
export const COLLECTIONS_STDLIB_SOURCE = `
// stdlib/collections — Stacks, Queues, Deques, LinkedLists, HashMaps, Sets, PriorityQueues, LRUCache

fn defaultCmp(a: any, b: any) -> int {
  if a == b {
    return 0
  }
  if a < b {
    return -1
  }
  return 1
}

fn hashAnyKey(rawKey: any) -> int {
  var s = toStr(rawKey)
  var n = len(s)
  var h = 2166136261
  var i = 0
  while i < n {
    var code = ord(s[i])
    h = ((h * 33) + code) % 2147483647
    i += 1
  }
  if h < 0 {
    h = -h
  }
  return h
}

// Dual-stack amortized O(1) Double-Ended Queue (Deque)
export class Deque {
  priv frontStack: array
  priv backStack: array

  init(initial: array = []) {
    self.frontStack = []
    self.backStack = []
    var i = 0
    var n = len(initial)
    while i < n {
      self.backStack.push(initial[i])
      i += 1
    }
  }

  priv fn rebalanceFront() -> void {
    if len(self.frontStack) == 0 {
      while len(self.backStack) > 0 {
        self.frontStack.push(self.backStack.pop())
      }
    }
  }

  priv fn rebalanceBack() -> void {
    if len(self.backStack) == 0 {
      while len(self.frontStack) > 0 {
        self.backStack.push(self.frontStack.pop())
      }
    }
  }

  pub fn pushFront(val: any) -> int {
    self.frontStack.push(val)
    return self.size()
  }

  pub fn pushBack(val: any) -> int {
    self.backStack.push(val)
    return self.size()
  }

  pub fn popFront() -> any {
    if self.isEmpty() {
      throw "EmptyCollectionError: Cannot popFront from empty Deque"
    }
    self.rebalanceFront()
    return self.frontStack.pop()
  }

  pub fn popBack() -> any {
    if self.isEmpty() {
      throw "EmptyCollectionError: Cannot popBack from empty Deque"
    }
    self.rebalanceBack()
    return self.backStack.pop()
  }

  pub fn peekFront() -> any {
    if self.isEmpty() {
      return null
    }
    self.rebalanceFront()
    return self.frontStack[len(self.frontStack) - 1]
  }

  pub fn peekBack() -> any {
    if self.isEmpty() {
      return null
    }
    self.rebalanceBack()
    return self.backStack[len(self.backStack) - 1]
  }

  pub fn isEmpty() -> bool {
    return len(self.frontStack) == 0 and len(self.backStack) == 0
  }

  pub fn size() -> int {
    return len(self.frontStack) + len(self.backStack)
  }

  pub fn clear() -> void {
    self.frontStack = []
    self.backStack = []
  }

  pub fn toArray() -> array {
    var out = []
    var i = len(self.frontStack) - 1
    while i >= 0 {
      out.push(self.frontStack[i])
      i -= 1
    }
    var j = 0
    var nB = len(self.backStack)
    while j < nB {
      out.push(self.backStack[j])
      j += 1
    }
    return out
  }
}

// Doubly-Linked List with O(1) ends, O(n) positional access/mutation
export class LinkedList {
  priv headNode: any
  priv tailNode: any
  priv count: int

  init(initial: array = []) {
    self.headNode = null
    self.tailNode = null
    self.count = 0
    var i = 0
    var n = len(initial)
    while i < n {
      self.pushBack(initial[i])
      i += 1
    }
  }

  pub fn size() -> int {
    return self.count
  }

  pub fn isEmpty() -> bool {
    return self.count == 0
  }

  pub fn pushFront(val: any) -> int {
    var node = { val: val, prevNode: null, nextNode: self.headNode }
    if self.headNode != null {
      self.headNode.prevNode = node
    } else {
      self.tailNode = node
    }
    self.headNode = node
    self.count += 1
    return self.count
  }

  pub fn pushBack(val: any) -> int {
    var node = { val: val, prevNode: self.tailNode, nextNode: null }
    if self.tailNode != null {
      self.tailNode.nextNode = node
    } else {
      self.headNode = node
    }
    self.tailNode = node
    self.count += 1
    return self.count
  }

  pub fn popFront() -> any {
    if self.headNode == null {
      throw "EmptyCollectionError: Cannot popFront from empty LinkedList"
    }
    var val = self.headNode.val
    self.headNode = self.headNode.nextNode
    if self.headNode != null {
      self.headNode.prevNode = null
    } else {
      self.tailNode = null
    }
    self.count -= 1
    return val
  }

  pub fn popBack() -> any {
    if self.tailNode == null {
      throw "EmptyCollectionError: Cannot popBack from empty LinkedList"
    }
    var val = self.tailNode.val
    self.tailNode = self.tailNode.prevNode
    if self.tailNode != null {
      self.tailNode.nextNode = null
    } else {
      self.headNode = null
    }
    self.count -= 1
    return val
  }

  pub fn peekFront() -> any {
    return self.headNode != null ? self.headNode.val : null
  }

  pub fn peekBack() -> any {
    return self.tailNode != null ? self.tailNode.val : null
  }

  priv fn nodeAt(idx: int) -> any {
    if idx < 0 or idx >= self.count {
      throw "BoundsError: LinkedList index out of bounds"
    }
    if idx < floor(self.count / 2) {
      var cur = self.headNode
      var i = 0
      while i < idx {
        cur = cur.nextNode
        i += 1
      }
      return cur
    }
    var curBack = self.tailNode
    var j = self.count - 1
    while j > idx {
      curBack = curBack.prevNode
      j -= 1
    }
    return curBack
  }

  pub fn getAt(idx: int) -> any {
    return self.nodeAt(idx).val
  }

  pub fn insertAt(idx: int, val: any) -> int {
    if idx < 0 or idx > self.count {
      throw "BoundsError: LinkedList insertAt index out of bounds"
    }
    if idx == 0 {
      return self.pushFront(val)
    }
    if idx == self.count {
      return self.pushBack(val)
    }
    var target = self.nodeAt(idx)
    var before = target.prevNode
    var node = { val: val, prevNode: before, nextNode: target }
    before.nextNode = node
    target.prevNode = node
    self.count += 1
    return self.count
  }

  pub fn removeAt(idx: int) -> any {
    if idx < 0 or idx >= self.count {
      throw "BoundsError: LinkedList removeAt index out of bounds"
    }
    if idx == 0 {
      return self.popFront()
    }
    if idx == self.count - 1 {
      return self.popBack()
    }
    var target = self.nodeAt(idx)
    var before = target.prevNode
    var after = target.nextNode
    before.nextNode = after
    after.prevNode = before
    self.count -= 1
    return target.val
  }

  pub fn indexOf(val: any) -> int {
    var cur = self.headNode
    var idx = 0
    while cur != null {
      if cur.val == val {
        return idx
      }
      cur = cur.nextNode
      idx += 1
    }
    return -1
  }

  pub fn contains(val: any) -> bool {
    return self.indexOf(val) != -1
  }

  pub fn reverse() -> void {
    var cur = self.headNode
    var oldHead = self.headNode
    self.headNode = self.tailNode
    self.tailNode = oldHead
    while cur != null {
      var nxt = cur.nextNode
      cur.nextNode = cur.prevNode
      cur.prevNode = nxt
      cur = nxt
    }
  }

  pub fn clear() -> void {
    self.headNode = null
    self.tailNode = null
    self.count = 0
  }

  pub fn push(val: any) -> int {
    return self.pushFront(val)
  }

  pub fn append(val: any) -> int {
    return self.pushBack(val)
  }

  pub fn pop() -> any {
    return self.popFront()
  }

  pub fn removeTail() -> any {
    return self.popBack()
  }

  pub fn peek() -> any {
    return self.peekFront()
  }

  pub fn get(idx: int) -> any {
    return self.getAt(idx)
  }

  pub fn len() -> int {
    return self.count
  }

  pub fn getLength() -> int {
    return self.count
  }

  pub fn toArray() -> array {
    var out = []
    var cur = self.headNode
    while cur != null {
      out.push(cur.val)
      cur = cur.nextNode
    }
    return out
  }
}

export class DoublyLinkedList extends LinkedList {}

// Singly-Linked List implementation with O(1) push/append and O(n) indexed operations
export class SinglyLinkedList {
  priv headNode: any
  priv tailNode: any
  priv count: int

  init(initial: array = []) {
    self.headNode = null
    self.tailNode = null
    self.count = 0
    var i = 0
    var n = len(initial)
    while i < n {
      self.append(initial[i])
      i += 1
    }
  }

  pub fn size() -> int { return self.count }
  pub fn len() -> int { return self.count }
  pub fn getLength() -> int { return self.count }
  pub fn isEmpty() -> bool { return self.count == 0 }

  pub fn push(val: any) -> int {
    var node = { data: val, val: val, nextNode: self.headNode }
    if self.headNode == null {
      self.headNode = node
      self.tailNode = node
    } else {
      self.headNode = node
    }
    self.count += 1
    return self.count
  }

  pub fn append(val: any) -> int {
    var node = { data: val, val: val, nextNode: null }
    if self.headNode == null {
      self.headNode = node
      self.tailNode = node
    } else {
      self.tailNode.nextNode = node
      self.tailNode = node
    }
    self.count += 1
    return self.count
  }

  pub fn pop() -> any {
    if self.headNode == null {
      throw "Index out of bounds"
    }
    var val = self.headNode.val
    self.headNode = self.headNode.nextNode
    if self.headNode == null {
      self.tailNode = null
    }
    self.count -= 1
    return val
  }

  pub fn removeTail() -> any {
    if self.headNode == null {
      throw "Index out of bounds"
    }
    var currentTail = self.tailNode
    if self.headNode == self.tailNode {
      self.headNode = null
      self.tailNode = null
      self.count -= 1
      return currentTail.val
    }
    var cur = self.headNode
    while cur.nextNode != currentTail {
      cur = cur.nextNode
    }
    self.tailNode = cur
    self.tailNode.nextNode = null
    self.count -= 1
    return currentTail.val
  }

  pub fn get(idx: int) -> any {
    if idx < 0 or idx >= self.count {
      return null
    }
    var cur = self.headNode
    var i = 0
    while i < idx {
      if cur.nextNode == null {
        return null
      }
      cur = cur.nextNode
      i += 1
    }
    return cur != null ? cur.val : null
  }

  pub fn insertAt(idx: int, val: any) -> int {
    if idx < 0 or idx > self.count {
      throw "Index out of bounds"
    }
    if idx == 0 {
      return self.push(val)
    }
    if idx == self.count {
      return self.append(val)
    }
    var newNode = { data: val, val: val, nextNode: null }
    var cur = self.headNode
    var i = 0
    while i < idx - 1 {
      cur = cur.nextNode
      i += 1
    }
    newNode.nextNode = cur.nextNode
    cur.nextNode = newNode
    self.count += 1
    return self.count
  }

  pub fn removeAt(idx: int) -> any {
    if idx < 0 or idx >= self.count {
      throw "Index out of bounds"
    }
    if idx == 0 {
      return self.pop()
    }
    if idx == self.count - 1 {
      return self.removeTail()
    }
    var prev = null
    var cur = self.headNode
    var i = 0
    while i < idx {
      prev = cur
      cur = cur.nextNode
      i += 1
    }
    prev.nextNode = cur.nextNode
    self.count -= 1
    return cur.val
  }

  pub fn clear() -> void {
    self.headNode = null
    self.tailNode = null
    self.count = 0
  }

  pub fn toArray() -> array {
    var out = []
    var cur = self.headNode
    while cur != null {
      out.push(cur.val)
      cur = cur.nextNode
    }
    return out
  }
}

// Open-bucket HashMap with polynomial key hashing and dynamic resizing. Avg O(1) get/set/delete.
export class HashMap {
  priv buckets: array
  priv cap: int
  priv count: int

  init(initialCapacity: int = 16) {
    self.cap = initialCapacity < 8 ? 8 : initialCapacity
    self.count = 0
    self.buckets = []
    var i = 0
    while i < self.cap {
      self.buckets.push([])
      i += 1
    }
  }

  priv fn slotFor(key: any, capVal: int) -> int {
    return hashAnyKey(key) % capVal
  }

  priv fn resize(newCap: int) -> void {
    var nextBuckets = []
    var i = 0
    while i < newCap {
      nextBuckets.push([])
      i += 1
    }
    var b = 0
    while b < self.cap {
      var bucket = self.buckets[b]
      var k = 0
      var bLen = len(bucket)
      while k < bLen {
        var pair = bucket[k]
        var idx = self.slotFor(pair[0], newCap)
        nextBuckets[idx].push(pair)
        k += 1
      }
      b += 1
    }
    self.buckets = nextBuckets
    self.cap = newCap
  }

  pub fn set(key: any, val: any) -> void {
    if (self.count + 1) * 4 > self.cap * 3 {
      self.resize(self.cap * 2)
    }
    var idx = self.slotFor(key, self.cap)
    var bucket = self.buckets[idx]
    var i = 0
    var n = len(bucket)
    while i < n {
      if bucket[i][0] == key {
        bucket[i][1] = val
        return
      }
      i += 1
    }
    bucket.push([key, val])
    self.count += 1
  }

  pub fn get(key: any, fallback: any = null) -> any {
    var idx = self.slotFor(key, self.cap)
    var bucket = self.buckets[idx]
    var i = 0
    var n = len(bucket)
    while i < n {
      if bucket[i][0] == key {
        return bucket[i][1]
      }
      i += 1
    }
    return fallback
  }

  pub fn has(key: any) -> bool {
    var idx = self.slotFor(key, self.cap)
    var bucket = self.buckets[idx]
    var i = 0
    var n = len(bucket)
    while i < n {
      if bucket[i][0] == key {
        return true
      }
      i += 1
    }
    return false
  }

  pub fn delete(key: any) -> bool {
    var idx = self.slotFor(key, self.cap)
    var bucket = self.buckets[idx]
    var i = 0
    var n = len(bucket)
    while i < n {
      if bucket[i][0] == key {
        bucket.removeAt(i)
        self.count -= 1
        return true
      }
      i += 1
    }
    return false
  }

  pub fn size() -> int {
    return self.count
  }

  pub fn isEmpty() -> bool {
    return self.count == 0
  }

  pub fn clear() -> void {
    self.count = 0
    var i = 0
    while i < self.cap {
      self.buckets[i] = []
      i += 1
    }
  }

  pub fn keys() -> array {
    var out = []
    var b = 0
    while b < self.cap {
      var bucket = self.buckets[b]
      var k = 0
      var bLen = len(bucket)
      while k < bLen {
        out.push(bucket[k][0])
        k += 1
      }
      b += 1
    }
    return out
  }

  pub fn values() -> array {
    var out = []
    var b = 0
    while b < self.cap {
      var bucket = self.buckets[b]
      var k = 0
      var bLen = len(bucket)
      while k < bLen {
        out.push(bucket[k][1])
        k += 1
      }
      b += 1
    }
    return out
  }

  pub fn entries() -> array {
    var out = []
    var b = 0
    while b < self.cap {
      var bucket = self.buckets[b]
      var k = 0
      var bLen = len(bucket)
      while k < bLen {
        out.push([bucket[k][0], bucket[k][1]])
        k += 1
      }
      b += 1
    }
    return out
  }
}

// Generic HashSet built on HashMap with algebraic set operations
export class HashSet {
  priv table: any

  init(initial: array = []) {
    self.table = new HashMap()
    var i = 0
    var n = len(initial)
    while i < n {
      self.add(initial[i])
      i += 1
    }
  }

  pub fn add(item: any) -> void {
    self.table.set(item, true)
  }

  pub fn has(item: any) -> bool {
    return self.table.has(item)
  }

  pub fn delete(item: any) -> bool {
    return self.table.delete(item)
  }

  pub fn size() -> int {
    return self.table.size()
  }

  pub fn isEmpty() -> bool {
    return self.table.isEmpty()
  }

  pub fn clear() -> void {
    self.table.clear()
  }

  pub fn toArray() -> array {
    return self.table.keys()
  }

  pub fn union(other: any) -> any {
    var res = new HashSet(self.toArray())
    var rhs = other.toArray()
    var i = 0
    var n = len(rhs)
    while i < n {
      res.add(rhs[i])
      i += 1
    }
    return res
  }

  pub fn intersection(other: any) -> any {
    var res = new HashSet()
    var lhs = self.toArray()
    var i = 0
    var n = len(lhs)
    while i < n {
      if other.has(lhs[i]) {
        res.add(lhs[i])
      }
      i += 1
    }
    return res
  }

  pub fn difference(other: any) -> any {
    var res = new HashSet()
    var lhs = self.toArray()
    var i = 0
    var n = len(lhs)
    while i < n {
      if !other.has(lhs[i]) {
        res.add(lhs[i])
      }
      i += 1
    }
    return res
  }

  pub fn isSubset(other: any) -> bool {
    var lhs = self.toArray()
    var i = 0
    var n = len(lhs)
    while i < n {
      if !other.has(lhs[i]) {
        return false
      }
      i += 1
    }
    return true
  }
}

// Generic Binary-Heap PriorityQueue (defaults to min-priority via natural ordering)
export class PriorityQueue {
  priv heap: array
  priv cmp: any

  init(cmp: any = null) {
    self.heap = []
    self.cmp = cmp
  }

  priv fn compareItems(a: any, b: any) -> int {
    if self.cmp == null {
      return defaultCmp(a, b)
    }
    var fnRef = self.cmp
    return fnRef(a, b)
  }

  pub fn size() -> int {
    return len(self.heap)
  }

  pub fn isEmpty() -> bool {
    return len(self.heap) == 0
  }

  pub fn peek() -> any {
    return len(self.heap) > 0 ? self.heap[0] : null
  }

  pub fn enqueue(val: any) -> int {
    self.heap.push(val)
    var idx = len(self.heap) - 1
    while idx > 0 {
      var parIdx = floor((idx - 1) / 2)
      if self.compareItems(self.heap[idx], self.heap[parIdx]) < 0 {
        var tmp = self.heap[idx]
        self.heap[idx] = self.heap[parIdx]
        self.heap[parIdx] = tmp
        idx = parIdx
      } else {
        break
      }
    }
    return len(self.heap)
  }

  pub fn dequeue() -> any {
    var n = len(self.heap)
    if n == 0 {
      throw "EmptyCollectionError: Cannot dequeue from empty PriorityQueue"
    }
    var rootVal = self.heap[0]
    var lastVal = self.heap.pop()
    if len(self.heap) > 0 {
      self.heap[0] = lastVal
      self.siftDown(0)
    }
    return rootVal
  }

  priv fn siftDown(startIdx: int) -> void {
    var n = len(self.heap)
    var idx = startIdx
    while true {
      var leftChild = idx * 2 + 1
      var rightChild = idx * 2 + 2
      var best = idx
      if leftChild < n and self.compareItems(self.heap[leftChild], self.heap[best]) < 0 {
        best = leftChild
      }
      if rightChild < n and self.compareItems(self.heap[rightChild], self.heap[best]) < 0 {
        best = rightChild
      }
      if best == idx {
        break
      }
      var tmp = self.heap[idx]
      self.heap[idx] = self.heap[best]
      self.heap[best] = tmp
      idx = best
    }
  }

  pub fn clear() -> void {
    self.heap = []
  }

  pub fn toArray() -> array {
    var out = []
    var i = 0
    var n = len(self.heap)
    while i < n {
      out.push(self.heap[i])
      i += 1
    }
    return out
  }
}

// O(1) LRU Cache using HashMap + Doubly-Linked Node Ring
export class LRUCache {
  priv cap: int
  priv cacheMap: any
  priv headSentinel: any
  priv tailSentinel: any

  init(capacity: int) {
    if capacity < 1 {
      throw "ValueError: LRUCache capacity must be >= 1"
    }
    self.cap = floor(capacity)
    self.cacheMap = new HashMap()
    self.headSentinel = { key: null, val: null, prevNode: null, nextNode: null }
    self.tailSentinel = { key: null, val: null, prevNode: null, nextNode: null }
    self.headSentinel.nextNode = self.tailSentinel
    self.tailSentinel.prevNode = self.headSentinel
  }

  priv fn detach(node: any) -> void {
    var before = node.prevNode
    var after = node.nextNode
    before.nextNode = after
    after.prevNode = before
  }

  priv fn insertFront(node: any) -> void {
    var firstReal = self.headSentinel.nextNode
    node.prevNode = self.headSentinel
    node.nextNode = firstReal
    self.headSentinel.nextNode = node
    firstReal.prevNode = node
  }

  pub fn size() -> int {
    return self.cacheMap.size()
  }

  pub fn capacity() -> int {
    return self.cap
  }

  pub fn has(key: any) -> bool {
    return self.cacheMap.has(key)
  }

  pub fn get(key: any) -> any {
    if !self.cacheMap.has(key) {
      return null
    }
    var node = self.cacheMap.get(key)
    self.detach(node)
    self.insertFront(node)
    return node.val
  }

  pub fn put(key: any, val: any) -> void {
    if self.cacheMap.has(key) {
      var existing = self.cacheMap.get(key)
      existing.val = val
      self.detach(existing)
      self.insertFront(existing)
      return
    }
    if self.cacheMap.size() >= self.cap {
      var lruNode = self.tailSentinel.prevNode
      if lruNode != self.headSentinel {
        self.detach(lruNode)
        self.cacheMap.delete(lruNode.key)
      }
    }
    var fresh = { key: key, val: val, prevNode: null, nextNode: null }
    self.insertFront(fresh)
    self.cacheMap.set(key, fresh)
  }

  pub fn keys() -> array {
    var out = []
    var cur = self.headSentinel.nextNode
    while cur != self.tailSentinel {
      out.push(cur.key)
      cur = cur.nextNode
    }
    return out
  }

  pub fn clear() -> void {
    self.cacheMap.clear()
    self.headSentinel.nextNode = self.tailSentinel
    self.tailSentinel.prevNode = self.headSentinel
  }
}

// Fixed-capacity O(1) Ring-Buffer CircularQueue
export class CircularQueue {
  priv ringBuf: array
  priv cap: int
  priv headIdx: int
  priv tailIdx: int
  priv count: int

  init(capacity: int) {
    var c = floor(capacity)
    if c < 1 {
      throw "ValueError: CircularQueue capacity must be >= 1"
    }
    self.cap = c
    self.ringBuf = []
    var i = 0
    while i < c {
      self.ringBuf.push(null)
      i += 1
    }
    self.headIdx = 0
    self.tailIdx = 0
    self.count = 0
  }

  pub fn capacity() -> int {
    return self.cap
  }

  pub fn size() -> int {
    return self.count
  }

  pub fn isEmpty() -> bool {
    return self.count == 0
  }

  pub fn isFull() -> bool {
    return self.count == self.cap
  }

  pub fn enqueue(item: any) -> int {
    if self.count >= self.cap {
      throw "FullCollectionError: CircularQueue is full"
    }
    self.ringBuf[self.tailIdx] = item
    self.tailIdx = (self.tailIdx + 1) % self.cap
    self.count += 1
    return self.count
  }

  pub fn dequeue() -> any {
    if self.count == 0 {
      throw "EmptyCollectionError: CircularQueue is empty"
    }
    var val = self.ringBuf[self.headIdx]
    self.ringBuf[self.headIdx] = null
    self.headIdx = (self.headIdx + 1) % self.cap
    self.count -= 1
    return val
  }

  pub fn peek() -> any {
    if self.count == 0 {
      return null
    }
    return self.ringBuf[self.headIdx]
  }

  pub fn clear() -> void {
    var i = 0
    while i < self.cap {
      self.ringBuf[i] = null
      i += 1
    }
    self.headIdx = 0
    self.tailIdx = 0
    self.count = 0
  }

  pub fn toArray() -> array {
    var out = []
    var i = 0
    while i < self.count {
      out.push(self.ringBuf[(self.headIdx + i) % self.cap])
      i += 1
    }
    return out
  }
}
`;
