import {
  compileEasyJS,
  compileProject,
  getAllNativeStdlibSpecs,
  runEasyJS,
  runEasyJSAsync,
  runEasyJSInterpreted,
  runProjectAsync,
  runProjectInterpreted,
} from '../src/compiler/index.ts';
import type { TestCaseResult } from './lexer.test.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function assertDualParity(
  source: string,
  expectedLogs: string[],
  label: string
): Promise<void> {
  const syncCompile = compileEasyJS(source, { interactiveAsync: false });
  assert(
    syncCompile.success,
    `[${label}] compileEasyJS failed: ${syncCompile.diagnostics.map((d) => `${d.title}: ${d.message}`).join(' | ')}`
  );

  if (typeof window === 'undefined') {
    const syncRun = runEasyJS(source);
    assert(!syncRun.execution?.error, `[${label}] runEasyJS runtime error: ${syncRun.execution?.error}`);
    assert(
      JSON.stringify(syncRun.execution?.logs) === JSON.stringify(expectedLogs),
      `[${label}] runEasyJS logs mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(syncRun.execution?.logs)}`
    );
  }

  const asyncRun = await runEasyJSAsync(source, { ephemeral: true });
  assert(!asyncRun.execution?.error, `[${label}] runEasyJSAsync runtime error: ${asyncRun.execution?.error}`);
  assert(
    JSON.stringify(asyncRun.execution?.logs) === JSON.stringify(expectedLogs),
    `[${label}] runEasyJSAsync logs mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(asyncRun.execution?.logs)}`
  );

  const interpRun = await runEasyJSInterpreted(source);
  assert(
    !interpRun.execution?.error,
    `[${label}] runEasyJSInterpreted runtime error: ${interpRun.execution?.error}`
  );
  assert(
    JSON.stringify(interpRun.execution?.logs) === JSON.stringify(expectedLogs),
    `[${label}] runEasyJSInterpreted logs mismatch.\nExpected: ${JSON.stringify(expectedLogs)}\nActual:   ${JSON.stringify(interpRun.execution?.logs)}`
  );

  const projFiles = { 'main.ejs': source };
  const projAsync = await runProjectAsync(projFiles, 'main.ejs', { ephemeral: true });
  assert(
    projAsync.success && !projAsync.execution?.error,
    `[${label}] runProjectAsync error: ${projAsync.diagnostics.map((d) => d.message).join(' | ') || projAsync.execution?.error}`
  );
  assert(
    JSON.stringify(projAsync.execution?.logs) === JSON.stringify(expectedLogs),
    `[${label}] runProjectAsync logs mismatch`
  );

  const projInterp = await runProjectInterpreted(projFiles, 'main.ejs');
  assert(
    projInterp.success && !projInterp.execution?.error,
    `[${label}] runProjectInterpreted error: ${projInterp.execution?.error}`
  );
  assert(
    JSON.stringify(projInterp.execution?.logs) === JSON.stringify(expectedLogs),
    `[${label}] runProjectInterpreted logs mismatch`
  );
}

