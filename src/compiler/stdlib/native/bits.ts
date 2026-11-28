/**
 * Native PowerScript Standard Library: stdlib/bits
 * 32-bit unsigned/signed bit manipulation & binary encoding algorithms in native PowerScript.
 */
export const BITS_STDLIB_SOURCE = `
// stdlib/bits — Bit Manipulation & Binary Arithmetic in Native PowerScript

const BIT_MASK_32 = 4294967296
const BIT_SIGN_32 = 2147483648

fn intTrunc(x: number) -> int {
  return x >= 0 ? floor(x) : ceil(x)
}

// Converts numeric value to canonical 32-bit unsigned integer [0, 4294967295].
export fn toUint32(n: number) -> int {
  var r = intTrunc(n) % BIT_MASK_32
  if r < 0 {
    r = r + BIT_MASK_32
  }
  return floor(r)
}

// Converts numeric value to canonical 32-bit signed integer [-2147483648, 2147483647].
export fn toInt32(n: number) -> int {
  var u = toUint32(n)
  return u >= BIT_SIGN_32 ? u - BIT_MASK_32 : u
}

fn pow2Bit(pos: int) -> int {
  var p = 1
  var i = 0
  while i < pos {
    p = p * 2
    i += 1
  }
  return p
}

// Bitwise AND returning unsigned 32-bit integer. Time: O(32).
export fn bitAnd(a: number, b: number) -> int {
  var ua = toUint32(a)
  var ub = toUint32(b)
  var res = 0
  var bitVal = 1
  var i = 0
  while i < 32 {
    if (ua % 2) == 1 and (ub % 2) == 1 {
      res = res + bitVal
    }
    ua = floor(ua / 2)
    ub = floor(ub / 2)
    bitVal = bitVal * 2
    i += 1
  }
  return res
}

// Bitwise OR returning unsigned 32-bit integer. Time: O(32).
export fn bitOr(a: number, b: number) -> int {
  var ua = toUint32(a)
  var ub = toUint32(b)
  var res = 0
  var bitVal = 1
  var i = 0
  while i < 32 {
    if (ua % 2) == 1 or (ub % 2) == 1 {
      res = res + bitVal
    }
    ua = floor(ua / 2)
    ub = floor(ub / 2)
    bitVal = bitVal * 2
    i += 1
  }
  return res
}

// Bitwise XOR returning unsigned 32-bit integer. Time: O(32).
export fn bitXor(a: number, b: number) -> int {
  var ua = toUint32(a)
  var ub = toUint32(b)
  var res = 0
  var bitVal = 1
  var i = 0
  while i < 32 {
    if (ua % 2) != (ub % 2) {
      res = res + bitVal
    }
    ua = floor(ua / 2)
    ub = floor(ub / 2)
    bitVal = bitVal * 2
    i += 1
  }
  return res
}

// Bitwise NOT in 32-bit signed domain (~n == -(n + 1) mod 2^32).
export fn bitNot(n: number) -> int {
  return toInt32((BIT_MASK_32 - 1) - toUint32(n))
}

// Logical left shift modulo 2^32 (returns unsigned 32-bit int).
export fn shl(n: number, shift: int) -> int {
  var s = floor(shift) % 32
  if s < 0 {
    s = s + 32
  }
  return (toUint32(n) * pow2Bit(s)) % BIT_MASK_32
}

// Arithmetic right shift preserving sign bit (returns signed 32-bit int).
export fn shr(n: number, shift: int) -> int {
  var s = floor(shift) % 32
  if s < 0 {
    s = s + 32
  }
  if s == 0 {
    return toInt32(n)
  }
  var val = toInt32(n)
  return floor(val / pow2Bit(s))
}

// Zero-fill logical right shift (returns unsigned 32-bit int).
export fn ushr(n: number, shift: int) -> int {
  var s = floor(shift) % 32
  if s < 0 {
    s = s + 32
  }
  return floor(toUint32(n) / pow2Bit(s))
}

fn checkBitPos(pos: int) -> int {
  var p = floor(pos)
  if p < 0 or p >= 32 {
    throw "BoundsError: Bit index must be in range 0..31"
  }
  return p
}

export fn getBit(n: number, pos: int) -> int {
  var p = checkBitPos(pos)
  return floor(toUint32(n) / pow2Bit(p)) % 2
}

export fn setBit(n: number, pos: int) -> int {
  var p = checkBitPos(pos)
  var u = toUint32(n)
  if getBit(u, p) == 1 {
    return u
  }
  return u + pow2Bit(p)
}

export fn clearBit(n: number, pos: int) -> int {
  var p = checkBitPos(pos)
  var u = toUint32(n)
  if getBit(u, p) == 0 {
    return u
  }
  return u - pow2Bit(p)
}

export fn toggleBit(n: number, pos: int) -> int {
  var p = checkBitPos(pos)
  return getBit(n, p) == 1 ? clearBit(n, p) : setBit(n, p)
}

// Count of 1-bits in unsigned 32-bit representation (Brian Kernighan's idea / loop).
export fn popcount(n: number) -> int {
  var u = toUint32(n)
  var count = 0
  while u > 0 {
    if u % 2 == 1 {
      count += 1
    }
    u = floor(u / 2)
  }
  return count
}

// Returns 1 if odd number of set bits, 0 otherwise.
export fn parity(n: number) -> int {
  return popcount(n) % 2
}

// True iff n > 0 and n is an exact power of two.
export fn isPowerOfTwo(n: int) -> bool {
  if n <= 0 or floor(n) != n {
    return false
  }
  var v = floor(n)
  while v > 1 {
    if v % 2 != 0 {
      return false
    }
    v = floor(v / 2)
  }
  return true
}

// Smallest power of two >= n (returns 1 for n <= 1).
export fn nextPowerOfTwo(n: int) -> int {
  if n <= 1 {
    return 1
  }
  var target = ceil(n)
  var p = 1
  while p < target {
    p = p * 2
  }
  return p
}

// Value of lowest set bit (0 if u == 0).
export fn lowestSetBit(n: number) -> int {
  var u = toUint32(n)
  if u == 0 {
    return 0
  }
  var p = 1
  while u % 2 == 0 {
    u = floor(u / 2)
    p = p * 2
  }
  return p
}

// Value of highest set bit in 32-bit representation (0 if u == 0).
export fn highestSetBit(n: number) -> int {
  var u = toUint32(n)
  if u == 0 {
    return 0
  }
  var p = 1
  while floor(u / 2) > 0 {
    u = floor(u / 2)
    p = p * 2
  }
  return p
}

// Number of leading zero bits in 32-bit integer (0..32).
export fn clz32(n: number) -> int {
  var u = toUint32(n)
  if u == 0 {
    return 32
  }
  var bits = 0
  while u > 0 {
    u = floor(u / 2)
    bits += 1
  }
  return 32 - bits
}

// Number of trailing zero bits in 32-bit integer (0..32).
export fn ctz32(n: number) -> int {
  var u = toUint32(n)
  if u == 0 {
    return 32
  }
  var cnt = 0
  while u % 2 == 0 {
    u = floor(u / 2)
    cnt += 1
  }
  return cnt
}

// Minimum number of bits required to represent non-negative integer n.
export fn bitLength(n: int) -> int {
  var v = floor(n)
  if v < 0 {
    v = -v
  }
  if v == 0 {
    return 0
  }
  var lenBits = 0
  while v > 0 {
    v = floor(v / 2)
    lenBits += 1
  }
  return lenBits
}

// Reverses all 32 bits in unsigned 32-bit word.
export fn reverseBits32(n: number) -> int {
  var u = toUint32(n)
  var res = 0
  var i = 0
  while i < 32 {
    res = res * 2 + (u % 2)
    u = floor(u / 2)
    i += 1
  }
  return res
}

// Bit-level Hamming distance between two 32-bit words.
export fn hammingDistance(a: number, b: number) -> int {
  return popcount(bitXor(a, b))
}

fn repeatStr(s: str, count: int) -> str {
  var parts = []
  var i = 0
  while i < count {
    parts.push(s)
    i += 1
  }
  return parts.join("")
}

// Formats integer into fixed-width or minimal binary string.
export fn toBinaryString(n: number, width: int = 0) -> str {
  var u = toUint32(n)
  if u == 0 {
    if width <= 1 {
      return "0"
    }
    return repeatStr("0", width)
  }
  var revDigits = []
  while u > 0 {
    revDigits.push((u % 2) == 1 ? "1" : "0")
    u = floor(u / 2)
  }
  revDigits.reverse()
  var raw = revDigits.join("")
  if width > len(raw) {
    return repeatStr("0", width - len(raw)) + raw
  }
  return raw
}

// Parses a binary bitstring into an unsigned integer.
export fn fromBinaryString(bits: str) -> int {
  var n = len(bits)
  if n == 0 {
    throw "ValueError: fromBinaryString cannot parse empty string"
  }
  var acc = 0
  var i = 0
  while i < n {
    var ch = bits[i]
    if ch != "0" and ch != "1" {
      throw "ValueError: Invalid binary digit in bitstring"
    }
    acc = acc * 2 + (ch == "1" ? 1 : 0)
    i += 1
  }
  return acc
}

// Binary-to-Gray code conversion.
export fn grayCode(n: int) -> int {
  if n < 0 {
    throw "ValueError: grayCode requires non-negative integer"
  }
  var u = floor(n)
  return bitXor(u, floor(u / 2))
}

// Gray-to-Binary decoding.
export fn fromGrayCode(g: int) -> int {
  if g < 0 {
    throw "ValueError: fromGrayCode requires non-negative integer"
  }
  var res = 0
  var cur = toUint32(g)
  while cur > 0 {
    res = bitXor(res, cur)
    cur = floor(cur / 2)
  }
  return res
}

// Arbitrary-length binary string addition ("1011" + "11" -> "1110"). Time: O(max(len(a), len(b))).
export fn addBinaryStrings(a: str, b: str) -> str {
  var i = len(a) - 1
  var j = len(b) - 1
  if i < 0 and j < 0 {
    return "0"
  }
  var carry = 0
  var revDigits = []
  while i >= 0 or j >= 0 or carry > 0 {
    var total = carry
    if i >= 0 {
      var ca = a[i]
      if ca != "0" and ca != "1" {
        throw "ValueError: addBinaryStrings received invalid binary digit"
      }
      total = total + (ca == "1" ? 1 : 0)
      i -= 1
    }
    if j >= 0 {
      var cb = b[j]
      if cb != "0" and cb != "1" {
        throw "ValueError: addBinaryStrings received invalid binary digit"
      }
      total = total + (cb == "1" ? 1 : 0)
      j -= 1
    }
    revDigits.push((total % 2) == 1 ? "1" : "0")
    carry = floor(total / 2)
  }
  revDigits.reverse()
  return revDigits.join("")
}

// True iff n > 0 and n is an exact power of 4 (4^k).
export fn isPowerOfFour(n: int) -> bool {
  return isPowerOfTwo(n) and ((floor(n) - 1) % 3 == 0)
}

// Exact integer floor(log2(n)) for positive integer n >= 1.
export fn intLog2(n: int) -> int {
  var v = floor(n)
  if v < 1 {
    throw "ValueError: intLog2 requires positive value >= 1"
  }
  var lg = 0
  while v >= 2 {
    v = floor(v / 2)
    lg += 1
  }
  return lg
}
`;
