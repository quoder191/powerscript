/**
 * Native PowerScript Standard Library: stdlib/number_theory
 * Mathematics & number theory algorithms implemented in native PowerScript.
 */
export const NUMBER_THEORY_STDLIB_SOURCE = `
// stdlib/number_theory — Number Theory & Modular Arithmetic in Native PowerScript

fn absInt(x: int) -> int {
  return x < 0 ? -x : x
}

// Euclidean Greatest Common Divisor. Time: O(log min(a, b)).
export fn gcd(a: int, b: int) -> int {
  var x = absInt(floor(a))
  var y = absInt(floor(b))
  while y != 0 {
    var t = x % y
    x = y
    y = t
  }
  return x
}

// Least Common Multiple. Time: O(log min(a, b)).
export fn lcm(a: int, b: int) -> int {
  var xa = absInt(floor(a))
  var xb = absInt(floor(b))
  if xa == 0 or xb == 0 {
    return 0
  }
  return floor(xa / gcd(xa, xb)) * xb
}

// Extended Euclidean Algorithm: returns { g, x, y } satisfying a*x + b*y = g.
export fn extendedGcd(a: int, b: int) -> dict {
  var oldR = floor(a)
  var r = floor(b)
  var oldS = 1
  var s = 0
  var oldT = 0
  var t = 1
  while r != 0 {
    var q = floor(oldR / r)
    var tmpR = r
    r = oldR - q * r
    oldR = tmpR

    var tmpS = s
    s = oldS - q * s
    oldS = tmpS

    var tmpT = t
    t = oldT - q * t
    oldT = tmpT
  }
  if oldR < 0 {
    return { g: -oldR, x: -oldS, y: -oldT }
  }
  return { g: oldR, x: oldS, y: oldT }
}

// Canonical non-negative modulo reduction.
export fn modAdd(a: int, b: int, m: int) -> int {
  if m <= 0 {
    throw "ValueError: Modulus must be positive"
  }
  return (((a % m) + (b % m)) % m + m) % m
}

export fn modSub(a: int, b: int, m: int) -> int {
  if m <= 0 {
    throw "ValueError: Modulus must be positive"
  }
  return (((a % m) - (b % m)) % m + m) % m
}

// Overflow-safe 53-bit Russian Peasant modular multiplication. Time: O(log b).
export fn modMul(a: int, b: int, m: int) -> int {
  if m <= 0 {
    throw "ValueError: Modulus must be positive"
  }
  var x = ((floor(a) % m) + m) % m
  var y = ((floor(b) % m) + m) % m
  var res = 0
  while y > 0 {
    if y % 2 == 1 {
      res = (res + x) % m
    }
    x = (x * 2) % m
    y = floor(y / 2)
  }
  return res
}

// Binary modular exponentiation (base^exp mod m). Time: O(log exp).
export fn modPow(baseVal: int, expVal: int, m: int) -> int {
  if m <= 0 {
    throw "ValueError: Modulus must be positive"
  }
  if expVal < 0 {
    throw "ValueError: modPow exponent must be non-negative"
  }
  if m == 1 {
    return 0
  }
  var res = 1
  var b = ((floor(baseVal) % m) + m) % m
  var e = floor(expVal)
  while e > 0 {
    if e % 2 == 1 {
      res = modMul(res, b, m)
    }
    b = modMul(b, b, m)
    e = floor(e / 2)
  }
  return res
}

// Modular multiplicative inverse via Extended GCD. Throws if gcd(a, m) != 1.
export fn modInverse(a: int, m: int) -> int {
  if m <= 1 {
    throw "ValueError: modInverse requires modulus > 1"
  }
  var eg = extendedGcd(a, m)
  if eg.g != 1 {
    throw "MathError: Modular inverse does not exist (not coprime)"
  }
  return ((eg.x % m) + m) % m
}

// Chinese Remainder Theorem solver for system x === remainders[i] (mod moduli[i]).
// Handles arbitrary moduli (coprime or compatible non-coprime). Returns { x, mod }.
export fn crt(remainders: array, moduli: array) -> dict {
  var n = len(remainders)
  if n != len(moduli) or n == 0 {
    throw "ValueError: crt requires non-empty equal-length remainders and moduli arrays"
  }
  var curR = ((floor(remainders[0]) % moduli[0]) + moduli[0]) % moduli[0]
  var curM = floor(moduli[0])
  if curM <= 0 {
    throw "ValueError: crt moduli must be positive"
  }
  var i = 1
  while i < n {
    var r2 = floor(remainders[i])
    var m2 = floor(moduli[i])
    if m2 <= 0 {
      throw "ValueError: crt moduli must be positive"
    }
    var eg = extendedGcd(curM, m2)
    var diff = r2 - curR
    if diff % eg.g != 0 {
      throw "MathError: No solution exists for CRT congruence system"
    }
    var lcmM = floor(curM / eg.g) * m2
    var m2Step = floor(m2 / eg.g)
    var k = modMul(floor(diff / eg.g), ((eg.x % m2Step) + m2Step) % m2Step, m2Step)
    curR = ((curR + curM * k) % lcmM + lcmM) % lcmM
    curM = lcmM
    i += 1
  }
  return { x: curR, mod: curM }
}

// Deterministic 6k+-1 primality test. Time: O(sqrt(n)).
export fn isPrime(n: int) -> bool {
  var v = floor(n)
  if v != n or v < 2 {
    return false
  }
  if v == 2 or v == 3 {
    return true
  }
  if v % 2 == 0 or v % 3 == 0 {
    return false
  }
  var i = 5
  while i * i <= v {
    if v % i == 0 or v % (i + 2) == 0 {
      return false
    }
    i += 6
  }
  return true
}

// Sieve of Eratosthenes generating all primes <= limit. Time: O(n log log n).
export fn sieveEratosthenes(limit: int) -> array {
  var lim = floor(limit)
  if lim < 2 {
    return []
  }
  if lim > 1000000 {
    throw "RangeError: sieveEratosthenes limit exceeds safe memory cap (1000000)"
  }
  var isComp = []
  var i = 0
  while i <= lim {
    isComp.push(false)
    i += 1
  }
  var p = 2
  while p * p <= lim {
    if !isComp[p] {
      var m = p * p
      while m <= lim {
        isComp[m] = true
        m += p
      }
    }
    p += 1
  }
  var primes = []
  var k = 2
  while k <= lim {
    if !isComp[k] {
      primes.push(k)
    }
    k += 1
  }
  return primes
}

// Prime factorization returning array of { prime, power } sorted by prime ascending.
export fn primeFactorization(n: int) -> array {
  var v = floor(n)
  if v < 1 {
    throw "ValueError: primeFactorization requires positive integer >= 1"
  }
  var res = []
  var cnt = 0
  while v % 2 == 0 {
    v = floor(v / 2)
    cnt += 1
  }
  if cnt > 0 {
    res.push({ prime: 2, power: cnt })
  }
  var d = 3
  while d * d <= v {
    var c = 0
    while v % d == 0 {
      v = floor(v / d)
      c += 1
    }
    if c > 0 {
      res.push({ prime: d, power: c })
    }
    d += 2
  }
  if v > 1 {
    res.push({ prime: v, power: 1 })
  }
  return res
}

// Flat prime factor list (with multiplicity). Time: O(sqrt(n)).
export fn primeFactors(n: int) -> array {
  var pairs = primeFactorization(n)
  var out = []
  var i = 0
  while i < len(pairs) {
    var p = pairs[i].prime
    var c = pairs[i].power
    var r = 0
    while r < c {
      out.push(p)
      r += 1
    }
    i += 1
  }
  return out
}

// All positive divisors of n sorted ascending. Time: O(sqrt(n) + d log d).
export fn divisors(n: int) -> array {
  var v = floor(n)
  if v <= 0 {
    throw "ValueError: divisors requires positive integer >= 1"
  }
  var small = []
  var large = []
  var i = 1
  while i * i <= v {
    if v % i == 0 {
      small.push(i)
      var other = floor(v / i)
      if other != i {
        large.push(other)
      }
    }
    i += 1
  }
  var k = len(large) - 1
  while k >= 0 {
    small.push(large[k])
    k -= 1
  }
  return small
}

// Sum of positive divisors of n. Time: O(sqrt(n)).
export fn sumOfDivisors(n: int) -> int {
  var divs = divisors(n)
  var total = 0
  var i = 0
  while i < len(divs) {
    total = total + divs[i]
    i += 1
  }
  return total
}

// Euler's Totient Function phi(n). Time: O(sqrt(n)).
export fn eulerPhi(n: int) -> int {
  var v = floor(n)
  if v <= 0 {
    throw "ValueError: eulerPhi requires positive integer"
  }
  var res = v
  var p = 2
  while p * p <= v {
    if v % p == 0 {
      while v % p == 0 {
        v = floor(v / p)
      }
      res = res - floor(res / p)
    }
    p += 1
  }
  if v > 1 {
    res = res - floor(res / v)
  }
  return res
}

// Computes phi[0..n] for all integers 0..n using sieve. Time: O(n log log n).
export fn totientSieve(n: int) -> array {
  var lim = floor(n)
  if lim < 0 {
    throw "ValueError: totientSieve requires non-negative limit"
  }
  var phi = []
  var i = 0
  while i <= lim {
    phi.push(i)
    i += 1
  }
  i = 2
  while i <= lim {
    if phi[i] == i {
      var j = i
      while j <= lim {
        phi[j] = phi[j] - floor(phi[j] / i)
        j += i
      }
    }
    i += 1
  }
  return phi
}

fn fibDoublingPair(n: int, modVal: int) -> array {
  if n == 0 {
    return [0, 1]
  }
  var pair = fibDoublingPair(floor(n / 2), modVal)
  var a = pair[0]
  var b = pair[1]
  var twoB = (2 * b) % modVal
  var diff = ((twoB - a) % modVal + modVal) % modVal
  var c = modMul(a, diff, modVal)
  var d = (modMul(a, a, modVal) + modMul(b, b, modVal)) % modVal
  if n % 2 == 0 {
    return [c, d]
  }
  return [d, (c + d) % modVal]
}

// Fast-Doubling Fibonacci modulo m. Time: O(log n).
export fn fibFastDoubling(n: int, modVal: int = 1000000007) -> int {
  if n < 0 {
    throw "ValueError: fibFastDoubling requires non-negative n"
  }
  if modVal <= 0 {
    throw "ValueError: fibFastDoubling modulus must be positive"
  }
  return fibDoublingPair(floor(n), floor(modVal))[0]
}

// Exact integer floor(sqrt(n)) via binary search. Time: O(log n).
export fn intSqrt(n: int) -> int {
  var v = floor(n)
  if v < 0 {
    throw "ValueError: intSqrt requires non-negative integer"
  }
  if v < 2 {
    return v
  }
  var lo = 1
  var hi = v
  var ans = 1
  while lo <= hi {
    var mid = lo + floor((hi - lo) / 2)
    if mid <= floor(v / mid) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

// First count ugly (Hamming 2-3-5) numbers starting at 1. Time: O(count).
export fn uglyNumbers(count: int) -> array {
  var n = floor(count)
  if n < 0 {
    throw "ValueError: uglyNumbers count must be non-negative"
  }
  if n == 0 {
    return []
  }
  var seq = [1]
  var i2 = 0
  var i3 = 0
  var i5 = 0
  while len(seq) < n {
    var n2 = seq[i2] * 2
    var n3 = seq[i3] * 3
    var n5 = seq[i5] * 5
    var nextVal = n2 < n3 ? n2 : n3
    if n5 < nextVal {
      nextVal = n5
    }
    seq.push(nextVal)
    if nextVal == n2 {
      i2 += 1
    }
    if nextVal == n3 {
      i3 += 1
    }
    if nextVal == n5 {
      i5 += 1
    }
  }
  return seq
}

// 1-indexed n-th ugly (Hamming) number. Time: O(n).
export fn nthUglyNumber(n: int) -> int {
  if n < 1 {
    throw "ValueError: nthUglyNumber requires n >= 1"
  }
  var seq = uglyNumbers(n)
  return seq[len(seq) - 1]
}

// Sum of proper divisors of positive integer n (excluding n itself). Time: O(sqrt(n)).
export fn aliquotSum(n: int) -> int {
  var v = floor(n)
  if v <= 0 {
    throw "ValueError: aliquotSum requires positive integer >= 1"
  }
  return sumOfDivisors(v) - v
}

// True iff n equals the sum of its proper divisors (e.g. 6, 28, 496).
export fn isPerfectNumber(n: int) -> bool {
  var v = floor(n)
  if v <= 1 or v != n {
    return false
  }
  return aliquotSum(v) == v
}

// True iff n is a narcissistic/Armstrong number in base 10.
export fn isArmstrongNumber(n: int) -> bool {
  var v = floor(n)
  if v < 0 or v != n {
    return false
  }
  var s = toStr(v)
  var k = len(s)
  var total = 0
  var tmp = v
  while tmp > 0 {
    var d = tmp % 10
    total = total + pow(d, k)
    tmp = floor(tmp / 10)
  }
  if v == 0 {
    return true
  }
  return total == v
}

// True iff n is divisible by no square > 1. Time: O(sqrt(n)).
export fn isSquareFree(n: int) -> bool {
  var v = floor(n)
  if v < 1 or v != n {
    return false
  }
  if v % 4 == 0 {
    return false
  }
  var d = 3
  while d * d <= v {
    if v % (d * d) == 0 {
      return false
    }
    d += 2
  }
  return true
}

// Iterative double factorial n!! = n * (n - 2) * ... Time: O(n).
export fn doubleFactorial(n: int) -> int {
  var v = floor(n)
  if v < 0 {
    throw "ValueError: doubleFactorial requires non-negative integer"
  }
  var res = 1
  var cur = v
  while cur > 1 {
    res = res * cur
    cur -= 2
  }
  return res
}

// Sum of decimal digits of |n|. Time: O(log10 n).
export fn digitSum(n: int) -> int {
  var v = absInt(floor(n))
  var total = 0
  while v > 0 {
    total = total + (v % 10)
    v = floor(v / 10)
  }
  return total
}

// True iff non-negative integer n reads identically forward and backward in base 10.
export fn isPalindromeNumber(n: int) -> bool {
  var v = floor(n)
  if v < 0 or v != n {
    return false
  }
  var orig = v
  var rev = 0
  while v > 0 {
    rev = rev * 10 + (v % 10)
    v = floor(v / 10)
  }
  return orig == rev
}

// Zeller's Congruence weekday index (0 = Sunday .. 6 = Saturday) for Gregorian or Julian calendar dates.
export fn zellerWeekday(year: int, month: int, day: int, isJulian: bool = false) -> int {
  var y = floor(year)
  var m = floor(month)
  var d = floor(day)
  if y < 1 or y != year {
    throw "ValueError: zellerWeekday year must be positive integer"
  }
  if m < 1 or m > 12 or m != month {
    throw "ValueError: zellerWeekday month must be integer in 1..12"
  }
  if d < 1 or d > 31 or d != day {
    throw "ValueError: zellerWeekday day must be integer in 1..31"
  }
  if m < 3 {
    m += 12
    y -= 1
  }
  var century = floor(y / 100)
  var k = y % 100
  var h = 0
  if isJulian {
    h = (d + floor((13 * (m + 1)) / 5) + k + floor(k / 4) + 5 + 6 * century) % 7
  } else {
    h = (d + floor((13 * (m + 1)) / 5) + k + floor(k / 4) + floor(century / 4) + 5 * century) % 7
  }
  return (h + 6) % 7
}

// Juggler Sequence: a_{k+1} = floor(sqrt(a_k)) if even, floor(sqrt(a_k^3)) if odd. Returns nth term.
export fn jugglerSequence(start: int, n: int) -> int {
  var k = floor(start)
  if k < 0 {
    throw "ValueError: jugglerSequence start must be non-negative"
  }
  var i = 0
  while i < n {
    if k % 2 == 0 {
      k = floor(sqrt(k))
    } else {
      k = floor(pow(k, 1.5))
    }
    i += 1
  }
  return k
}

// Generates the first 'count' terms of the Juggler sequence starting at 'start'.
export fn jugglerSequenceTerms(start: int, count: int) -> array {
  var out = []
  var k = floor(start)
  if k < 0 or count < 0 {
    throw "ValueError: jugglerSequenceTerms invalid bounds"
  }
  var i = 0
  while i < count {
    out.push(k)
    if k % 2 == 0 {
      k = floor(sqrt(k))
    } else {
      k = floor(pow(k, 1.5))
    }
    i += 1
  }
  return out
}

// Checks if n is a pronic (oblong) number: n = k * (k + 1).
export fn isPronicNumber(n: int) -> bool {
  var v = floor(n)
  if v < 0 or v != n {
    return false
  }
  if v == 0 {
    return true
  }
  var root = floor(sqrt(v))
  return root * (root + 1) == v
}

export fn pronicNumber(n: int) -> bool {
  return isPronicNumber(n)
}

// Checks if an integer is a perfect cube.
export fn isPerfectCube(n: int) -> bool {
  var v = floor(n)
  if v != n {
    return false
  }
  if v == 0 {
    return true
  }
  var sign = v < 0 ? -1 : 1
  var absVal = v < 0 ? -v : v
  var root = round(pow(absVal, 1 / 3))
  return root * root * root == absVal
}

export fn perfectCube(n: int) -> bool {
  return isPerfectCube(n)
}

// Returns the sign of a number: 1 for positive, 0 for zero, -1 for negative.
export fn signum(num: number) -> int {
  if num == 0 {
    return 0
  }
  if num > 0 {
    return 1
  }
  return -1
}

// Calculates nth hexagonal number: h_n = n * (2n - 1).
export fn nthHexagonalNumber(n: int) -> int {
  var v = floor(n)
  return v * (2 * v - 1)
}

// Generates the first n hexagonal numbers.
export fn hexagonalNumbers(n: int) -> array {
  var count = floor(n)
  if count < 0 {
    throw "ValueError: hexagonalNumbers count must be non-negative"
  }
  var out = []
  var i = 1
  while i <= count {
    out.push(i * (2 * i - 1))
    i += 1
  }
  return out
}

// Checks if an integer x is a hexagonal number: (1 + sqrt(1 + 8x)) / 4 is integer.
export fn isHexagonalNumber(n: int) -> bool {
  var v = floor(n)
  if v <= 0 or v != n {
    return false
  }
  var disc = 1 + 8 * v
  var r = floor(sqrt(disc))
  if r * r != disc {
    return false
  }
  return (1 + r) % 4 == 0
}
`;
