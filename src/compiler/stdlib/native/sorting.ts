/**
 * Native PowerScript Standard Library: stdlib/sorting
 * Comprehensive sorting and searching algorithms implemented in native PowerScript.
 */
export const SORTING_STDLIB_SOURCE = `
// stdlib/sorting — Sorting & Searching Algorithms in Native PowerScript

export fn defaultCompare(a: any, b: any) -> int {
  if a == b {
    return 0
  }
  if a < b {
    return -1
  }
  return 1
}

fn callCmp(cmp: any, a: any, b: any) -> int {
  if cmp == null {
    return defaultCompare(a, b)
  }
  var fnRef = cmp
  return fnRef(a, b)
}

fn cloneArray(arr: array) -> array {
  var out = []
  var n = len(arr)
  var i = 0
  while i < n {
    out.push(arr[i])
    i += 1
  }
  return out
}

// Checks whether an array is sorted according to comparator. Time: O(n), Space: O(1).
export fn isSorted(arr: array, cmp: any = null) -> bool {
  var n = len(arr)
  var i = 1
  while i < n {
    if callCmp(cmp, arr[i - 1], arr[i]) > 0 {
      return false
    }
    i += 1
  }
  return true
}

// Insertion sort returning a new sorted array. Time: O(n^2) worst / O(n) nearly-sorted, Space: O(n).
export fn insertionSort(arr: array, cmp: any = null) -> array {
  var out = cloneArray(arr)
  var n = len(out)
  var i = 1
  while i < n {
    var keyVal = out[i]
    var j = i - 1
    while j >= 0 and callCmp(cmp, out[j], keyVal) > 0 {
      out[j + 1] = out[j]
      j -= 1
    }
    out[j + 1] = keyVal
    i += 1
  }
  return out
}

// Selection sort returning a new sorted array. Time: O(n^2), Space: O(n).
export fn selectionSort(arr: array, cmp: any = null) -> array {
  var out = cloneArray(arr)
  var n = len(out)
  var i = 0
  while i < n - 1 {
    var minIdx = i
    var j = i + 1
    while j < n {
      if callCmp(cmp, out[j], out[minIdx]) < 0 {
        minIdx = j
      }
      j += 1
    }
    if minIdx != i {
      var tmp = out[i]
      out[i] = out[minIdx]
      out[minIdx] = tmp
    }
    i += 1
  }
  return out
}

// Bubble sort with early-exit flag. Time: O(n^2) worst / O(n) best, Space: O(n).
export fn bubbleSort(arr: array, cmp: any = null) -> array {
  var out = cloneArray(arr)
  var n = len(out)
  var i = 0
  while i < n - 1 {
    var swapped = false
    var j = 0
    while j < n - 1 - i {
      if callCmp(cmp, out[j], out[j + 1]) > 0 {
        var tmp = out[j]
        out[j] = out[j + 1]
        out[j + 1] = tmp
        swapped = true
      }
      j += 1
    }
    if !swapped {
      break
    }
    i += 1
  }
  return out
}

fn mergeHalves(leftArr: array, rightArr: array, cmp: any) -> array {
  var out = []
  var i = 0
  var j = 0
  var nL = len(leftArr)
  var nR = len(rightArr)
  while i < nL and j < nR {
    if callCmp(cmp, leftArr[i], rightArr[j]) <= 0 {
      out.push(leftArr[i])
      i += 1
    } else {
      out.push(rightArr[j])
      j += 1
    }
  }
  while i < nL {
    out.push(leftArr[i])
    i += 1
  }
  while j < nR {
    out.push(rightArr[j])
    j += 1
  }
  return out
}

// Stable top-down recursive merge sort. Time: O(n log n), Space: O(n).
export fn mergeSort(arr: array, cmp: any = null) -> array {
  var n = len(arr)
  if n <= 1 {
    return cloneArray(arr)
  }
  var mid = floor(n / 2)
  var leftPart = []
  var rightPart = []
  var i = 0
  while i < mid {
    leftPart.push(arr[i])
    i += 1
  }
  while i < n {
    rightPart.push(arr[i])
    i += 1
  }
  return mergeHalves(mergeSort(leftPart, cmp), mergeSort(rightPart, cmp), cmp)
}

fn medianOfThreePivot(out: array, lo: int, hi: int, cmp: any) -> int {
  var mid = lo + floor((hi - lo) / 2)
  if callCmp(cmp, out[mid], out[lo]) < 0 {
    var t1 = out[lo]
    out[lo] = out[mid]
    out[mid] = t1
  }
  if callCmp(cmp, out[hi], out[lo]) < 0 {
    var t2 = out[lo]
    out[lo] = out[hi]
    out[hi] = t2
  }
  if callCmp(cmp, out[mid], out[hi]) < 0 {
    var t3 = out[mid]
    out[mid] = out[hi]
    out[hi] = t3
  }
  return hi
}

fn partitionLomuto(out: array, lo: int, hi: int, cmp: any) -> int {
  var pivotIdx = medianOfThreePivot(out, lo, hi, cmp)
  var pivotVal = out[pivotIdx]
  var store = lo
  var j = lo
  while j < hi {
    if callCmp(cmp, out[j], pivotVal) <= 0 {
      var tmp = out[store]
      out[store] = out[j]
      out[j] = tmp
      store += 1
    }
    j += 1
  }
  var swapTmp = out[store]
  out[store] = out[hi]
  out[hi] = swapTmp
  return store
}

// Iterative QuickSort with median-of-three pivot selection. Avg Time: O(n log n), Space: O(n).
export fn quickSort(arr: array, cmp: any = null) -> array {
  var out = cloneArray(arr)
  var n = len(out)
  if n <= 1 {
    return out
  }
  var stLo = [0]
  var stHi = [n - 1]
  while len(stLo) > 0 {
    var lo = stLo.pop()
    var hi = stHi.pop()
    if hi - lo < 16 {
      var k = lo + 1
      while k <= hi {
        var keyVal = out[k]
        var pos = k - 1
        while pos >= lo and callCmp(cmp, out[pos], keyVal) > 0 {
          out[pos + 1] = out[pos]
          pos -= 1
        }
        out[pos + 1] = keyVal
        k += 1
      }
      continue
    }
    var p = partitionLomuto(out, lo, hi, cmp)
    var leftSize = p - 1 - lo
    var rightSize = hi - (p + 1)
    if leftSize > rightSize {
      if p - 1 > lo {
        stLo.push(lo)
        stHi.push(p - 1)
      }
      if p + 1 < hi {
        stLo.push(p + 1)
        stHi.push(hi)
      }
    } else {
      if p + 1 < hi {
        stLo.push(p + 1)
        stHi.push(hi)
      }
      if p - 1 > lo {
        stLo.push(lo)
        stHi.push(p - 1)
      }
    }
  }
  return out
}

fn siftDownSort(out: array, startIdx: int, endIdx: int, cmp: any) -> void {
  var root = startIdx
  while root * 2 + 1 <= endIdx {
    var child = root * 2 + 1
    var swapIdx = root
    if callCmp(cmp, out[swapIdx], out[child]) < 0 {
      swapIdx = child
    }
    if child + 1 <= endIdx and callCmp(cmp, out[swapIdx], out[child + 1]) < 0 {
      swapIdx = child + 1
    }
    if swapIdx == root {
      return
    }
    var tmp = out[root]
    out[root] = out[swapIdx]
    out[swapIdx] = tmp
    root = swapIdx
  }
}

// In-place-style HeapSort returning sorted copy. Time: O(n log n), Aux Space: O(1) extra.
export fn heapSort(arr: array, cmp: any = null) -> array {
  var out = cloneArray(arr)
  var n = len(out)
  if n <= 1 {
    return out
  }
  var startIdx = floor((n - 2) / 2)
  while startIdx >= 0 {
    siftDownSort(out, startIdx, n - 1, cmp)
    startIdx -= 1
  }
  var endIdx = n - 1
  while endIdx > 0 {
    var tmp = out[0]
    out[0] = out[endIdx]
    out[endIdx] = tmp
    endIdx -= 1
    siftDownSort(out, 0, endIdx, cmp)
  }
  return out
}

// Stable Counting Sort for non-negative integers. Time: O(n + k), Space: O(n + k).
export fn countingSort(arr: array) -> array {
  var n = len(arr)
  if n == 0 {
    return []
  }
  var maxVal = 0
  var i = 0
  while i < n {
    var v = arr[i]
    if floor(v) != v or v < 0 {
      throw "ValueError: countingSort requires non-negative integers"
    }
    if v > maxVal {
      maxVal = v
    }
    i += 1
  }
  if maxVal > 200000 {
    throw "RangeError: countingSort max value exceeds bound (200000); use radixSort or mergeSort"
  }
  var counts = []
  var c = 0
  while c <= maxVal {
    counts.push(0)
    c += 1
  }
  i = 0
  while i < n {
    var idx = arr[i]
    counts[idx] = counts[idx] + 1
    i += 1
  }
  var out = []
  var val = 0
  while val <= maxVal {
    var freq = counts[val]
    var r = 0
    while r < freq {
      out.push(val)
      r += 1
    }
    val += 1
  }
  return out
}

// LSD Base-10 Radix Sort for non-negative integers. Time: O(d * (n + 10)), Space: O(n).
export fn radixSort(arr: array) -> array {
  var n = len(arr)
  if n == 0 {
    return []
  }
  var out = cloneArray(arr)
  var maxVal = 0
  var i = 0
  while i < n {
    var v = out[i]
    if floor(v) != v or v < 0 {
      throw "ValueError: radixSort requires non-negative integers"
    }
    if v > maxVal {
      maxVal = v
    }
    i += 1
  }
  var exp = 1
  while floor(maxVal / exp) > 0 {
    var buckets = [[], [], [], [], [], [], [], [], [], []]
    i = 0
    while i < n {
      var digit = floor(out[i] / exp) % 10
      buckets[digit].push(out[i])
      i += 1
    }
    var writeIdx = 0
    var b = 0
    while b < 10 {
      var bLen = len(buckets[b])
      var k = 0
      while k < bLen {
        out[writeIdx] = buckets[b][k]
        writeIdx += 1
        k += 1
      }
      b += 1
    }
    exp = exp * 10
  }
  return out
}

// Iterative Binary Search on a sorted array. Returns index or -1. Time: O(log n).
export fn binarySearch(arr: array, target: any, cmp: any = null) -> int {
  var lo = 0
  var hi = len(arr) - 1
  while lo <= hi {
    var mid = lo + floor((hi - lo) / 2)
    var c = callCmp(cmp, arr[mid], target)
    if c == 0 {
      return mid
    }
    if c < 0 {
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return -1
}

// Recursive Binary Search on a sorted array. Returns index or -1. Time: O(log n).
export fn binarySearchRecursive(arr: array, target: any, lo: int = 0, hi: int = -1, cmp: any = null) -> int {
  var rightBound = hi
  if rightBound < 0 {
    if len(arr) == 0 {
      return -1
    }
    rightBound = len(arr) - 1
  }
  if lo > rightBound {
    return -1
  }
  var mid = lo + floor((rightBound - lo) / 2)
  var c = callCmp(cmp, arr[mid], target)
  if c == 0 {
    return mid
  }
  if c < 0 {
    return binarySearchRecursive(arr, target, mid + 1, rightBound, cmp)
  }
  return binarySearchRecursive(arr, target, lo, mid - 1, cmp)
}

// First index where arr[i] >= target (insertion point). Time: O(log n).
export fn lowerBound(arr: array, target: any, cmp: any = null) -> int {
  var lo = 0
  var hi = len(arr)
  while lo < hi {
    var mid = lo + floor((hi - lo) / 2)
    if callCmp(cmp, arr[mid], target) < 0 {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  return lo
}

// First index where arr[i] > target. Time: O(log n).
export fn upperBound(arr: array, target: any, cmp: any = null) -> int {
  var lo = 0
  var hi = len(arr)
  while lo < hi {
    var mid = lo + floor((hi - lo) / 2)
    if callCmp(cmp, arr[mid], target) <= 0 {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  return lo
}

// Exponential Search for unbounded/large sorted arrays. Time: O(log i).
export fn exponentialSearch(arr: array, target: any, cmp: any = null) -> int {
  var n = len(arr)
  if n == 0 {
    return -1
  }
  if callCmp(cmp, arr[0], target) == 0 {
    return 0
  }
  var bound = 1
  while bound < n and callCmp(cmp, arr[bound], target) <= 0 {
    bound = bound * 2
  }
  var lo = floor(bound / 2)
  var hi = bound < n ? bound : n - 1
  while lo <= hi {
    var mid = lo + floor((hi - lo) / 2)
    var c = callCmp(cmp, arr[mid], target)
    if c == 0 {
      return mid
    }
    if c < 0 {
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return -1
}

// Discrete Ternary Search for unimodal peak index (strictly increasing then decreasing). Time: O(log n).
export fn ternarySearchPeak(arr: array) -> int {
  var n = len(arr)
  if n == 0 {
    return -1
  }
  var lo = 0
  var hi = n - 1
  while lo < hi {
    var m1 = lo + floor((hi - lo) / 3)
    var m2 = hi - floor((hi - lo) / 3)
    if arr[m1] < arr[m2] {
      lo = m1 + 1
    } else {
      hi = m2 - 1
    }
  }
  return lo
}

// Continuous Ternary Search for maximum of a unimodal function on [lo, hi]. Time: O(iters).
export fn ternarySearchMax(fnTarget: any, lo: number, hi: number, iters: int = 80) -> number {
  var fnRef = fnTarget
  var leftPt = lo
  var rightPt = hi
  var step = 0
  while step < iters {
    var m1 = leftPt + (rightPt - leftPt) / 3
    var m2 = rightPt - (rightPt - leftPt) / 3
    if fnRef(m1) < fnRef(m2) {
      leftPt = m1
    } else {
      rightPt = m2
    }
    step += 1
  }
  return (leftPt + rightPt) / 2
}

// QuickSelect: returns k-th smallest element (0-indexed). Avg Time: O(n), Space: O(n) copy.
export fn quickSelect(arr: array, k: int, cmp: any = null) -> any {
  var n = len(arr)
  if k < 0 or k >= n {
    throw "BoundsError: quickSelect index k out of range"
  }
  var work = cloneArray(arr)
  var lo = 0
  var hi = n - 1
  while lo <= hi {
    if lo == hi {
      return work[lo]
    }
    var p = partitionLomuto(work, lo, hi, cmp)
    if p == k {
      return work[p]
    }
    if k < p {
      hi = p - 1
    } else {
      lo = p + 1
    }
  }
  return work[k]
}

// Knuth-sequence Shell Sort returning sorted copy. Time: ~O(n^(3/2)), Space: O(n).
export fn shellSort(arr: array, cmp: any = null) -> array {
  var out = cloneArray(arr)
  var n = len(out)
  if n <= 1 {
    return out
  }
  var gap = 1
  while gap < floor(n / 3) {
    gap = 3 * gap + 1
  }
  while gap >= 1 {
    var i = gap
    while i < n {
      var temp = out[i]
      var j = i
      while j >= gap and callCmp(cmp, out[j - gap], temp) > 0 {
        out[j] = out[j - gap]
        j -= gap
      }
      out[j] = temp
      i += 1
    }
    gap = floor(gap / 3)
  }
  return out
}

// Write-optimal Cycle Sort returning a new sorted array. Time: O(n^2), minimal writes.
export fn cycleSort(arr: array, cmp: any = null) -> array {
  var out = cloneArray(arr)
  var n = len(out)
  var cycleStart = 0
  while cycleStart < n - 1 {
    var item = out[cycleStart]
    var pos = cycleStart
    var i = cycleStart + 1
    while i < n {
      if callCmp(cmp, out[i], item) < 0 {
        pos += 1
      }
      i += 1
    }
    if pos == cycleStart {
      cycleStart += 1
      continue
    }
    while pos < n and callCmp(cmp, item, out[pos]) == 0 {
      pos += 1
    }
    if pos != cycleStart {
      var tmp = item
      item = out[pos]
      out[pos] = tmp
    }
    while pos != cycleStart {
      pos = cycleStart
      i = cycleStart + 1
      while i < n {
        if callCmp(cmp, out[i], item) < 0 {
          pos += 1
        }
        i += 1
      }
      while pos < n and callCmp(cmp, item, out[pos]) == 0 {
        pos += 1
      }
      if callCmp(cmp, item, out[pos]) != 0 {
        var tmp2 = item
        item = out[pos]
        out[pos] = tmp2
      }
    }
    cycleStart += 1
  }
  return out
}

// Gnome Sort returning sorted copy. Time: O(n^2) worst / O(n) sorted.
export fn gnomeSort(arr: array, cmp: any = null) -> array {
  var out = cloneArray(arr)
  var n = len(out)
  if n <= 1 {
    return out
  }
  var idx = 1
  while idx < n {
    if callCmp(cmp, out[idx - 1], out[idx]) <= 0 {
      idx += 1
    } else {
      var tmp = out[idx]
      out[idx] = out[idx - 1]
      out[idx - 1] = tmp
      idx = idx > 1 ? idx - 1 : 1
    }
  }
  return out
}

// Jump Search on sorted array in sqrt(n) blocks. Time: O(sqrt(n)).
export fn jumpSearch(arr: array, target: any, cmp: any = null) -> int {
  var n = len(arr)
  if n == 0 {
    return -1
  }
  var stepSize = floor(sqrt(n))
  if stepSize < 1 {
    stepSize = 1
  }
  var prev = 0
  var curr = stepSize
  while prev < n {
    var checkIdx = curr < n ? curr - 1 : n - 1
    if callCmp(cmp, arr[checkIdx], target) < 0 {
      prev = curr
      curr += stepSize
    } else {
      break
    }
  }
  var limit = curr < n ? curr : n
  var i = prev
  while i < limit {
    if callCmp(cmp, arr[i], target) == 0 {
      return i
    }
    i += 1
  }
  return -1
}

// Interpolation Search on sorted numeric array. Avg Time: O(log log n) on uniform data, O(n) worst.
export fn interpolationSearch(arr: array, target: number) -> int {
  var n = len(arr)
  if n == 0 {
    return -1
  }
  var lo = 0
  var hi = n - 1
  while lo <= hi and target >= arr[lo] and target <= arr[hi] {
    if lo == hi {
      return arr[lo] == target ? lo : -1
    }
    var lowVal = arr[lo]
    var highVal = arr[hi]
    if lowVal == highVal {
      return lowVal == target ? lo : -1
    }
    var pos = lo + floor(((target - lowVal) * (hi - lo)) / (highVal - lowVal))
    if pos < lo or pos > hi {
      return -1
    }
    if arr[pos] == target {
      return pos
    }
    if arr[pos] < target {
      lo = pos + 1
    } else {
      hi = pos - 1
    }
  }
  return -1
}

// Fibonacci Search on sorted array returning index or -1. Time: O(log n).
export fn fibonacciSearch(arr: array, target: any, cmp: any = null) -> int {
  var n = len(arr)
  if n == 0 {
    return -1
  }
  var fibM2 = 0
  var fibM1 = 1
  var fibM = 1
  while fibM < n {
    fibM2 = fibM1
    fibM1 = fibM
    fibM = fibM2 + fibM1
  }
  var offset = -1
  while fibM > 1 {
    var cand = offset + fibM2
    var i = cand < n - 1 ? cand : n - 1
    var c = callCmp(cmp, arr[i], target)
    if c < 0 {
      fibM = fibM1
      fibM1 = fibM2
      fibM2 = fibM - fibM1
      offset = i
    } elif c > 0 {
      fibM = fibM2
      fibM1 = fibM1 - fibM2
      fibM2 = fibM - fibM1
    } else {
      return i
    }
  }
  if fibM1 == 1 and offset + 1 < n and callCmp(cmp, arr[offset + 1], target) == 0 {
    return offset + 1
  }
  return -1
}

// Non-mutating Fisher-Yates uniform array shuffle. Time: O(n).
export fn shuffleArray(arr: array) -> array {
  var out = cloneArray(arr)
  var i = len(out) - 1
  while i > 0 {
    var j = random(0, i)
    var tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
    i -= 1
  }
  return out
}

// Linear Search returning index of first match or -1. Time: O(n).
export fn linearSearch(arr: array, target: any, cmp: any = null) -> int {
  var n = len(arr)
  var i = 0
  while i < n {
    if callCmp(cmp, arr[i], target) == 0 {
      return i
    }
    i += 1
  }
  return -1
}

// Sentinel Linear Search placing a stopper at the end. Time: O(n), Space: O(1).
export fn sentinelSearch(arr: array, target: any, cmp: any = null) -> int {
  var n = len(arr)
  if n == 0 {
    return -1
  }
  var work = cloneArray(arr)
  var last = work[n - 1]
  work[n - 1] = target
  var i = 0
  while callCmp(cmp, work[i], target) != 0 {
    i += 1
  }
  work[n - 1] = last
  if i < n - 1 or callCmp(cmp, work[n - 1], target) == 0 {
    return i
  }
  return -1
}

// Min Swaps to Sort: finds the minimum number of element swaps required to sort an array. Time: O(n log n).
export fn minSwapsToSort(arr: array) -> int {
  var n = len(arr)
  if n <= 1 {
    return 0
  }
  var sorted = quickSort(arr)
  var visited = []
  var i = 0
  while i < n {
    visited.push(false)
    i += 1
  }
  var swaps = 0
  var j = 0
  while j < n {
    if visited[j] or arr[j] == sorted[j] {
      j += 1
      continue
    }
    var cycleSize = 0
    var cur = j
    while not visited[cur] {
      visited[cur] = true
      var nextIdx = 0
      while nextIdx < n {
        if arr[nextIdx] == sorted[cur] and not visited[nextIdx] {
          break
        }
        nextIdx += 1
      }
      if nextIdx >= n {
        nextIdx = 0
        while nextIdx < n {
          if arr[nextIdx] == sorted[cur] {
            break
          }
          nextIdx += 1
        }
      }
      cur = nextIdx
      cycleSize += 1
    }
    if cycleSize > 1 {
      swaps += cycleSize - 1
    }
    j += 1
  }
  return swaps
}

// Bogo Sort: randomly shuffles an array until sorted (with safety iteration bound).
export fn bogoSort(arr: array, maxIterations: int = 1000) -> array {
  var out = cloneArray(arr)
  var iters = 0
  while not isSorted(out) and iters < maxIterations {
    out = shuffleArray(out)
    iters += 1
  }
  return out
}
`;
