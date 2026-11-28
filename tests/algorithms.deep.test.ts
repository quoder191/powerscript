import {
  compileEasyJS,
  runEasyJS,
  runEasyJSAsync,
  runEasyJSInterpreted,
} from '../src/compiler/index.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function assertDual(source: string, expectedLogs: string[], label: string): Promise<void> {
  const c = compileEasyJS(source, { interactiveAsync: false });
  assert(
    c.success,
    `[${label}] compile failed: ${c.diagnostics.map((d) => `${d.title}: ${d.message} (L${d.line})`).join(' | ')}`
  );

  if (typeof window === 'undefined') {
    const syncRes = runEasyJS(source);
    assert(!syncRes.execution?.error, `[${label}] runEasyJS error: ${syncRes.execution?.error}`);
    assert(
      JSON.stringify(syncRes.execution?.logs) === JSON.stringify(expectedLogs),
      `[${label}] runEasyJS mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(syncRes.execution?.logs)}`
    );
  }

  const asyncRes = await runEasyJSAsync(source, { ephemeral: true });
  assert(!asyncRes.execution?.error, `[${label}] runEasyJSAsync error: ${asyncRes.execution?.error}`);
  assert(
    JSON.stringify(asyncRes.execution?.logs) === JSON.stringify(expectedLogs),
    `[${label}] runEasyJSAsync mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(asyncRes.execution?.logs)}`
  );

  const interpRes = await runEasyJSInterpreted(source);
  assert(!interpRes.execution?.error, `[${label}] runEasyJSInterpreted error: ${interpRes.execution?.error}`);
  assert(
    JSON.stringify(interpRes.execution?.logs) === JSON.stringify(expectedLogs),
    `[${label}] runEasyJSInterpreted mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(interpRes.execution?.logs)}`
  );
}

