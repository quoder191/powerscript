/**
 * Native PowerScript Standard Library: stdlib/combinatorics
 * Backtracking and combinatorics algorithms implemented in native PowerScript.
 */
export const COMBINATORICS_STDLIB_SOURCE = `
// stdlib/combinatorics — Combinatorics & Backtracking Algorithms in Native PowerScript

// Exact iterative factorial up to 20 (safe 53-bit integer limit for exactness). Time: O(n).
export fn factorial(n: int) -> int {
  if n < 0 {
    throw "ValueError: factorial requires non-negative integer"
  }
  var res = 1
  var i = 2
  while i <= n {
    res = res * i
    i += 1
  }
  return res
}

// Binomial coefficient C(n, k) without premature overflow via multiplicative formula. Time: O(min(k, n-k)).
export fn nCr(n: int, k: int) -> int {
  if n < 0 or k < 0 or k > n {
    return 0
  }
  var r = k < n - k ? k : n - k
  if r == 0 {
    return 1
  }
  var res = 1
  var i = 1
  while i <= r {
    res = floor((res * (n - r + i)) / i)
    i += 1
  }
  return res
}

fn modMulSimple(a: int, b: int, modVal: int) -> int {
  var x = ((a % modVal) + modVal) % modVal
  var y = ((b % modVal) + modVal) % modVal
  var res = 0
  while y > 0 {
    if y % 2 == 1 {
      res = (res + x) % modVal
    }
    x = (x + x) % modVal
    y = floor(y / 2)
  }
  return res
}

fn modPowSimple(baseVal: int, expVal: int, modVal: int) -> int {
  var b = ((baseVal % modVal) + modVal) % modVal
  var e = expVal
  var res = 1
  while e > 0 {
    if e % 2 == 1 {
      res = modMulSimple(res, b, modVal)
    }
    b = modMulSimple(b, b, modVal)
    e = floor(e / 2)
  }
  return res
}

// Binomial coefficient C(n, k) mod prime using Fermat's Little Theorem (modVal prime, <= 10^9+9).
export fn nCrMod(n: int, k: int, modVal: int) -> int {
  if modVal <= 1 {
    throw "ValueError: nCrMod modulus must be > 1"
  }
  if n < 0 or k < 0 or k > n {
    return 0
  }
  var r = k < n - k ? k : n - k
  var num = 1
  var den = 1
  var i = 0
  while i < r {
    num = (num * ((n - i) % modVal)) % modVal
    den = (den * ((i + 1) % modVal)) % modVal
    i += 1
  }
  var inv = modPowSimple(den, modVal - 2, modVal)
  return (num * inv) % modVal
}

// k-Permutations count P(n, k) = n! / (n-k)!. Time: O(k).
export fn nPr(n: int, k: int) -> int {
  if n < 0 or k < 0 or k > n {
    return 0
  }
  var res = 1
  var i = 0
  while i < k {
    res = res * (n - i)
    i += 1
  }
  return res
}

// n-th Catalan number C_n = C(2n, n) / (n + 1). Time: O(n).
export fn catalan(n: int) -> int {
  if n < 0 {
    throw "ValueError: catalan requires non-negative integer"
  }
  return floor(nCr(2 * n, n) / (n + 1))
}

// Number of derangements !n (permutations with no fixed points). Time: O(n), Space: O(1).
export fn derangements(n: int) -> int {
  if n < 0 {
    throw "ValueError: derangements requires non-negative integer"
  }
  if n == 0 {
    return 1
  }
  if n == 1 {
    return 0
  }
  var d0 = 1
  var d1 = 0
  var i = 2
  while i <= n {
    var nxt = (i - 1) * (d0 + d1)
    d0 = d1
    d1 = nxt
    i += 1
  }
  return d1
}

// Stirling numbers of the second kind S(n, k): ways to partition n elements into k non-empty subsets. Time: O(n * k).
export fn stirlingSecond(n: int, k: int) -> int {
  if n < 0 or k < 0 or k > n {
    return 0
  }
  if n == 0 and k == 0 {
    return 1
  }
  if k == 0 {
    return 0
  }
  var prevRow = []
  var j = 0
  while j <= k {
    prevRow.push(j == 0 ? 1 : 0)
    j += 1
  }
  var i = 1
  while i <= n {
    var curRow = [0]
    j = 1
    while j <= k {
      curRow.push(j * prevRow[j] + prevRow[j - 1])
      j += 1
    }
    prevRow = curRow
    i += 1
  }
  return prevRow[k]
}

fn permuteBacktrack(arr: array, used: array, current: array, out: array) -> void {
  var n = len(arr)
  if len(current) == n {
    out.push(current.clone())
    return
  }
  var i = 0
  while i < n {
    if !used[i] {
      used[i] = true
      current.push(arr[i])
      permuteBacktrack(arr, used, current, out)
      current.pop()
      used[i] = false
    }
    i += 1
  }
}

// Generates all permutations of items in array. Time: O(n * n!).
export fn permutations(arr: array) -> array {
  var n = len(arr)
  if n > 8 {
    throw "RangeError: permutations array size exceeds safe backtracking cap (8)"
  }
  var used = []
  var i = 0
  while i < n {
    used.push(false)
    i += 1
  }
  var out = []
  permuteBacktrack(arr, used, [], out)
  return out
}

fn combineBacktrack(arr: array, startIdx: int, k: int, current: array, out: array) -> void {
  if len(current) == k {
    out.push(current.clone())
    return
  }
  var n = len(arr)
  var needed = k - len(current)
  var i = startIdx
  while i <= n - needed {
    current.push(arr[i])
    combineBacktrack(arr, i + 1, k, current, out)
    current.pop()
    i += 1
  }
}

// Generates all k-element combinations of array elements.
export fn combinations(arr: array, k: int) -> array {
  var n = len(arr)
  if k < 0 or k > n {
    return []
  }
  if k == 0 {
    return [[]]
  }
  var out = []
  combineBacktrack(arr, 0, k, [], out)
  return out
}

fn subsetsBacktrack(arr: array, idx: int, current: array, out: array) -> void {
  out.push(current.clone())
  var n = len(arr)
  var i = idx
  while i < n {
    current.push(arr[i])
    subsetsBacktrack(arr, i + 1, current, out)
    current.pop()
    i += 1
  }
}

// Generates power set (all subsets) of array elements. Time: O(n * 2^n).
export fn subsets(arr: array) -> array {
  if len(arr) > 15 {
    throw "RangeError: subsets size exceeds safe cap (15)"
  }
  var out = []
  subsetsBacktrack(arr, 0, [], out)
  return out
}

fn parensBacktrack(openCnt: int, closeCnt: int, n: int, cur: str, out: array) -> void {
  if len(cur) == n * 2 {
    out.push(cur)
    return
  }
  if openCnt < n {
    parensBacktrack(openCnt + 1, closeCnt, n, cur + "(", out)
  }
  if closeCnt < openCnt {
    parensBacktrack(openCnt, closeCnt + 1, n, cur + ")", out)
  }
}

// Generates all balanced strings of n pairs of parentheses.
export fn generateParentheses(n: int) -> array {
  if n < 0 {
    throw "ValueError: generateParentheses requires n >= 0"
  }
  if n > 10 {
    throw "RangeError: generateParentheses n exceeds safe cap (10)"
  }
  var out = []
  parensBacktrack(0, 0, floor(n), "", out)
  return out
}

fn nQueensBacktrack(row: int, n: int, cols: array, diag1: array, diag2: array, board: array, solutions: array, collectBoards: bool, countBox: array) -> void {
  if row == n {
    countBox[0] = countBox[0] + 1
    if collectBoards {
      solutions.push(board.clone())
    }
    return
  }
  var col = 0
  while col < n {
    var d1 = row - col + (n - 1)
    var d2 = row + col
    if !cols[col] and !diag1[d1] and !diag2[d2] {
      cols[col] = true
      diag1[d1] = true
      diag2[d2] = true
      board.push(col)
      nQueensBacktrack(row + 1, n, cols, diag1, diag2, board, solutions, collectBoards, countBox)
      board.pop()
      cols[col] = false
      diag1[d1] = false
      diag2[d2] = false
    }
    col += 1
  }
}

// Counts valid solutions to the N-Queens problem.
export fn nQueensCount(n: int) -> int {
  if n < 0 {
    throw "ValueError: nQueensCount requires n >= 0"
  }
  if n == 0 {
    return 1
  }
  var sz = floor(n)
  var cols = []
  var d1 = []
  var d2 = []
  var i = 0
  while i < sz {
    cols.push(false)
    i += 1
  }
  i = 0
  while i < sz * 2 {
    d1.push(false)
    d2.push(false)
    i += 1
  }
  var countBox = [0]
  nQueensBacktrack(0, sz, cols, d1, d2, [], [], false, countBox)
  return countBox[0]
}

// Returns all solutions to N-Queens where each solution is array of column indices per row.
export fn nQueensSolve(n: int) -> array {
  if n < 0 {
    throw "ValueError: nQueensSolve requires n >= 0"
  }
  if n > 10 {
    throw "RangeError: nQueensSolve enumerates exponential solutions (cap n <= 10)"
  }
  if n == 0 {
    return [[]]
  }
  var sz = floor(n)
  var cols = []
  var d1 = []
  var d2 = []
  var i = 0
  while i < sz {
    cols.push(false)
    i += 1
  }
  i = 0
  while i < sz * 2 {
    d1.push(false)
    d2.push(false)
    i += 1
  }
  var sols = []
  var countBox = [0]
  nQueensBacktrack(0, sz, cols, d1, d2, [], sols, true, countBox)
  return sols
}

fn subsetSumBacktrack(sortedNums: array, idx: int, rem: number, current: array, out: array) -> void {
  if rem == 0 {
    out.push(current.clone())
    return
  }
  var n = len(sortedNums)
  var i = idx
  while i < n {
    if i > idx and sortedNums[i] == sortedNums[i - 1] {
      i += 1
      continue
    }
    if sortedNums[i] > rem {
      break
    }
    current.push(sortedNums[i])
    subsetSumBacktrack(sortedNums, i + 1, rem - sortedNums[i], current, out)
    current.pop()
    i += 1
  }
}

// Finds all unique subsets of non-negative numbers summing to target via pruning backtracking.
export fn subsetSumSolutions(nums: array, target: number) -> array {
  var sorted = nums.clone()
  sorted.sort((a, b) => a - b)
  var out = []
  subsetSumBacktrack(sorted, 0, target, [], out)
  return out
}

fn graphColorRec(v: int, n: int, adjMatrix: array, mColors: int, assign: array) -> bool {
  if v == n {
    return true
  }
  var c = 1
  while c <= mColors {
    var safe = true
    var u = 0
    while u < n {
      if adjMatrix[v][u] != 0 and assign[u] == c {
        safe = false
        break
      }
      u += 1
    }
    if safe {
      assign[v] = c
      if graphColorRec(v + 1, n, adjMatrix, mColors, assign) {
        return true
      }
      assign[v] = 0
    }
    c += 1
  }
  return false
}

// m-Graph Coloring solver on adjacency matrix. Returns { solvable, colors } (1..m).
export fn graphColoring(adjMatrix: array, maxColors: int) -> dict {
  var n = len(adjMatrix)
  if maxColors < 0 {
    throw "ValueError: maxColors must be non-negative"
  }
  var assign = []
  var i = 0
  while i < n {
    assign.push(0)
    i += 1
  }
  if n == 0 {
    return { solvable: true, colors: [] }
  }
  if maxColors == 0 {
    return { solvable: false, colors: [] }
  }
  var ok = graphColorRec(0, n, adjMatrix, floor(maxColors), assign)
  return { solvable: ok, colors: ok ? assign : [] }
}

// Returns n-th (0-indexed) row of Pascal's Triangle. Time: O(n).
export fn pascalsRow(n: int) -> array {
  var rowIdx = floor(n)
  if rowIdx < 0 {
    throw "ValueError: pascalsRow requires non-negative index"
  }
  var row = [1]
  var k = 1
  while k <= rowIdx {
    var prevVal = row[k - 1]
    row.push(floor((prevVal * (rowIdx - k + 1)) / k))
    k += 1
  }
  return row
}

// Returns the first numRows rows of Pascal's Triangle. Time: O(numRows^2).
export fn pascalsTriangle(numRows: int) -> array {
  var rCount = floor(numRows)
  if rCount < 0 {
    throw "ValueError: pascalsTriangle requires non-negative row count"
  }
  var tri = []
  var i = 0
  while i < rCount {
    var cur = []
    var j = 0
    while j <= i {
      if j == 0 or j == i {
        cur.push(1)
      } else {
        cur.push(tri[i - 1][j - 1] + tri[i - 1][j])
      }
      j += 1
    }
    tri.push(cur)
    i += 1
  }
  return tri
}

fn allCombosRec(n: int, k: int, startCursor: int, current: array, acc: array) -> void {
  if k == 0 {
    if len(current) > 0 {
      var copy = []
      var idx = 0
      var sz = len(current)
      while idx < sz {
        copy.push(current[idx])
        idx += 1
      }
      acc.push(copy)
    }
    return
  }
  var endCursor = n - k + 2
  var i = startCursor
  while i < endCursor {
    current.push(i)
    allCombosRec(n, k - 1, i + 1, current, acc)
    current.pop()
    i += 1
  }
}

// Generates all unique combinations of size k out of numbers 1 to n via backtracking.
export fn allCombinationsOfSizeK(n: int, k: int) -> array {
  var total = floor(n)
  var size = floor(k)
  if size < 0 or total < 0 or size > total {
    return []
  }
  var acc = []
  var cur = []
  allCombosRec(total, size, 1, cur, acc)
  return acc
}
`;
