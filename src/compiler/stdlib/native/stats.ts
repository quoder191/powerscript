/**
 * Native PowerScript Standard Library: stdlib/stats
 * Descriptive statistics, regression, numerical calculus, root-finding & linear algebra in native PowerScript.
 */
export const STATS_STDLIB_SOURCE = `
// stdlib/stats — Statistics, Regression, Root-Finding, Numerical Integration & Matrix Math
import { sqrt, abs } from "stdlib/math"
import { mergeSort } from "stdlib/sorting"

// Arithmetic mean. Returns 0 on empty array for backward compatibility. Time: O(n).
export fn mean(arr: array) -> number {
  var n = len(arr)
  if n == 0 {
    return 0
  }
  var total = 0
  var i = 0
  while i < n {
    total = total + arr[i]
    i += 1
  }
  return total / n
}

// Median value of numeric array (0 on empty array). Time: O(n log n).
export fn median(arr: array) -> number {
  var n = len(arr)
  if n == 0 {
    return 0
  }
  var sorted = mergeSort(arr, (a, b) => a < b ? -1 : (a > b ? 1 : 0))
  var mid = floor(n / 2)
  if n % 2 != 0 {
    return sorted[mid]
  }
  return (sorted[mid - 1] + sorted[mid]) / 2
}

// Mode(s) of array sorted by first frequency / smallest tie-break. Returns array of modal values.
export fn mode(arr: array) -> array {
  var n = len(arr)
  if n == 0 {
    return []
  }
  var counts = {}
  var order = []
  var maxFreq = 0
  var i = 0
  while i < n {
    var k = toStr(arr[i])
    if !counts.has(k) {
      counts[k] = { val: arr[i], cnt: 0 }
      order.push(k)
    }
    counts[k].cnt = counts[k].cnt + 1
    if counts[k].cnt > maxFreq {
      maxFreq = counts[k].cnt
    }
    i += 1
  }
  var res = []
  i = 0
  while i < len(order) {
    var entry = counts[order[i]]
    if entry.cnt == maxFreq {
      res.push(entry.val)
    }
    i += 1
  }
  return res
}

// Numeric range (max - min). Returns 0 on empty array. Time: O(n).
export fn rangeSpan(arr: array) -> number {
  var n = len(arr)
  if n == 0 {
    return 0
  }
  var lo = arr[0]
  var hi = arr[0]
  var i = 1
  while i < n {
    if arr[i] < lo {
      lo = arr[i]
    }
    if arr[i] > hi {
      hi = arr[i]
    }
    i += 1
  }
  return hi - lo
}

// Population variance (N denominator) using Welford's two-pass stable algorithm.
export fn variance(arr: array) -> number {
  var n = len(arr)
  if n == 0 {
    return 0
  }
  var m = mean(arr)
  var sumSq = 0
  var i = 0
  while i < n {
    var d = arr[i] - m
    sumSq = sumSq + d * d
    i += 1
  }
  return sumSq / n
}

// Sample variance (N - 1 Bessel-corrected denominator). Throws if len < 2.
export fn sampleVariance(arr: array) -> number {
  var n = len(arr)
  if n < 2 {
    throw "ValueError: sampleVariance requires at least 2 observations"
  }
  var m = mean(arr)
  var sumSq = 0
  var i = 0
  while i < n {
    var d = arr[i] - m
    sumSq = sumSq + d * d
    i += 1
  }
  return sumSq / (n - 1)
}

export fn stddev(arr: array) -> number {
  return sqrt(variance(arr))
}

export fn sampleStddev(arr: array) -> number {
  return sqrt(sampleVariance(arr))
}

// Linear-interpolated quantile for q in [0, 1]. Time: O(n log n).
export fn quantile(arr: array, q: number) -> number {
  var n = len(arr)
  if n == 0 {
    throw "EmptyCollectionError: quantile requires non-empty array"
  }
  if q < 0 or q > 1 {
    throw "ValueError: quantile q must be in [0, 1]"
  }
  var sorted = mergeSort(arr, (a, b) => a < b ? -1 : (a > b ? 1 : 0))
  if n == 1 {
    return sorted[0]
  }
  var pos = q * (n - 1)
  var lo = floor(pos)
  var hi = ceil(pos)
  var frac = pos - lo
  return sorted[lo] * (1 - frac) + sorted[hi] * frac
}

export fn percentile(arr: array, p: number) -> number {
  if p < 0 or p > 100 {
    throw "ValueError: percentile p must be in [0, 100]"
  }
  return quantile(arr, p / 100)
}

export fn iqr(arr: array) -> number {
  return quantile(arr, 0.75) - quantile(arr, 0.25)
}

// Standardizes array into Z-scores (0 if population stddev == 0).
export fn zScores(arr: array) -> array {
  var n = len(arr)
  if n == 0 {
    return []
  }
  var m = mean(arr)
  var sd = stddev(arr)
  var out = []
  var i = 0
  while i < n {
    out.push(sd == 0 ? 0 : (arr[i] - m) / sd)
    i += 1
  }
  return out
}

// Min-max normalizes values into [0, 1].
export fn minMaxNormalize(arr: array) -> array {
  var n = len(arr)
  if n == 0 {
    return []
  }
  var lo = arr[0]
  var hi = arr[0]
  var i = 1
  while i < n {
    if arr[i] < lo {
      lo = arr[i]
    }
    if arr[i] > hi {
      hi = arr[i]
    }
    i += 1
  }
  var span = hi - lo
  var out = []
  i = 0
  while i < n {
    out.push(span == 0 ? 0 : (arr[i] - lo) / span)
    i += 1
  }
  return out
}

// Sample covariance (n - 1) between equal-length arrays xs and ys.
export fn covariance(xs: array, ys: array) -> number {
  var n = len(xs)
  if n != len(ys) or n < 2 {
    throw "ValueError: covariance requires equal-length arrays of length >= 2"
  }
  var mx = mean(xs)
  var my = mean(ys)
  var acc = 0
  var i = 0
  while i < n {
    acc = acc + (xs[i] - mx) * (ys[i] - my)
    i += 1
  }
  return acc / (n - 1)
}

// Pearson correlation coefficient r in [-1, 1].
export fn pearsonCorrelation(xs: array, ys: array) -> number {
  var n = len(xs)
  if n != len(ys) or n < 2 {
    throw "ValueError: pearsonCorrelation requires equal-length arrays of length >= 2"
  }
  var mx = mean(xs)
  var my = mean(ys)
  var num = 0
  var sx = 0
  var sy = 0
  var i = 0
  while i < n {
    var dx = xs[i] - mx
    var dy = ys[i] - my
    num = num + dx * dy
    sx = sx + dx * dx
    sy = sy + dy * dy
    i += 1
  }
  var den = sqrt(sx * sy)
  if den == 0 {
    return 0
  }
  return num / den
}

// Ordinary Least Squares Simple Linear Regression: y = slope * x + intercept. Returns { slope, intercept, r2 }.
export fn linearRegression(xs: array, ys: array) -> dict {
  var n = len(xs)
  if n != len(ys) or n < 2 {
    throw "ValueError: linearRegression requires equal-length arrays of length >= 2"
  }
  var mx = mean(xs)
  var my = mean(ys)
  var sxx = 0
  var sxy = 0
  var syy = 0
  var i = 0
  while i < n {
    var dx = xs[i] - mx
    var dy = ys[i] - my
    sxx = sxx + dx * dx
    sxy = sxy + dx * dy
    syy = syy + dy * dy
    i += 1
  }
  if sxx == 0 {
    throw "MathError: linearRegression x-variance is zero"
  }
  var slope = sxy / sxx
  var intercept = my - slope * mx
  var r2 = syy == 0 ? 1 : (sxy * sxy) / (sxx * syy)
  return { slope: slope, intercept: intercept, r2: r2 }
}

// Horner's method polynomial evaluation: coeffs[0] + coeffs[1]*x + ... + coeffs[k]*x^k. Time: O(k).
export fn polynomialEval(coeffs: array, x: number) -> number {
  var res = 0
  var i = len(coeffs) - 1
  while i >= 0 {
    res = res * x + coeffs[i]
    i -= 1
  }
  return res
}

// Root-finding via Bisection on bracket [lo, hi] where f(lo) and f(hi) have opposite signs.
export fn bisectionRoot(fnTarget: any, lo: number, hi: number, tol: number = 0.00000001, maxIters: int = 100) -> number {
  var fnRef = fnTarget
  var a = lo
  var b = hi
  var fa = fnRef(a)
  var fb = fnRef(b)
  if abs(fa) <= tol {
    return a
  }
  if abs(fb) <= tol {
    return b
  }
  if fa * fb > 0 {
    throw "MathError: bisectionRoot interval endpoints must bracket a sign change"
  }
  var iter = 0
  while iter < maxIters and abs(b - a) > tol {
    var mid = (a + b) / 2
    var fmid = fnRef(mid)
    if abs(fmid) <= tol {
      return mid
    }
    if fa * fmid < 0 {
      b = mid
      fb = fmid
    } else {
      a = mid
      fa = fmid
    }
    iter += 1
  }
  return (a + b) / 2
}

// Root-finding via Newton-Raphson given f(x), derivative fPrime(x), and initial guess x0.
export fn newtonRaphsonRoot(fnTarget: any, fnDeriv: any, x0: number, tol: number = 0.000000001, maxIters: int = 80) -> number {
  var fnRef = fnTarget
  var dfRef = fnDeriv
  var x = x0
  var i = 0
  while i < maxIters {
    var fx = fnRef(x)
    if abs(fx) <= tol {
      return x
    }
    var dfx = dfRef(x)
    if abs(dfx) <= 0.00000000000001 {
      throw "MathError: newtonRaphsonRoot encountered zero derivative"
    }
    var nxt = x - fx / dfx
    if abs(nxt - x) <= tol {
      return nxt
    }
    x = nxt
    i += 1
  }
  return x
}

// Composite Trapezoidal Rule numerical definite integral on [a, b] with n subintervals.
export fn trapezoidalIntegrate(fnTarget: any, a: number, b: number, nSteps: int = 100) -> number {
  if nSteps < 1 {
    throw "ValueError: trapezoidalIntegrate requires nSteps >= 1"
  }
  var fnRef = fnTarget
  var n = floor(nSteps)
  var h = (b - a) / n
  var acc = 0.5 * (fnRef(a) + fnRef(b))
  var i = 1
  while i < n {
    acc = acc + fnRef(a + i * h)
    i += 1
  }
  return acc * h
}

// Composite Simpson's 1/3 Rule numerical definite integral on [a, b] (requires even nSteps >= 2).
export fn simpsonIntegrate(fnTarget: any, a: number, b: number, nSteps: int = 100) -> number {
  var n = floor(nSteps)
  if n < 2 or n % 2 != 0 {
    throw "ValueError: simpsonIntegrate requires an even number of subintervals >= 2"
  }
  var fnRef = fnTarget
  var h = (b - a) / n
  var acc = fnRef(a) + fnRef(b)
  var i = 1
  while i < n {
    var coeff = i % 2 == 0 ? 2 : 4
    acc = acc + coeff * fnRef(a + i * h)
    i += 1
  }
  return (acc * h) / 3
}

// Central-difference numerical derivative f'(x).
export fn numericalDerivative(fnTarget: any, x: number, h: number = 0.00001) -> number {
  var fnRef = fnTarget
  return (fnRef(x + h) - fnRef(x - h)) / (2 * h)
}

// Vector dot product for equal-length numeric arrays.
export fn dotProduct(a: array, b: array) -> number {
  var n = len(a)
  if n != len(b) {
    throw "ValueError: dotProduct requires equal-length vectors"
  }
  var acc = 0
  var i = 0
  while i < n {
    acc = acc + a[i] * b[i]
    i += 1
  }
  return acc
}

// Transposes rectangular 2D matrix A (m x n -> n x m).
export fn matrixTranspose(mat: array) -> array {
  var rows = len(mat)
  if rows == 0 {
    return []
  }
  var cols = len(mat[0])
  var out = []
  var c = 0
  while c < cols {
    var rowArr = []
    var r = 0
    while r < rows {
      rowArr.push(mat[r][c])
      r += 1
    }
    out.push(rowArr)
    c += 1
  }
  return out
}

// Matrix multiplication A (m x k) * B (k x n) -> C (m x n). Time: O(m * k * n).
export fn matrixMultiply(a: array, b: array) -> array {
  var rowsA = len(a)
  var rowsB = len(b)
  if rowsA == 0 or rowsB == 0 {
    throw "ValueError: matrixMultiply matrices must be non-empty"
  }
  var colsA = len(a[0])
  var colsB = len(b[0])
  if colsA != rowsB {
    throw "DimensionError: matrixMultiply inner dimensions mismatch"
  }
  var out = []
  var i = 0
  while i < rowsA {
    var rowArr = []
    var j = 0
    while j < colsB {
      var acc = 0
      var k = 0
      while k < colsA {
        acc = acc + a[i][k] * b[k][j]
        k += 1
      }
      rowArr.push(acc)
      j += 1
    }
    out.push(rowArr)
    i += 1
  }
  return out
}

// Solves linear system Ax = b from n x (n+1) augmented matrix via Gaussian Elimination with partial pivoting.
export fn gaussianElimination(augMatrix: array) -> array {
  var n = len(augMatrix)
  if n == 0 {
    return []
  }
  var m = []
  var r = 0
  while r < n {
    if len(augMatrix[r]) != n + 1 {
      throw "DimensionError: gaussianElimination expects n x (n + 1) augmented matrix"
    }
    var rowCopy = []
    var c = 0
    while c <= n {
      rowCopy.push(augMatrix[r][c])
      c += 1
    }
    m.push(rowCopy)
    r += 1
  }
  var row = 0
  while row < n {
    var pivotRow = row
    var cand = row + 1
    while cand < n {
      if abs(m[cand][row]) > abs(m[pivotRow][row]) {
        pivotRow = cand
      }
      cand += 1
    }
    if abs(m[pivotRow][row]) <= 0.000000000001 {
      throw "MathError: gaussianElimination encountered singular matrix (zero pivot)"
    }
    if pivotRow != row {
      var col = row
      while col <= n {
        var tmp = m[row][col]
        m[row][col] = m[pivotRow][col]
        m[pivotRow][col] = tmp
        col += 1
      }
    }
    var elimRow = row + 1
    while elimRow < n {
      var factor = m[elimRow][row] / m[row][row]
      var k = row
      while k <= n {
        m[elimRow][k] = m[elimRow][k] - factor * m[row][k]
        k += 1
      }
      elimRow += 1
    }
    row += 1
  }
  var sol = []
  r = 0
  while r < n {
    sol.push(0)
    r += 1
  }
  var backRow = n - 1
  while backRow >= 0 {
    var rhsSum = 0
    var colIdx = backRow + 1
    while colIdx < n {
      rhsSum = rhsSum + m[backRow][colIdx] * sol[colIdx]
      colIdx += 1
    }
    sol[backRow] = (m[backRow][n] - rhsSum) / m[backRow][backRow]
    backRow -= 1
  }
  return sol
}
`;