export async function runDeepAlgorithmTests(): Promise<TestCaseResult[]> {
  const tests: Array<{ name: string; fn: () => Promise<void> | void }> = [
    {
      name: '[ALGO-DEEP-01] Sorting invariants & empty/single/duplicate/negative arrays across all algorithms',
      fn: async () => {
        const src = `
import {
  mergeSort, quickSort, heapSort, countingSort, radixSort,
  shellSort, cycleSort, gnomeSort, isSorted
} from "stdlib/sorting"

empty = []
single = [42]
dups = [5, -3, 5, 0, -3, 9, 1, 0]
nonNeg = [170, 45, 75, 90, 802, 24, 2, 66]

print(length(mergeSort(empty)), length(quickSort(single)), quickSort(single)[0])
print(isSorted(mergeSort(dups)), isSorted(quickSort(dups)), isSorted(heapSort(dups)))
print(isSorted(shellSort(dups)), isSorted(cycleSort(dups)), isSorted(gnomeSort(dups)))
print(join(countingSort(nonNeg), ","), join(radixSort(nonNeg), ","))
`;
        await assertDual(
          src,
          [
            '0 1 42',
            'true true true',
            'true true true',
            '2,24,45,66,75,90,170,802 2,24,45,66,75,90,170,802',
          ],
          'sorting boundaries & duplicates'
        );
      },
    },
    {
      name: '[ALGO-DEEP-02] Searching edge cases (missing elements, first/last index, lower/upperBound, ternary peak)',
      fn: async () => {
        const src = `
import {
  binarySearch, lowerBound, upperBound, jumpSearch,
  interpolationSearch, fibonacciSearch, quickSelect, ternarySearchPeak
} from "stdlib/sorting"

arr = [10, 20, 20, 20, 35, 50, 80]
print(binarySearch(arr, 20) >= 1, binarySearch(arr, 999))
print(lowerBound(arr, 20), upperBound(arr, 20))
print(jumpSearch(arr, 80), jumpSearch([], 10))
print(interpolationSearch(arr, 35), interpolationSearch(arr, 36))
print(fibonacciSearch(arr, 10), fibonacciSearch(arr, 99))
print(quickSelect([9, 1, 7, 3, 5], 2))
print(ternarySearchPeak([1, 4, 9, 15, 11, 6, 2]))
`;
        await assertDual(
          src,
          ['true -1', '1 4', '6 -1', '4 -1', '0 -1', '5', '3'],
          'searching edge cases'
        );
      },
    },
    {
      name: '[ALGO-DEEP-03] CircularQueue wraparound, full overflow rejection, and empty underflow error',
      fn: async () => {
        const src = `
import { CircularQueue } from "stdlib/collections"

cq = new CircularQueue(3)
cq.enqueue("A")
cq.enqueue("B")
cq.enqueue("C")
overflowErr = false
try {
  cq.enqueue("D")
} catch e {
  overflowErr = true
}
v1 = cq.dequeue()
cq.enqueue("D")
print(v1, cq.peek(), cq.size(), cq.isFull(), overflowErr)
print(cq.dequeue(), cq.dequeue(), cq.dequeue(), cq.isEmpty())
underflowErr = false
try {
  cq.dequeue()
} catch e2 {
  underflowErr = true
}
print(underflowErr)
`;
        await assertDual(
          src,
          ['A B 3 true true', 'B C D true', 'true'],
          'CircularQueue wraparound & errors'
        );
      },
    },
    {
      name: '[ALGO-DEEP-04] LRUCache capacity eviction updates recency cleanly on get/put hits',
      fn: async () => {
        const src = `
import { LRUCache } from "stdlib/collections"

cache = new LRUCache(2)
cache.put("a", 1)
cache.put("b", 2)
aVal = cache.get("a")
cache.put("c", 3)
print(aVal, cache.get("b"), cache.get("c"), cache.size())
`;
        await assertDual(src, ['1 null 3 2'], 'LRUCache recency & eviction');
      },
    },
    {
      name: '[ALGO-DEEP-05] AVLTree balance invariant + deletion & Trie prefix isolation',
      fn: async () => {
        const src = `
import { AVLTree, Trie } from "stdlib/trees"

avl = new AVLTree()
for i in 1..=15 {
  avl.insert(i)
}
avl.remove(1)
avl.remove(8)
avl.remove(15)
inorder = avl.inorder()
print(avl.size(), avl.height() <= 5, avl.contains(8), avl.contains(9), inorder[0])

tr = new Trie()
tr.insert("app")
tr.insert("apple")
tr.insert("apply")
tr.remove("apple")
print(tr.search("app"), tr.search("apple"), tr.search("apply"), tr.startsWith("app"))
`;
        await assertDual(
          src,
          ['12 true false true 2', 'true false true true'],
          'AVLTree & Trie stress'
        );
      },
    },
    {
      name: '[ALGO-DEEP-06] SegmentTree & FenwickTree point updates + prefix/range queries',
      fn: async () => {
        const src = `
import { SegmentTree, FenwickTree } from "stdlib/trees"

stSum = new SegmentTree([2, 4, 6, 8, 10], "sum")
stMin = new SegmentTree([2, 4, 6, 8, 10], "min")
stSum.update(2, 100)
stMin.update(1, -5)
print(stSum.query(1, 3), stMin.query(0, 4))

ft = FenwickTree.fromArray([3, 1, 4, 1, 5])
ft.add(2, 6)
print(ft.prefixSum(2), ft.rangeSum(1, 4))
`;
        await assertDual(src, ['112 -5', '14 17'], 'SegmentTree & FenwickTree');
      },
    },
    {
      name: '[ALGO-DEEP-07] Graph algorithms: negative weights (Bellman-Ford), negative cycle rejection, SCC (Tarjan & Kosaraju), Edmonds-Karp max flow, Johnson APSP',
      fn: async () => {
        const src = `
import { Graph, bellmanFord, tarjanSCC, kosarajuSCC, edmondsKarp, johnsonAllPairs } from "stdlib/graph"

gCycle = new Graph(3, true)
gCycle.addEdge(0, 1, 1)
gCycle.addEdge(1, 2, -3)
gCycle.addEdge(2, 0, 1)
bf = bellmanFord(gCycle, 0)
print(bf.hasNegativeCycle)

gScc = new Graph(5, true)
gScc.addEdge(0, 1, 1)
gScc.addEdge(1, 2, 1)
gScc.addEdge(2, 0, 1)
gScc.addEdge(2, 3, 1)
gScc.addEdge(3, 4, 1)
gScc.addEdge(4, 3, 1)
print(length(tarjanSCC(gScc)), length(kosarajuSCC(gScc)))

gFlow = new Graph(5, true)
gFlow.addEdge(0, 1, 10)
gFlow.addEdge(0, 2, 10)
gFlow.addEdge(1, 2, 2)
gFlow.addEdge(1, 4, 4)
gFlow.addEdge(2, 4, 9)
gFlow.addEdge(1, 3, 8)
gFlow.addEdge(3, 4, 10)
ek = edmondsKarp(gFlow, 0, 4)
print(ek.maxFlow)

gNegNoCycle = new Graph(3, true)
gNegNoCycle.addEdge(0, 1, 2)
gNegNoCycle.addEdge(1, 2, -1)
gNegNoCycle.addEdge(0, 2, 4)
ap = johnsonAllPairs(gNegNoCycle)
print(ap.hasNegativeCycle, ap.dist[0][2])
`;
        await assertDual(
          src,
          ['true', '2 2', '19', 'false 1'],
          'graph negative cycle, SCC, max flow, Johnson'
        );
      },
    },
    {
      name: '[ALGO-DEEP-08] Dynamic Programming boundary cases (knapsack capacity 0, LIS duplicates, Levenshtein empty string, LCS, Kadane)',
      fn: async () => {
        const src = `
import {
  knapsack01, coinChangeMin, longestIncreasingSubsequence,
  editDistance, longestCommonSubsequence, maxSubarrayKadane
} from "stdlib/dp"

print(knapsack01([10, 20], [60, 100], 0).maxValue)
print(coinChangeMin([2], 3))
print(longestIncreasingSubsequence([3, 3, 3]).length)
print(editDistance("", "abc"), editDistance("kitten", "sitting"))
print(longestCommonSubsequence("ABCBDAB", "BDCAB").sequence)
print(maxSubarrayKadane([-5, -2, -9]).maxSum)
`;
        await assertDual(
          src,
          ['0', '-1', '1', '3 3', 'BCAB', '-2'],
          'DP boundary cases'
        );
      },
    },
    {
      name: '[ALGO-DEEP-09] Backtracking & Combinatorics edge cases (N-Queens n=1/n=2/n=4, Pascal, permutations, combinations)',
      fn: async () => {
        const src = `
import { nQueensCount, nQueensSolve, permutations, combinations, pascalsRow, nCrMod } from "stdlib/combinatorics"

print(nQueensCount(1), nQueensCount(2), nQueensCount(4), length(nQueensSolve(4)))
print(length(permutations([1, 2, 3])), length(combinations([1, 2, 3, 4], 2)))
print(join(pascalsRow(5), ","), nCrMod(10, 3, 1000000007))
`;
        await assertDual(
          src,
          ['1 0 2 2', '6 6', '1,5,10,10,5,1 120'],
          'backtracking & combinatorics boundaries'
        );
      },
    },
    {
      name: '[ALGO-DEEP-10] Number Theory edge cases (non-coprime CRT, incompatible CRT error, primes <= 1, perfect/Armstrong/ugly)',
      fn: async () => {
        const src = `
import {
  sieveEratosthenes, isPrime, crt, nthUglyNumber,
  isPerfectNumber, isArmstrongNumber, isSquareFree, zellerWeekday
} from "stdlib/number_theory"

print(length(sieveEratosthenes(1)), isPrime(2), isPrime(1), isPrime(999999937))
resCrt = crt([2, 6], [6, 10])
print(resCrt.x, resCrt.mod)

badCrt = false
try {
  crt([1, 2], [4, 4])
} catch e {
  badCrt = true
}
print(badCrt)
print(nthUglyNumber(10), isPerfectNumber(28), isArmstrongNumber(153), isSquareFree(30), isSquareFree(12))
print(zellerWeekday(2026, 1, 1))
`;
        await assertDual(
          src,
          ['0 true false true', '26 30', 'true', '12 true true true false', '4'],
          'number theory boundaries'
        );
      },
    },
    {
      name: '[ALGO-DEEP-11] Strings & Ciphers edge cases (KMP/Rabin-Karp no-match, Manacher single, Caesar wrap, bracket parser, XOR cipher)',
      fn: async () => {
        const src = `
import {
  kmpSearch, rabinKarpSearch, longestPalindromicSubstring,
  parseNestedBrackets, caesarCipher, xorCipher
} from "stdlib/strings"

print(length(kmpSearch("abcdef", "xyz")), length(rabinKarpSearch("aaa", "a")))
print(longestPalindromicSubstring("x"), longestPalindromicSubstring("forgeeksskeegfor"))
parsed = parseNestedBrackets("<a<b>c>", "<", ">")
print(length(parsed), parsed[0], parsed[1])
enc = caesarCipher("Hello, World!", 3)
print(enc, caesarCipher(enc, -3))
xEnc = xorCipher("Secret!", 42)
print(xorCipher(xEnc, 42))
`;
        await assertDual(
          src,
          ['0 3', 'x geeksskeeg', '2 <a<b>c> <b>', 'Khoor, Zruog! Hello, World!', 'Secret!'],
          'strings & cipher edge cases'
        );
      },
    },
    {
      name: '[ALGO-DEEP-12] Bits edge cases (32-bit signed bitNot, Gray code roundtrip, power-of-2/4 negative numbers, addBinaryStrings carry)',
      fn: async () => {
        const src = `
import {
  bitNot, toUint32, isPowerOfTwo, isPowerOfFour, popcount,
  grayCode, fromGrayCode, addBinaryStrings, intLog2
} from "stdlib/bits"

print(bitNot(0), toUint32(bitNot(0)), isPowerOfTwo(0), isPowerOfTwo(-8), isPowerOfFour(16), isPowerOfFour(8))
print(popcount(0), popcount(255), grayCode(2), fromGrayCode(grayCode(2)))
print(addBinaryStrings("1011", "111"), intLog2(64))
`;
        await assertDual(
          src,
          ['-1 4294967295 false false true false', '0 8 3 2', '10010 6'],
          'bits edge cases'
        );
      },
    },
    {
      name: '[ALGO-DEEP-13] Computational Geometry edge cases (collinear segments, convex hull with duplicates, polygon area, closest pair)',
      fn: async () => {
        const src = `
import {
  point2D, segmentsIntersect, convexHull, polygonArea, pointInPolygon, closestPairDistance
} from "stdlib/geometry"

p1 = point2D(0, 0)
p2 = point2D(4, 0)
p3 = point2D(2, 0)
p4 = point2D(6, 0)
print(segmentsIntersect(p1, p2, p3, p4))

pts = [
  point2D(0, 0),
  point2D(4, 0),
  point2D(4, 4),
  point2D(0, 4),
  point2D(2, 2),
  point2D(0, 0)
]
hull = convexHull(pts)
square = [point2D(0, 0), point2D(4, 0), point2D(4, 4), point2D(0, 4)]
print(length(hull), polygonArea(square), pointInPolygon(point2D(2, 2), square), pointInPolygon(point2D(5, 5), square))
cpDist = closestPairDistance([point2D(0, 0), point2D(10, 10), point2D(3, 4)])
print(cpDist)
`;
        await assertDual(src, ['true', '4 16 true false', '5'], 'computational geometry edge cases');
      },
    },
    {
      name: '[ALGO-DEEP-14] Stats & Linear Algebra edge cases (Gaussian elimination unique solution vs singular system error)',
      fn: async () => {
        const src = `
import { mean, median, variance, stddev, linearRegression, gaussianElimination } from "stdlib/stats"

vals = [2, 4, 4, 4, 5, 5, 7, 9]
print(mean(vals), median(vals), variance(vals), stddev(vals))
lr = linearRegression([1, 2, 3, 4], [3, 5, 7, 9])
print(lr.slope, lr.intercept, lr.r2)

sol = gaussianElimination([[2, 1, -1, 8], [-3, -1, 2, -11], [-2, 1, 2, -3]])
print(round(sol[0]), round(sol[1]), round(sol[2]))

singularCaught = false
try {
  gaussianElimination([[1, 2, 3], [2, 4, 6]])
} catch e {
  singularCaught = true
}
print(singularCaught)
`;
        await assertDual(
          src,
          ['5 4.5 4 2', '2 1 1', '2 3 -1', 'true'],
          'stats & gaussian elimination'
        );
      },
    },
    {
      name: '[ALGO-DEEP-15] Strict Power Engine Exclusion Guard — no physics module exists in stdlib registry',
      fn: () => {
        const forbidden = [
          'import p from "stdlib/physics"',
          'import pe from "stdlib/power_engine"',
          'import rb from "stdlib/collision"',
        ];
        for (const src of forbidden) {
          const c = compileEasyJS(src);
          assert(!c.success, `Physics import must NOT exist or compile: ${src}`);
        }
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      results.push({ suite: 'Algorithms Deep & Edge Cases', name: t.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'Algorithms Deep & Edge Cases',
        name: t.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
