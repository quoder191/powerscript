/**
 * Native PowerScript Standard Library: stdlib/dp
 * Dynamic programming & optimization algorithms implemented in native PowerScript.
 */
export const DP_STDLIB_SOURCE = `
// stdlib/dp — Dynamic Programming & Optimization Algorithms in Native PowerScript

// Memoized top-down Fibonacci number. Time: O(n), Space: O(n).
fn fibMemoHelper(n: int, memo: array) -> int {
  if n <= 1 {
    return n
  }
  if memo[n] != -1 {
    return memo[n]
  }
  var val = fibMemoHelper(n - 1, memo) + fibMemoHelper(n - 2, memo)
  memo[n] = val
  return val
}

export fn fibonacciMemo(n: int) -> int {
  if n < 0 {
    throw "ValueError: fibonacciMemo requires n >= 0"
  }
  if n <= 1 {
    return n
  }
  var memo = []
  var i = 0
  while i <= n {
    memo.push(-1)
    i += 1
  }
  return fibMemoHelper(n, memo)
}

// Iterative bottom-up Fibonacci number. Time: O(n), Space: O(1).
export fn fibonacciIter(n: int) -> int {
  if n < 0 {
    throw "ValueError: fibonacciIter requires n >= 0"
  }
  if n <= 1 {
    return n
  }
  var a = 0
  var b = 1
  var i = 2
  while i <= n {
    var nxt = a + b
    a = b
    b = nxt
    i += 1
  }
  return b
}

// 0/1 Knapsack problem with item reconstruction. Returns { maxValue, selectedIndices }. Time: O(n * capacity).
export fn knapsack01(weights: array, values: array, capacity: int) -> dict {
  var n = len(weights)
  if n != len(values) {
    throw "ValueError: weights and values arrays must have equal length"
  }
  if capacity < 0 {
    throw "ValueError: knapsack01 capacity must be non-negative"
  }
  var cap = floor(capacity)
  var dp = []
  var i = 0
  while i <= n {
    var rowArr = []
    var w = 0
    while w <= cap {
      rowArr.push(0)
      w += 1
    }
    dp.push(rowArr)
    i += 1
  }
  i = 1
  while i <= n {
    var wt = floor(weights[i - 1])
    var val = values[i - 1]
    if wt < 0 {
      throw "ValueError: Item weights must be non-negative"
    }
    var w = 0
    while w <= cap {
      var best = dp[i - 1][w]
      if wt <= w {
        var candidate = dp[i - 1][w - wt] + val
        if candidate > best {
          best = candidate
        }
      }
      dp[i][w] = best
      w += 1
    }
    i += 1
  }
  var selected = []
  var remW = cap
  var idx = n
  while idx >= 1 {
    if dp[idx][remW] != dp[idx - 1][remW] {
      selected.push(idx - 1)
      remW = remW - floor(weights[idx - 1])
    }
    idx -= 1
  }
  selected.reverse()
  return { maxValue: dp[n][cap], selectedIndices: selected }
}

// Unbounded Knapsack problem (unlimited copies per item). Returns maximum value. Time: O(n * capacity).
export fn knapsackUnbounded(weights: array, values: array, capacity: int) -> number {
  var n = len(weights)
  if n != len(values) {
    throw "ValueError: weights and values arrays must have equal length"
  }
  if capacity < 0 {
    throw "ValueError: knapsackUnbounded capacity must be non-negative"
  }
  var cap = floor(capacity)
  var dp = []
  var w = 0
  while w <= cap {
    dp.push(0)
    w += 1
  }
  var i = 0
  while i < n {
    var wt = floor(weights[i])
    var val = values[i]
    if wt <= 0 {
      throw "ValueError: knapsackUnbounded weights must be positive"
    }
    var curW = wt
    while curW <= cap {
      var cand = dp[curW - wt] + val
      if cand > dp[curW] {
        dp[curW] = cand
      }
      curW += 1
    }
    i += 1
  }
  return dp[cap]
}

// Minimum coins required to form amount (-1 if impossible). Time: O(n * amount).
export fn coinChangeMin(coins: array, amount: int) -> int {
  if amount < 0 {
    throw "ValueError: coinChangeMin requires non-negative amount"
  }
  var target = floor(amount)
  var sentinel = target + 1
  var dp = []
  var a = 0
  while a <= target {
    dp.push(sentinel)
    a += 1
  }
  dp[0] = 0
  var cLen = len(coins)
  var cIdx = 0
  while cIdx < cLen {
    var coin = floor(coins[cIdx])
    if coin <= 0 {
      throw "ValueError: Coin denominations must be positive integers"
    }
    var cur = coin
    while cur <= target {
      var cand = dp[cur - coin] + 1
      if cand < dp[cur] {
        dp[cur] = cand
      }
      cur += 1
    }
    cIdx += 1
  }
  return dp[target] > target ? -1 : dp[target]
}

// Number of combinations of coins summing to amount. Time: O(n * amount).
export fn coinChangeWays(coins: array, amount: int) -> int {
  if amount < 0 {
    throw "ValueError: coinChangeWays requires non-negative amount"
  }
  var target = floor(amount)
  var dp = []
  var a = 0
  while a <= target {
    dp.push(0)
    a += 1
  }
  dp[0] = 1
  var cLen = len(coins)
  var cIdx = 0
  while cIdx < cLen {
    var coin = floor(coins[cIdx])
    if coin <= 0 {
      throw "ValueError: Coin denominations must be positive integers"
    }
    var cur = coin
    while cur <= target {
      dp[cur] = dp[cur] + dp[cur - coin]
      cur += 1
    }
    cIdx += 1
  }
  return dp[target]
}

// Longest Common Subsequence of two strings or arrays. Returns { length, sequence }. Time: O(n * m).
export fn longestCommonSubsequence(seqA: any, seqB: any) -> dict {
  var isString = (typeOf(seqA) == "text" or typeOf(seqA) == "string") and (typeOf(seqB) == "text" or typeOf(seqB) == "string")
  var n = len(seqA)
  var m = len(seqB)
  var dp = []
  var i = 0
  while i <= n {
    var rowArr = []
    var j = 0
    while j <= m {
      rowArr.push(0)
      j += 1
    }
    dp.push(rowArr)
    i += 1
  }
  i = 1
  while i <= n {
    var j = 1
    while j <= m {
      if seqA[i - 1] == seqB[j - 1] {
        dp[i][j] = dp[i - 1][j - 1] + 1
      } else {
        var up = dp[i - 1][j]
        var leftVal = dp[i][j - 1]
        dp[i][j] = up > leftVal ? up : leftVal
      }
      j += 1
    }
    i += 1
  }
  var picked = []
  var r = n
  var c = m
  while r > 0 and c > 0 {
    if seqA[r - 1] == seqB[c - 1] {
      picked.push(seqA[r - 1])
      r -= 1
      c -= 1
    } elif dp[r - 1][c] >= dp[r][c - 1] {
      r -= 1
    } else {
      c -= 1
    }
  }
  picked.reverse()
  if isString {
    return { length: dp[n][m], sequence: picked.join("") }
  }
  return { length: dp[n][m], sequence: picked }
}

// Strictly Longest Increasing Subsequence in O(n log n) with reconstruction.
export fn longestIncreasingSubsequence(arr: array) -> dict {
  var n = len(arr)
  if n == 0 {
    return { length: 0, sequence: [] }
  }
  var tailIndices = []
  var prevIdx = []
  var i = 0
  while i < n {
    prevIdx.push(-1)
    i += 1
  }
  i = 0
  while i < n {
    var val = arr[i]
    var lo = 0
    var hi = len(tailIndices)
    while lo < hi {
      var mid = lo + floor((hi - lo) / 2)
      if arr[tailIndices[mid]] < val {
        lo = mid + 1
      } else {
        hi = mid
      }
    }
    if lo > 0 {
      prevIdx[i] = tailIndices[lo - 1]
    }
    if lo == len(tailIndices) {
      tailIndices.push(i)
    } else {
      tailIndices[lo] = i
    }
    i += 1
  }
  var seq = []
  var cur = tailIndices[len(tailIndices) - 1]
  while cur != -1 {
    seq.push(arr[cur])
    cur = prevIdx[cur]
  }
  seq.reverse()
  return { length: len(tailIndices), sequence: seq }
}

// Minimum Levenshtein edit distance between two strings or arrays. Time: O(n * m).
export fn editDistance(a: any, b: any) -> int {
  var n = len(a)
  var m = len(b)
  var prevRow = []
  var j = 0
  while j <= m {
    prevRow.push(j)
    j += 1
  }
  var i = 1
  while i <= n {
    var curRow = [i]
    j = 1
    while j <= m {
      var cost = a[i - 1] == b[j - 1] ? 0 : 1
      var delCost = prevRow[j] + 1
      var insCost = curRow[j - 1] + 1
      var subCost = prevRow[j - 1] + cost
      var best = delCost < insCost ? delCost : insCost
      if subCost < best {
        best = subCost
      }
      curRow.push(best)
      j += 1
    }
    prevRow = curRow
    i += 1
  }
  return prevRow[m]
}

// Matrix Chain Multiplication minimum scalar multiplications. dims has length k+1 for k matrices. Time: O(k^3).
export fn matrixChainOrder(dims: array) -> dict {
  var lenD = len(dims)
  if lenD < 2 {
    return { minOperations: 0, order: [] }
  }
  var n = lenD - 1
  if n == 1 {
    return { minOperations: 0, order: [0] }
  }
  var INF_COST = 9007199254740991
  var dp = []
  var splitAt = []
  var i = 0
  while i < n {
    var r1 = []
    var r2 = []
    var j = 0
    while j < n {
      r1.push(0)
      r2.push(0)
      j += 1
    }
    dp.push(r1)
    splitAt.push(r2)
    i += 1
  }
  var chainLen = 2
  while chainLen <= n {
    i = 0
    while i <= n - chainLen {
      var j = i + chainLen - 1
      dp[i][j] = INF_COST
      var k = i
      while k < j {
        var cost = dp[i][k] + dp[k + 1][j] + dims[i] * dims[k + 1] * dims[j + 1]
        if cost < dp[i][j] {
          dp[i][j] = cost
          splitAt[i][j] = k
        }
        k += 1
      }
      i += 1
    }
    chainLen += 1
  }
  return { minOperations: dp[0][n - 1], splitTable: splitAt }
}

// Kadane's Maximum Contiguous Subarray Sum with [start, end] indices. Time: O(n), Space: O(1).
export fn maxSubarrayKadane(arr: array) -> dict {
  var n = len(arr)
  if n == 0 {
    throw "EmptyCollectionError: maxSubarrayKadane requires a non-empty array"
  }
  var bestSum = arr[0]
  var curSum = arr[0]
  var bestStart = 0
  var bestEnd = 0
  var curStart = 0
  var i = 1
  while i < n {
    if curSum + arr[i] < arr[i] {
      curSum = arr[i]
      curStart = i
    } else {
      curSum = curSum + arr[i]
    }
    if curSum > bestSum {
      bestSum = curSum
      bestStart = curStart
      bestEnd = i
    }
    i += 1
  }
  return { maxSum: bestSum, start: bestStart, end: bestEnd }
}

// Subset Sum decision DP: true if any subset of non-negative integers equals target. Time: O(n * target).
export fn subsetSum(nums: array, target: int) -> bool {
  if target < 0 {
    return false
  }
  if target == 0 {
    return true
  }
  var t = floor(target)
  var dp = []
  var s = 0
  while s <= t {
    dp.push(false)
    s += 1
  }
  dp[0] = true
  var i = 0
  var n = len(nums)
  while i < n {
    var v = floor(nums[i])
    if v >= 0 and v <= t {
      var cur = t
      while cur >= v {
        if dp[cur - v] {
          dp[cur] = true
        }
        cur -= 1
      }
    }
    i += 1
  }
  return dp[t]
}

// Rod Cutting problem: prices[i] is price for piece of length i+1. Time: O(n^2).
export fn rodCutting(prices: array, length: int = -1) -> dict {
  var n = length < 0 ? len(prices) : floor(length)
  if n < 0 {
    throw "ValueError: rodCutting length must be non-negative"
  }
  var dp = []
  var firstCut = []
  var i = 0
  while i <= n {
    dp.push(0)
    firstCut.push(0)
    i += 1
  }
  var maxPiece = len(prices)
  var lenCur = 1
  while lenCur <= n {
    var bestVal = -9007199254740991
    var bestCut = 0
    var cut = 1
    while cut <= lenCur and cut <= maxPiece {
      var cand = prices[cut - 1] + dp[lenCur - cut]
      if cand > bestVal {
        bestVal = cand
        bestCut = cut
      }
      cut += 1
    }
    if bestVal < 0 {
      bestVal = 0
    }
    dp[lenCur] = bestVal
    firstCut[lenCur] = bestCut
    lenCur += 1
  }
  var cuts = []
  var rem = n
  while rem > 0 and firstCut[rem] > 0 {
    cuts.push(firstCut[rem])
    rem = rem - firstCut[rem]
  }
  return { maxRevenue: dp[n], cuts: cuts }
}

// Weighted Interval Scheduling: intervals are { start, end, weight } or [start, end, weight]. Time: O(n log n).
export fn weightedIntervalScheduling(intervals: array) -> dict {
  var n = len(intervals)
  if n == 0 {
    return { maxWeight: 0, selected: [] }
  }
  var norm = []
  var i = 0
  while i < n {
    var item = intervals[i]
    if typeOf(item) == "dict" {
      norm.push([item.start, item.end, item.weight, i])
    } else {
      norm.push([item[0], item[1], item[2], i])
    }
    i += 1
  }
  norm.sort((a, b) => a[1] - b[1])
  var dp = []
  var takeChoice = []
  var prevComp = []
  i = 0
  while i < n {
    var sTime = norm[i][0]
    var lo = 0
    var hi = i - 1
    var found = -1
    while lo <= hi {
      var mid = lo + floor((hi - lo) / 2)
      if norm[mid][1] <= sTime {
        found = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    prevComp.push(found)
    var incl = norm[i][2] + (found != -1 ? dp[found] : 0)
    var excl = i > 0 ? dp[i - 1] : 0
    if incl >= excl {
      dp.push(incl)
      takeChoice.push(true)
    } else {
      dp.push(excl)
      takeChoice.push(false)
    }
    i += 1
  }
  var picked = []
  var idx = n - 1
  while idx >= 0 {
    if takeChoice[idx] {
      picked.push(norm[idx][3])
      idx = prevComp[idx]
    } else {
      idx -= 1
    }
  }
  picked.reverse()
  return { maxWeight: dp[n - 1], selectedIndices: picked }
}
`;
