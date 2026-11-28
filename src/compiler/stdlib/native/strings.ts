/**
 * Native PowerScript Standard Library: stdlib/strings
 * String processing & pattern matching algorithms in native PowerScript.
 */
export const STRINGS_STDLIB_SOURCE = `
// stdlib/strings — Pattern Matching, Palindromes, Edit Distance & String Algorithms

// Computes KMP LPS (Longest Proper Prefix which is also Suffix) failure table. Time: O(m).
export fn kmpPrefixTable(pattern: str) -> array {
  var m = len(pattern)
  var lps = []
  var i = 0
  while i < m {
    lps.push(0)
    i += 1
  }
  var lenPref = 0
  var idx = 1
  while idx < m {
    if pattern[idx] == pattern[lenPref] {
      lenPref += 1
      lps[idx] = lenPref
      idx += 1
    } elif lenPref > 0 {
      lenPref = lps[lenPref - 1]
    } else {
      lps[idx] = 0
      idx += 1
    }
  }
  return lps
}

// Knuth-Morris-Pratt exact substring search returning all match start indices. Time: O(n + m).
export fn kmpSearch(textStr: str, pattern: str) -> array {
  var n = len(textStr)
  var m = len(pattern)
  if m == 0 or m > n {
    return []
  }
  var lps = kmpPrefixTable(pattern)
  var matches = []
  var i = 0
  var j = 0
  while i < n {
    if textStr[i] == pattern[j] {
      i += 1
      j += 1
      if j == m {
        matches.push(i - j)
        j = lps[j - 1]
      }
    } elif j > 0 {
      j = lps[j - 1]
    } else {
      i += 1
    }
  }
  return matches
}

// Z-array computation where Z[i] is LCP length of s and s[i..]. Time: O(n).
export fn zAlgorithm(s: str) -> array {
  var n = len(s)
  if n == 0 {
    return []
  }
  var z = []
  var i = 0
  while i < n {
    z.push(0)
    i += 1
  }
  var l = 0
  var r = 0
  i = 1
  while i < n {
    if i <= r {
      var rem = r - i + 1
      var cand = z[i - l]
      z[i] = rem < cand ? rem : cand
    }
    while i + z[i] < n and s[z[i]] == s[i + z[i]] {
      z[i] = z[i] + 1
    }
    if i + z[i] - 1 > r {
      l = i
      r = i + z[i] - 1
    }
    i += 1
  }
  return z
}

// Pattern matching via Z-Algorithm without sentinel collision. Time: O(n + m).
export fn zSearch(textStr: str, pattern: str) -> array {
  var n = len(textStr)
  var m = len(pattern)
  if m == 0 or m > n {
    return []
  }
  var sep = chr(0)
  var combined = pattern + sep + textStr
  var z = zAlgorithm(combined)
  var matches = []
  var i = m + 1
  var total = len(combined)
  while i < total {
    if z[i] == m {
      matches.push(i - (m + 1))
    }
    i += 1
  }
  return matches
}

// Rabin-Karp rolling-hash substring search with exact collision verification. Avg Time: O(n + m).
export fn rabinKarpSearch(textStr: str, pattern: str) -> array {
  var n = len(textStr)
  var m = len(pattern)
  if m == 0 or m > n {
    return []
  }
  var baseVal = 257
  var modVal = 1000000007
  var hPow = 1
  var i = 0
  while i < m - 1 {
    hPow = (hPow * baseVal) % modVal
    i += 1
  }
  var patHash = 0
  var winHash = 0
  i = 0
  while i < m {
    patHash = (patHash * baseVal + ord(pattern[i])) % modVal
    winHash = (winHash * baseVal + ord(textStr[i])) % modVal
    i += 1
  }
  var matches = []
  var startIdx = 0
  while startIdx <= n - m {
    if patHash == winHash {
      var eq = true
      var k = 0
      while k < m {
        if textStr[startIdx + k] != pattern[k] {
          eq = false
          break
        }
        k += 1
      }
      if eq {
        matches.push(startIdx)
      }
    }
    if startIdx < n - m {
      var lead = (ord(textStr[startIdx]) * hPow) % modVal
      winHash = ((winHash - lead) % modVal + modVal) % modVal
      winHash = (winHash * baseVal + ord(textStr[startIdx + m])) % modVal
    }
    startIdx += 1
  }
  return matches
}

// Manacher's O(n) Longest Palindromic Substring. Time: O(n), Space: O(n).
export fn longestPalindromicSubstring(s: str) -> str {
  var n = len(s)
  if n <= 1 {
    return s
  }
  var trans = ["^"]
  var i = 0
  while i < n {
    trans.push("#")
    trans.push(s[i])
    i += 1
  }
  trans.push("#")
  trans.push("$")
  var tLen = len(trans)
  var p = []
  i = 0
  while i < tLen {
    p.push(0)
    i += 1
  }
  var center = 0
  var rightBound = 0
  var bestLen = 0
  var bestCenter = 0
  i = 1
  while i < tLen - 1 {
    var mirror = 2 * center - i
    if rightBound > i {
      var rem = rightBound - i
      p[i] = rem < p[mirror] ? rem : p[mirror]
    }
    while trans[i + 1 + p[i]] == trans[i - 1 - p[i]] {
      p[i] = p[i] + 1
    }
    if i + p[i] > rightBound {
      center = i
      rightBound = i + p[i]
    }
    if p[i] > bestLen {
      bestLen = p[i]
      bestCenter = i
    }
    i += 1
  }
  var startOrig = floor((bestCenter - bestLen) / 2)
  return s.slice(startOrig, startOrig + bestLen)
}

// Iterative Levenshtein edit distance between two strings using O(min(n, m)) space.
export fn levenshtein(a: str, b: str) -> int {
  var s1 = a
  var s2 = b
  if len(s1) < len(s2) {
    s1 = b
    s2 = a
  }
  var n = len(s1)
  var m = len(s2)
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
      var cost = s1[i - 1] == s2[j - 1] ? 0 : 1
      var delC = prevRow[j] + 1
      var insC = curRow[j - 1] + 1
      var subC = prevRow[j - 1] + cost
      var best = delC < insC ? delC : insC
      if subC < best {
        best = subC
      }
      curRow.push(best)
      j += 1
    }
    prevRow = curRow
    i += 1
  }
  return prevRow[m]
}

// Hamming distance between two equal-length strings. Throws on length mismatch.
export fn hammingStringDistance(a: str, b: str) -> int {
  if len(a) != len(b) {
    throw "ValueError: hammingStringDistance requires equal-length strings"
  }
  var dist = 0
  var i = 0
  var n = len(a)
  while i < n {
    if a[i] != b[i] {
      dist += 1
    }
    i += 1
  }
  return dist
}

// Longest Common Prefix among an array of strings. Time: O(total chars).
export fn longestCommonPrefix(words: array) -> str {
  var n = len(words)
  if n == 0 {
    return ""
  }
  var pref = words[0]
  var i = 1
  while i < n {
    var cur = words[i]
    var maxL = len(pref) < len(cur) ? len(pref) : len(cur)
    var k = 0
    while k < maxL and pref[k] == cur[k] {
      k += 1
    }
    pref = pref.slice(0, k)
    if len(pref) == 0 {
      return ""
    }
    i += 1
  }
  return pref
}

// Checks whether a string reads identically forwards and backwards. Time: O(n).
export fn isPalindrome(s: str) -> bool {
  var l = 0
  var r = len(s) - 1
  while l < r {
    if s[l] != s[r] {
      return false
    }
    l += 1
    r -= 1
  }
  return true
}

// Checks whether two strings are character-frequency anagrams. Time: O(n).
export fn isAnagram(a: str, b: str) -> bool {
  if len(a) != len(b) {
    return false
  }
  var counts = {}
  var i = 0
  var n = len(a)
  while i < n {
    var ch = a[i]
    counts[ch] = (counts.has(ch) ? counts[ch] : 0) + 1
    i += 1
  }
  i = 0
  while i < n {
    var ch = b[i]
    if !counts.has(ch) or counts[ch] <= 0 {
      return false
    }
    counts[ch] = counts[ch] - 1
    i += 1
  }
  return true
}

// Run-Length Encoding returning array of [char, count] pairs (avoids digit ambiguity).
export fn runLengthEncode(s: str) -> array {
  var n = len(s)
  if n == 0 {
    return []
  }
  var out = []
  var curChar = s[0]
  var runLen = 1
  var i = 1
  while i < n {
    if s[i] == curChar {
      runLen += 1
    } else {
      out.push([curChar, runLen])
      curChar = s[i]
      runLen = 1
    }
    i += 1
  }
  out.push([curChar, runLen])
  return out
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

// Decodes pairs produced by runLengthEncode back into a string.
export fn runLengthDecode(pairs: array) -> str {
  var parts = []
  var i = 0
  var n = len(pairs)
  while i < n {
    var pair = pairs[i]
    var ch = pair[0]
    var cnt = floor(pair[1])
    if cnt < 0 {
      throw "ValueError: runLengthDecode run count must be non-negative"
    }
    parts.push(repeatStr(ch, cnt))
    i += 1
  }
  return parts.join("")
}

// Splits text by ASCII whitespace into non-empty tokens. Time: O(n).
export fn tokenizeWords(s: str) -> array {
  var out = []
  var n = len(s)
  var start = -1
  var i = 0
  while i < n {
    var c = ord(s[i])
    var isWs = c == 32 or c == 9 or c == 10 or c == 13
    if !isWs and start == -1 {
      start = i
    } elif isWs and start != -1 {
      out.push(s.slice(start, i))
      start = -1
    }
    i += 1
  }
  if start != -1 {
    out.push(s.slice(start, n))
  }
  return out
}

// Counts whitespace-delimited words in string. Time: O(n).
export fn countWords(s: str) -> int {
  return len(tokenizeWords(s))
}

// Recursively extracts matched bracket segments from outermost to innermost depth.
export fn parseNestedBrackets(textStr: str, openCh: str = "<", closeCh: str = ">") -> array {
  if len(openCh) != 1 or len(closeCh) != 1 or openCh == closeCh {
    throw "ValueError: parseNestedBrackets requires distinct single-character delimiters"
  }
  var out = []
  var depth = 0
  var startIdx = 0
  var i = 0
  var n = len(textStr)
  while i < n {
    var ch = textStr[i]
    if ch == openCh {
      if depth == 0 {
        startIdx = i
      }
      depth += 1
    } elif ch == closeCh {
      if depth == 1 {
        var inner = textStr.slice(startIdx + 1, i)
        out.push(openCh + inner + closeCh)
        var nested = parseNestedBrackets(inner, openCh, closeCh)
        var k = 0
        while k < len(nested) {
          out.push(nested[k])
          k += 1
        }
      }
      if depth > 0 {
        depth -= 1
      }
    }
    i += 1
  }
  return out
}

fn xorSmall(a: int, b: int) -> int {
  var ua = floor(a)
  var ub = floor(b)
  var res = 0
  var bitVal = 1
  var step = 0
  while step < 16 and (ua > 0 or ub > 0) {
    if (ua % 2) != (ub % 2) {
      res = res + bitVal
    }
    ua = floor(ua / 2)
    ub = floor(ub / 2)
    bitVal = bitVal * 2
    step += 1
  }
  return res
}

// Symmetric character-wise XOR cipher (apply twice with same key to decrypt). Time: O(n).
export fn xorCipher(textStr: str, key: int) -> str {
  var k = floor(key) % 65536
  if k < 0 {
    k = k + 65536
  }
  var parts = []
  var i = 0
  var n = len(textStr)
  while i < n {
    parts.push(chr(xorSmall(ord(textStr[i]), k)))
    i += 1
  }
  return parts.join("")
}

// Classic ASCII alphabetic Caesar cipher preserving case & non-letters. Time: O(n).
export fn caesarCipher(textStr: str, shift: int) -> str {
  var s = ((floor(shift) % 26) + 26) % 26
  var parts = []
  var i = 0
  var n = len(textStr)
  while i < n {
    var c = ord(textStr[i])
    if c >= 65 and c <= 90 {
      parts.push(chr(65 + ((c - 65 + s) % 26)))
    } elif c >= 97 and c <= 122 {
      parts.push(chr(97 + ((c - 97 + s) % 26)))
    } else {
      parts.push(textStr[i])
    }
    i += 1
  }
  return parts.join("")
}
`;