export async function runNativeStdlibAlgorithmTests(): Promise<TestCaseResult[]> {
  const cases: Array<{ name: string; fn: () => void | Promise<void> }> = [
    {
      name: 'All 12 native PowerScript stdlib modules pass compiler & fail-closed security analysis with zero Power Engine physics leakage',
      fn: () => {
        const specs = getAllNativeStdlibSpecs();
        assert(specs.length === 12, `Expected 12 native stdlib specs, got ${specs.length}`);

        const forbiddenPhysicsTerms = [
          'rigidbody',
          'softbody',
          'gravityforce',
          'collisionresolution',
          'impulse',
          'angularvelocity',
          'torqueforce',
          'particlesim',
          'fluidsim',
          'power engine',
          'powerengine',
          'verletintegration',
        ];

        for (const spec of specs) {
          const lowerSrc = spec.source.toLowerCase();
          for (const term of forbiddenPhysicsTerms) {
            assert(
              !lowerSrc.includes(term),
              `Module ${spec.key} violated Power Engine exclusion by containing term '${term}'`
            );
          }

          const compiled = compileProject(
            { 'entry.ejs': `import * as m from "${spec.key}"\nprint(typeOf(m))` },
            'entry.ejs'
          );
          assert(
            compiled.success && compiled.securityVerdict.approved,
            `Failed compiling ${spec.key}: ${compiled.diagnostics.map((d) => `${d.title}:${d.line}:${d.message}`).join(' | ')}`
          );
        }
      },
    },
    {
      name: 'stdlib/sorting: all sorting & searching algorithms and bounds edge cases with dual-pipeline parity',
      fn: async () => {
        const code = `import {
  isSorted, insertionSort, selectionSort, bubbleSort,
  mergeSort, quickSort, heapSort, countingSort, radixSort,
  binarySearch, binarySearchRecursive, lowerBound, upperBound,
  exponentialSearch, ternarySearchPeak, ternarySearchMax, quickSelect
} from "stdlib/sorting"

var arr = [42, 7, 19, 7, 3, 99, 15, 0, 28, 7]
var iSort = insertionSort(arr)
var sSort = selectionSort(arr)
var bSort = bubbleSort(arr)
var mSort = mergeSort(arr)
var qSort = quickSort(arr)
var hSort = heapSort(arr)
var cSort = countingSort(arr)
var rSort = radixSort([170, 45, 75, 90, 802, 24, 2, 66])
var desc = mergeSort([1, 4, 2, 9], (a, b) => b - a)

print(iSort.join(","))
print(sSort.join(","))
print(bSort.join(","))
print(mSort.join(","))
print(qSort.join(","))
print(hSort.join(","))
print(cSort.join(","))
print(rSort.join(","))
print(desc.join(","))
print(isSorted(mSort), isSorted(arr), isSorted([]))

var idx1 = binarySearch(mSort, 19)
var idx2 = binarySearchRecursive(mSort, 19)
var miss = binarySearch(mSort, 50)
var lb = lowerBound(mSort, 7)
var ub = upperBound(mSort, 7)
var expIdx = exponentialSearch(mSort, 42)
var peak = ternarySearchPeak([1, 3, 8, 12, 9, 4, 0])
var tMax = round(ternarySearchMax((x) => -(x - 3) * (x - 3) + 10, -5, 10, 90) * 100) / 100
var qs = quickSelect([9, 2, 7, 1, 5, 3], 2)

print(idx1, idx2, miss, lb, ub, expIdx, peak, tMax, qs)

var badThrown = false
try {
  countingSort([1, -2, 3])
} catch err {
  badThrown = true
}
print(badThrown)
`;
        await assertDualParity(
          code,
          [
            '0,3,7,7,7,15,19,28,42,99',
            '0,3,7,7,7,15,19,28,42,99',
            '0,3,7,7,7,15,19,28,42,99',
            '0,3,7,7,7,15,19,28,42,99',
            '0,3,7,7,7,15,19,28,42,99',
            '0,3,7,7,7,15,19,28,42,99',
            '0,3,7,7,7,15,19,28,42,99',
            '2,24,45,66,75,90,170,802',
            '9,4,2,1',
            'true false true',
            '6 6 -1 2 5 8 3 3 3',
            'true',
          ],
          'stdlib/sorting'
        );
      },
    },
    {
      name: 'stdlib/collections: Deque, LinkedList, HashMap, HashSet, PriorityQueue, LRUCache',
      fn: async () => {
        const code = `import { Deque, LinkedList, HashMap, HashSet, PriorityQueue, LRUCache } from "stdlib/collections"

var dq = new Deque([2, 3])
dq.pushFront(1)
dq.pushBack(4)
print(dq.peekFront(), dq.peekBack(), dq.size(), dq.popFront(), dq.popBack(), dq.toArray().join(","))

var ll = new LinkedList([10, 30])
ll.insertAt(1, 20)
ll.pushFront(5)
ll.reverse()
print(ll.toArray().join(","), ll.removeAt(1), ll.getAt(1), ll.contains(10))

var hm = new HashMap(4)
var k = 0
while k < 30 {
  hm.set("k" + k, k * 2)
  k += 1
}
hm.delete("k5")
print(hm.size(), hm.get("k12"), hm.has("k5"), hm.get("missing", -99))

var s1 = new HashSet([1, 2, 3])
var s2 = new HashSet([3, 4, 5])
var u = s1.union(s2).toArray()
u.sort((a, b) => a - b)
var inter = s1.intersection(s2).toArray()
var diff = s1.difference(s2).toArray()
diff.sort((a, b) => a - b)
print(u.join(","), inter.join(","), diff.join(","), s1.isSubset(s1.union(s2)))

var pq = new PriorityQueue((a, b) => b - a)
pq.enqueue(5)
pq.enqueue(20)
pq.enqueue(12)
print(pq.dequeue(), pq.dequeue(), pq.dequeue(), pq.isEmpty())

var lru = new LRUCache(2)
lru.put("a", 1)
lru.put("b", 2)
var gotA = lru.get("a")
lru.put("c", 3)
print(gotA, lru.has("b"), lru.get("a"), lru.get("c"), lru.keys().join(","))
`;
        await assertDualParity(
          code,
          [
            '1 4 4 1 4 2,3',
            '30,20,10,5 20 10 true',
            '29 24 false -99',
            '1,2,3,4,5 3 1,2 true',
            '20 12 5 true',
            '1 false 1 3 c,a',
          ],
          'stdlib/collections'
        );
      },
    },
    {
      name: 'stdlib/trees: MinHeap, MaxHeap, BST, AVLTree, Trie, SegmentTree, FenwickTree, DisjointSet',
      fn: async () => {
        const code = `import {
  MinHeap, MaxHeap, BinarySearchTree, AVLTree,
  Trie, SegmentTree, FenwickTree, DisjointSet
} from "stdlib/trees"

var minh = MinHeap.fromArray([5, 1, 9, 3, 2])
var maxh = MaxHeap.fromArray([5, 1, 9, 3, 2])
print(minh.pop(), minh.pop(), maxh.pop(), maxh.pop())

var bst = new BinarySearchTree()
for v in [8, 3, 10, 1, 6, 14, 4, 7] {
  bst.insert(v)
}
bst.remove(3)
print(bst.inorder().join(","), bst.min(), bst.max(), bst.isValidBST(), bst.size())

var avl = new AVLTree()
for i in 1..=20 {
  avl.insert(i)
}
avl.remove(10)
avl.remove(15)
print(avl.size(), avl.isBalanced(), avl.height() <= 5, avl.contains(10), avl.contains(11))

var trie = new Trie()
trie.insert("apple")
trie.insert("app")
trie.insert("apply")
trie.insert("banana")
trie.remove("app")
print(trie.search("app"), trie.search("apple"), trie.startsWith("app"), trie.countPrefix("app"), trie.autocomplete("ap").join(","))

var segSum = new SegmentTree([1, 3, 5, 7, 9, 11], "sum")
var segMin = new SegmentTree([4, 2, 8, 1, 6], "min")
segSum.update(1, 10)
print(segSum.query(1, 3), segMin.query(0, 4), segMin.query(1, 2))

var ft = FenwickTree.fromArray([2, 1, 1, 3, 2, 3, 4, 5])
ft.add(3, 6)
print(ft.prefixSum(5), ft.rangeSum(2, 4))

var dsu = new DisjointSet(5)
dsu.union(0, 1)
dsu.union(1, 2)
dsu.union(3, 4)
print(dsu.connected(0, 2), dsu.connected(0, 4), dsu.componentCount(), dsu.componentSize(1))
`;
        await assertDualParity(
          code,
          [
            '1 2 9 5',
            '1,4,6,7,8,10,14 1 14 true 7',
            '18 true true false true',
            'false true true 2 apple,apply',
            '22 1 2',
            '18 12',
            'true false 2 3',
          ],
          'stdlib/trees'
        );
      },
    },
    {
      name: 'stdlib/graph: Graph, BFS, DFS, Dijkstra, Bellman-Ford, Floyd-Warshall, TopoSort, Cycle/Bipartite/MST/Tarjan SCC',
      fn: async () => {
        const code = `import {
  Graph, bfs, dfs, dfsRecursive, reconstructPath, shortestPathUnweighted,
  dijkstra, bellmanFord, floydWarshall, topologicalSort, hasCycle,
  isBipartite, connectedComponents, kruskalMST, primMST, tarjanSCC
} from "stdlib/graph"

var g = new Graph(6, false)
g.addEdge(0, 1, 4)
g.addEdge(0, 2, 2)
g.addEdge(1, 2, 5)
g.addEdge(1, 3, 10)
g.addEdge(2, 4, 3)
g.addEdge(4, 3, 4)
g.addEdge(3, 5, 11)

var dj = dijkstra(g, 0)
var path05 = reconstructPath(dj.prev, 0, 5)
var spUnw = shortestPathUnweighted(g, 0, 3)
var mstK = kruskalMST(6, g.getEdges())
var mstP = primMST(g, 0)
print(bfs(g, 0).join(","), dfs(g, 0).join(","), dfsRecursive(g, 0).join(","), dj.dist[5], path05.join("->"), spUnw.join("->"))
print(mstK.totalWeight, mstP.totalWeight, len(connectedComponents(g)), hasCycle(g))

var bip = new Graph(4, false)
bip.addEdge(0, 1)
bip.addEdge(1, 2)
bip.addEdge(2, 3)
bip.addEdge(3, 0)
var nonBip = new Graph(3, false)
nonBip.addEdge(0, 1)
nonBip.addEdge(1, 2)
nonBip.addEdge(2, 0)
print(isBipartite(bip), isBipartite(nonBip))

var dag = new Graph(4, true)
dag.addEdge(0, 1)
dag.addEdge(0, 2)
dag.addEdge(1, 3)
dag.addEdge(2, 3)
print(topologicalSort(dag).join(","), hasCycle(dag))

var sccG = new Graph(5, true)
sccG.addEdge(1, 0)
sccG.addEdge(0, 2)
sccG.addEdge(2, 1)
sccG.addEdge(0, 3)
sccG.addEdge(3, 4)
var sccs = tarjanSCC(sccG)
print(len(sccs), hasCycle(sccG))

var negG = new Graph(3, true)
negG.addEdge(0, 1, 4)
negG.addEdge(0, 2, 5)
negG.addEdge(1, 2, -2)
var bf = bellmanFord(negG, 0)
var fw = floydWarshall(3, [[0, 1, 4], [0, 2, 5], [1, 2, -2]], true)
print(bf.hasNegativeCycle, bf.dist[2], fw.dist[0][2])

var cycNeg = new Graph(3, true)
cycNeg.addEdge(0, 1, 1)
cycNeg.addEdge(1, 2, -3)
cycNeg.addEdge(2, 0, 1)
print(bellmanFord(cycNeg, 0).hasNegativeCycle)
`;
        await assertDualParity(
          code,
          [
            '0,1,2,3,4,5 0,1,2,4,3,5 0,1,2,4,3,5 20 0->2->4->3->5 0->1->3',
            '24 24 1 true',
            'true false',
            '0,1,2,3 false',
            '3 true',
            'false 2 2',
            'true',
          ],
          'stdlib/graph'
        );
      },
    },
    {
      name: 'stdlib/dp: Fibonacci, Knapsack, CoinChange, LCS, LIS, EditDistance, MCM, Kadane, SubsetSum, RodCutting, IntervalScheduling',
      fn: async () => {
        const code = `import {
  fibonacciMemo, fibonacciIter, knapsack01, knapsackUnbounded,
  coinChangeMin, coinChangeWays, longestCommonSubsequence,
  longestIncreasingSubsequence, editDistance, matrixChainOrder,
  maxSubarrayKadane, subsetSum, rodCutting, weightedIntervalScheduling
} from "stdlib/dp"

print(fibonacciMemo(15), fibonacciIter(15))
var k01 = knapsack01([2, 3, 4, 5], [3, 4, 5, 6], 5)
print(k01.maxValue, k01.selectedIndices.join(","))
print(knapsackUnbounded([2, 3, 4], [40, 50, 70], 6))
print(coinChangeMin([1, 2, 5], 11), coinChangeMin([2], 3), coinChangeWays([1, 2, 5], 5))

var lcs = longestCommonSubsequence("AGGTAB", "GXTXAYB")
var lis = longestIncreasingSubsequence([10, 9, 2, 5, 3, 7, 101, 18])
print(lcs.length, lcs.sequence, lis.length)
print(editDistance("kitten", "sitting"))
print(matrixChainOrder([10, 30, 5, 60]).minOperations)

var kad = maxSubarrayKadane([-2, 1, -3, 4, -1, 2, 1, -5, 4])
print(kad.maxSum, kad.start, kad.end)
print(subsetSum([3, 34, 4, 12, 5, 2], 9), subsetSum([3, 34, 4, 12, 5, 2], 30))
print(rodCutting([1, 5, 8, 9, 10, 17, 17, 20], 8).maxRevenue)

var wis = weightedIntervalScheduling([[1, 3, 5], [2, 5, 6], [4, 6, 5], [6, 7, 4], [5, 8, 11], [7, 9, 2]])
print(wis.maxWeight)
`;
        await assertDualParity(
          code,
          [
            '610 610',
            '7 0,1',
            '120',
            '3 -1 4',
            '4 GTAB 4',
            '3',
            '4500',
            '6 3 6',
            'true false',
            '22',
            '17',
          ],
          'stdlib/dp'
        );
      },
    },
    {
      name: 'stdlib/combinatorics: factorial, nCr, nCrMod, nPr, catalan, derangements, Stirling, permutations, combinations, subsets, N-Queens, graphColoring',
      fn: async () => {
        const code = `import {
  factorial, nCr, nCrMod, nPr, catalan, derangements,
  stirlingSecond, permutations, combinations, subsets,
  generateParentheses, nQueensCount, nQueensSolve,
  subsetSumSolutions, graphColoring
} from "stdlib/combinatorics"

print(factorial(6), nCr(10, 3), nCrMod(10, 3, 1000000007), nPr(5, 3))
print(catalan(5), derangements(4), stirlingSecond(4, 2))
print(len(permutations([1, 2, 3])), len(combinations([1, 2, 3, 4], 2)), len(subsets([1, 2, 3])))
print(generateParentheses(3).join(","))
print(nQueensCount(4), len(nQueensSolve(4)), nQueensCount(8))
print(len(subsetSumSolutions([10, 1, 2, 7, 6, 1, 5], 8)))
var k4 = [
  [0, 1, 1, 1],
  [1, 0, 1, 1],
  [1, 1, 0, 1],
  [1, 1, 1, 0]
]
print(graphColoring(k4, 3).solvable, graphColoring(k4, 4).solvable)
`;
        await assertDualParity(
          code,
          [
            '720 120 120 60',
            '42 9 7',
            '6 6 8',
            '((())),(()()),(())(),()(()),()()()',
            '2 2 92',
            '4',
            'false true',
          ],
          'stdlib/combinatorics'
        );
      },
    },
    {
      name: 'stdlib/number_theory: gcd, lcm, extendedGcd, modMul/modPow/modInverse, CRT, primes, sieve, totient, fast-doubling fib',
      fn: async () => {
        const code = `import {
  gcd, lcm, extendedGcd, modAdd, modSub, modMul, modPow,
  modInverse, crt, isPrime, sieveEratosthenes, primeFactorization,
  primeFactors, divisors, sumOfDivisors, eulerPhi, totientSieve,
  fibFastDoubling, intSqrt
} from "stdlib/number_theory"

var eg = extendedGcd(35, 15)
print(gcd(48, 18), lcm(12, 18), eg.g, 35 * eg.x + 15 * eg.y)
print(modAdd(7, 8, 10), modSub(2, 7, 10), modMul(100000000, 99999999, 1000000007), modPow(2, 10, 1000), modInverse(3, 11))
var c = crt([2, 3, 2], [3, 5, 7])
print(c.x, c.mod)
print(isPrime(1), isPrime(2), isPrime(97), isPrime(91), sieveEratosthenes(20).join(","))
var pf = primeFactorization(360)
print(len(pf), primeFactors(360).join("*"), divisors(12).join(","), sumOfDivisors(12))
print(eulerPhi(12), totientSieve(6).join(","), fibFastDoubling(50, 1000000007), intSqrt(26))
`;
        await assertDualParity(
          code,
          [
            '6 36 5 5',
            '5 5 830000007 24 4',
            '23 105',
            'false true true false 2,3,5,7,11,13,17,19',
            '3 2*2*2*3*3*5 1,2,3,4,6,12 28',
            '4 0,1,1,2,2,4,2 586268941 5',
          ],
          'stdlib/number_theory'
        );
      },
    },
    {
      name: 'stdlib/strings: KMP, Z-algorithm, Rabin-Karp, Manacher, Levenshtein, Hamming, LCP, palindrome/anagram, RLE, tokenizer',
      fn: async () => {
        const code = `import {
  kmpPrefixTable, kmpSearch, zAlgorithm, zSearch, rabinKarpSearch,
  longestPalindromicSubstring, levenshtein, hammingStringDistance,
  longestCommonPrefix, isPalindrome, isAnagram, runLengthEncode,
  runLengthDecode, tokenizeWords, countWords
} from "stdlib/strings"

print(kmpPrefixTable("ababaca").join(","))
print(kmpSearch("ababcabcabababd", "ababd").join(","))
print(zSearch("aaaaa", "aa").join(","), rabinKarpSearch("abracadabra", "abra").join(","))
print(longestPalindromicSubstring("babadab"))
print(levenshtein("saturday", "sunday"), hammingStringDistance("karolin", "kathrin"))
print(longestCommonPrefix(["flower", "flow", "flight"]), isPalindrome("racecar"), isAnagram("listen", "silent"))
var rle = runLengthEncode("aaabbcdddd")
print(len(rle), runLengthDecode(rle))
print(countWords("  PowerScript   native  stdlib "), tokenizeWords("one two three").join("|"))
`;
        await assertDualParity(
          code,
          [
            '0,0,1,2,3,0,1',
            '10',
            '0,1,2,3 0,7',
            'badab',
            '3 3',
            'fl true true',
            '4 aaabbcdddd',
            '3 one|two|three',
          ],
          'stdlib/strings'
        );
      },
    },
    {
      name: 'stdlib/bits: 32-bit bitwise logic, shifts, bit flags, popcount, parity, clz/ctz, reverse, Gray code, binary string',
      fn: async () => {
        const code = `import {
  toUint32, toInt32, bitAnd, bitOr, bitXor, bitNot, shl, shr, ushr,
  getBit, setBit, clearBit, toggleBit, popcount, parity, isPowerOfTwo,
  nextPowerOfTwo, lowestSetBit, highestSetBit, clz32, ctz32, bitLength,
  reverseBits32, hammingDistance, toBinaryString, fromBinaryString,
  grayCode, fromGrayCode
} from "stdlib/bits"

print(bitAnd(12, 10), bitOr(12, 10), bitXor(12, 10), bitNot(0), bitNot(5))
print(shl(1, 5), shr(-16, 2), ushr(-1, 24))
print(getBit(10, 3), setBit(8, 1), clearBit(10, 1), toggleBit(10, 0))
print(popcount(255), parity(7), isPowerOfTwo(64), isPowerOfTwo(48), nextPowerOfTwo(19))
print(lowestSetBit(40), highestSetBit(40), clz32(1), ctz32(40), bitLength(255))
print(hammingDistance(1, 4), toBinaryString(13, 6), fromBinaryString("110101"))
print(grayCode(7), fromGrayCode(grayCode(7)), toUint32(-1), toInt32(4294967295))
print(reverseBits32(2147483648))
`;
        await assertDualParity(
          code,
          [
            '8 14 6 -1 -6',
            '32 -4 255',
            '1 10 8 11',
            '8 1 true false 32',
            '8 32 31 3 8',
            '2 001101 53',
            '4 7 4294967295 -1',
            '1',
          ],
          'stdlib/bits'
        );
      },
    },
    {
      name: 'stdlib/geometry: pure static 2D computational geometry (distances, cross/dot, segments, Shoelace, PiP, convex hull, closest pair)',
      fn: async () => {
        const code = `import {
  point2D, distanceEuclidean, distanceManhattan, distanceChebyshev,
  dot2D, cross2D, orientation, segmentsIntersect, segmentIntersectionPoint,
  pointToSegmentDistance, polygonArea, polygonPerimeter, polygonCentroid,
  pointInPolygon, convexHull, closestPairDistance, circleContainsPoint
} from "stdlib/geometry"

var p0 = point2D(0, 0)
var p1 = point2D(3, 4)
print(distanceEuclidean(p0, p1), distanceManhattan(p0, p1), distanceChebyshev(p0, p1), dot2D(point2D(2, 3), point2D(4, -1)))

var s1a = point2D(0, 0)
var s1b = point2D(4, 4)
var s2a = point2D(0, 4)
var s2b = point2D(4, 0)
var ix = segmentIntersectionPoint(s1a, s1b, s2a, s2b)
print(segmentsIntersect(s1a, s1b, s2a, s2b), ix.x, ix.y, orientation(s1a, s1b, point2D(0, 4)))
print(pointToSegmentDistance(point2D(2, 3), point2D(0, 0), point2D(4, 0)))

var sq = [point2D(0, 0), point2D(4, 0), point2D(4, 4), point2D(0, 4)]
var ctr = polygonCentroid(sq)
print(polygonArea(sq), polygonPerimeter(sq), ctr.x, ctr.y)
print(pointInPolygon(point2D(2, 2), sq), pointInPolygon(point2D(5, 2), sq), circleContainsPoint(point2D(0, 0), 5, point2D(3, 4)))

var cloud = [
  point2D(0, 0), point2D(1, 1), point2D(2, 2), point2D(3, 1),
  point2D(0, 3), point2D(3, 3), point2D(1.5, 1.5), point2D(3, 0)
]
var hull = convexHull(cloud)
print(len(hull), round(closestPairDistance(cloud) * 1000) / 1000)
`;
        await assertDualParity(
          code,
          [
            '5 7 4 5',
            'true 2 2 1',
            '3',
            '16 16 2 2',
            'true false true',
            '4 0.707',
          ],
          'stdlib/geometry'
        );
      },
    },
    {
      name: 'stdlib/stats: backward-compatible mean/median/variance plus quantiles, correlation, regression, numerical root/integration, matrices',
      fn: async () => {
        const code = `import {
  mean, median, variance, sampleVariance, stddev, quantile, percentile, iqr,
  linearRegression, pearsonCorrelation, polynomialEval, bisectionRoot,
  newtonRaphsonRoot, simpsonIntegrate, trapezoidalIntegrate,
  numericalDerivative, dotProduct, matrixTranspose, matrixMultiply
} from "stdlib/stats"
import { mean as aliasMean } from "stats"

var data = [2, 4, 4, 4, 5, 5, 7, 9]
print(mean(data), aliasMean(data), median(data), variance(data), stddev(data))
print(quantile([10, 20, 30, 40], 0.5), percentile([10, 20, 30, 40], 75), iqr([1, 2, 3, 4, 5]))

var xs = [1, 2, 3, 4, 5]
var ys = [3, 5, 7, 9, 11]
var reg = linearRegression(xs, ys)
print(reg.slope, reg.intercept, round(reg.r2 * 1000) / 1000, round(pearsonCorrelation(xs, ys) * 1000) / 1000)

print(polynomialEval([1, 2, 3], 2))
var rootB = bisectionRoot((x) => x * x - 9, 0, 5, 0.00001)
var rootN = newtonRaphsonRoot((x) => x * x - 2, (x) => 2 * x, 1.5, 0.0000001)
var area = simpsonIntegrate((x) => x * x, 0, 3, 20)
var areaT = trapezoidalIntegrate((x) => 2 * x, 0, 3, 50)
var deriv = numericalDerivative((x) => x * x * x, 2)
print(round(rootB * 100) / 100, round(rootN * 1000) / 1000, round(area * 100) / 100, round(areaT * 100) / 100, round(deriv * 10) / 10)

var mat = matrixMultiply([[1, 2, 3], [4, 5, 6]], [[7, 8], [9, 10], [11, 12]])
var tr = matrixTranspose(mat)
print(dotProduct([1, 2, 3], [4, 5, 6]), mat[0].join(","), mat[1].join(","), tr[0].join(","))
`;
        await assertDualParity(
          code,
          [
            '5 5 4.5 4 2',
            '25 32.5 2',
            '2 1 1 1',
            '17',
            '3 1.414 9 9 12',
            '32 58,64 139,154 58,139',
          ],
          'stdlib/stats'
        );
      },
    },
    {
      name: 'stdlib/algorithms umbrella, short aliases, and ownership/borrow/drop interoperability',
      fn: async () => {
        const code = `import { quickSort, DisjointSet, modPow, editDistance, STDLIB_MODULES } from "stdlib/algorithms"
import { binarySearch } from "sorting"

var pArr = own([9, 1, 5, 3])
var sorted = []
if true {
  var rArr = borrow(pArr)
  sorted = quickSort(*rArr)
}
var idx = binarySearch(sorted, 5)
drop(pArr)

var dsu = new DisjointSet(4)
dsu.union(0, 3)
print(len(STDLIB_MODULES), sorted.join(","), idx, dsu.connected(0, 3), modPow(3, 7, 13), editDistance("abc", "yabd"))
`;
        await assertDualParity(
          code,
          ['12 1,3,5,9 2 true 3 2'],
          'stdlib/algorithms + ownership'
        );
      },
    },
    {
      name: 'Extended sorting/searching, CircularQueue, Edmonds-Karp max-flow, Johnson APSP & Kosaraju SCC',
      fn: async () => {
        const code = `import {
  shellSort, cycleSort, gnomeSort, jumpSearch, interpolationSearch,
  fibonacciSearch, shuffleArray, mergeSort
} from "stdlib/sorting"
import { CircularQueue } from "stdlib/collections"
import { Graph, kosarajuSCC, edmondsKarp, johnsonAllPairs } from "stdlib/graph"

var raw = [29, 10, 14, 37, 14, 3]
print(shellSort(raw).join(","), cycleSort(raw).join(","), gnomeSort(raw).join(","))

var sorted = [2, 5, 8, 12, 16, 23, 38, 56, 72, 91]
print(jumpSearch(sorted, 23), jumpSearch(sorted, 99), interpolationSearch(sorted, 72), interpolationSearch(sorted, 1), fibonacciSearch(sorted, 56), fibonacciSearch(sorted, -5))

var shuf = shuffleArray([10, 20, 30, 40, 50])
print(mergeSort(shuf).join(","))

var cq = new CircularQueue(3)
cq.enqueue("A")
cq.enqueue("B")
cq.enqueue("C")
var fullErr = false
try {
  cq.enqueue("D")
} catch err {
  fullErr = true
}
var firstOut = cq.dequeue()
cq.enqueue("D")
print(fullErr, firstOut, cq.peek(), cq.size(), cq.isFull(), cq.toArray().join(","))

// CLRS Max-Flow example: expected max flow = 23
var flowG = new Graph(6, true)
flowG.addEdge(0, 1, 16)
flowG.addEdge(0, 2, 13)
flowG.addEdge(1, 2, 10)
flowG.addEdge(2, 1, 4)
flowG.addEdge(1, 3, 12)
flowG.addEdge(3, 2, 9)
flowG.addEdge(2, 4, 14)
flowG.addEdge(4, 3, 7)
flowG.addEdge(3, 5, 20)
flowG.addEdge(4, 5, 4)
print(edmondsKarp(flowG, 0, 5).maxFlow)

var sccG = new Graph(5, true)
sccG.addEdge(1, 0)
sccG.addEdge(0, 2)
sccG.addEdge(2, 1)
sccG.addEdge(0, 3)
sccG.addEdge(3, 4)
print(len(kosarajuSCC(sccG)))

var jg = new Graph(4, true)
jg.addEdge(0, 1, -2)
jg.addEdge(1, 2, -1)
jg.addEdge(2, 0, 4)
jg.addEdge(2, 3, 2)
jg.addEdge(0, 3, 5)
var jRes = johnsonAllPairs(jg)
print(jRes.hasNegativeCycle, jRes.dist[0][2], jRes.dist[0][3], jRes.dist[1][0], jRes.dist[3][0] > 1000000000)
`;
        await assertDualParity(
          code,
          [
            '3,10,14,14,29,37 3,10,14,14,29,37 3,10,14,14,29,37',
            '5 -1 8 -1 7 -1',
            '10,20,30,40,50',
            'true A B 3 true B,C,D',
            '23',
            '3',
            'false -3 -1 3 true',
          ],
          'extended sorting/collections/graph'
        );
      },
    },
    {
      name: 'Gaussian Elimination, Pascal triangle, Number Theory extensions, Binary add, Brackets & Ciphers',
      fn: async () => {
        const code = `import { gaussianElimination } from "stdlib/stats"
import { pascalsRow, pascalsTriangle } from "stdlib/combinatorics"
import {
  uglyNumbers, nthUglyNumber, aliquotSum, isPerfectNumber,
  isArmstrongNumber, isSquareFree, doubleFactorial, digitSum,
  isPalindromeNumber, zellerWeekday
} from "stdlib/number_theory"
import { addBinaryStrings, isPowerOfFour, intLog2 } from "stdlib/bits"
import { parseNestedBrackets, xorCipher, caesarCipher } from "stdlib/strings"

// 2x + y - z = 8; -3x - y + 2z = -11; -2x + y + 2z = -3 => [2, 3, -1]
var sol = gaussianElimination([
  [2, 1, -1, 8],
  [-3, -1, 2, -11],
  [-2, 1, 2, -3]
])
print(round(sol[0] * 100) / 100, round(sol[1] * 100) / 100, round(sol[2] * 100) / 100)

print(pascalsRow(4).join(","), len(pascalsTriangle(5)))
print(uglyNumbers(7).join(","), nthUglyNumber(10))
print(aliquotSum(12), isPerfectNumber(28), isPerfectNumber(12), isArmstrongNumber(153), isArmstrongNumber(154))
print(isSquareFree(30), isSquareFree(12), doubleFactorial(6), doubleFactorial(7), digitSum(-495), isPalindromeNumber(12321), isPalindromeNumber(123))
print(zellerWeekday(2000, 1, 1), zellerWeekday(1500, 1, 1, true))

print(addBinaryStrings("1011", "1101"), isPowerOfFour(16), isPowerOfFour(8), intLog2(64), intLog2(63))

var brackets = parseNestedBrackets("A<outer<mid<inner>>>B<two>")
print(brackets.join("|"))
var secret = xorCipher("PowerScript!", 42)
print(xorCipher(secret, 42), caesarCipher("PowerScript-2026!", 3))
`;
        await assertDualParity(
          code,
          [
            '2 3 -1',
            '1,4,6,4,1 5',
            '1,2,3,4,5,6,8 12',
            '16 true false true false',
            'true false 48 105 18 true false',
            '6 3',
            '11000 true false 6 5',
            '<outer<mid<inner>>>|<mid<inner>>|<inner>|<two>',
            'PowerScript! SrzhuVfulsw-2026!',
          ],
          'extended math/bits/strings'
        );
      },
    },
  ];

  const results: TestCaseResult[] = [];
  for (const tc of cases) {
    try {
      await tc.fn();
      results.push({ suite: 'Native Stdlib Algorithms', name: tc.name, passed: true });
    } catch (err) {
      results.push({
        suite: 'Native Stdlib Algorithms',
        name: tc.name,
        passed: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return results;
}
