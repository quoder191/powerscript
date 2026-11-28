/**
 * Native PowerScript Standard Library: stdlib/algorithms
 * Curated umbrella module re-exporting key algorithms and exposing module metadata.
 */
export const ALGORITHMS_STDLIB_SOURCE = `
// stdlib/algorithms — Umbrella Standard Algorithms Library in Native PowerScript
export {
  mergeSort,
  quickSort,
  heapSort,
  shellSort,
  cycleSort,
  gnomeSort,
  countingSort,
  radixSort,
  binarySearch,
  jumpSearch,
  interpolationSearch,
  fibonacciSearch,
  lowerBound,
  upperBound,
  quickSelect,
  shuffleArray
} from "stdlib/sorting"

export {
  Deque,
  CircularQueue,
  LinkedList,
  HashMap,
  HashSet,
  PriorityQueue,
  LRUCache
} from "stdlib/collections"

export {
  MinHeap,
  MaxHeap,
  BinarySearchTree,
  AVLTree,
  Trie,
  SegmentTree,
  FenwickTree,
  DisjointSet
} from "stdlib/trees"

export {
  Graph,
  bfs,
  dfs,
  shortestPathUnweighted,
  dijkstra,
  bellmanFord,
  floydWarshall,
  johnsonAllPairs,
  edmondsKarp,
  topologicalSort,
  hasCycle,
  isBipartite,
  connectedComponents,
  kruskalMST,
  primMST,
  tarjanSCC,
  kosarajuSCC
} from "stdlib/graph"

export {
  fibonacciMemo,
  fibonacciIter,
  knapsack01,
  knapsackUnbounded,
  coinChangeMin,
  coinChangeWays,
  longestCommonSubsequence,
  longestIncreasingSubsequence,
  editDistance,
  matrixChainOrder,
  maxSubarrayKadane,
  subsetSum
} from "stdlib/dp"

export {
  factorial,
  nCr,
  nPr,
  catalan,
  pascalsRow,
  pascalsTriangle,
  permutations,
  combinations,
  subsets,
  nQueensCount,
  nQueensSolve
} from "stdlib/combinatorics"

export {
  gcd,
  lcm,
  extendedGcd,
  modPow,
  modInverse,
  crt,
  isPrime,
  sieveEratosthenes,
  primeFactorization,
  eulerPhi,
  fibFastDoubling,
  uglyNumbers,
  nthUglyNumber,
  isPerfectNumber,
  zellerWeekday
} from "stdlib/number_theory"

export {
  kmpSearch,
  zSearch,
  rabinKarpSearch,
  longestPalindromicSubstring,
  levenshtein,
  longestCommonPrefix,
  isPalindrome,
  isAnagram,
  parseNestedBrackets,
  xorCipher,
  caesarCipher
} from "stdlib/strings"

export {
  bitAnd,
  bitOr,
  bitXor,
  bitNot,
  shl,
  shr,
  ushr,
  popcount,
  isPowerOfTwo,
  isPowerOfFour,
  intLog2,
  nextPowerOfTwo,
  hammingDistance,
  addBinaryStrings
} from "stdlib/bits"

export {
  Point2D,
  point2D,
  distanceEuclidean,
  segmentsIntersect,
  polygonArea,
  pointInPolygon,
  convexHull,
  closestPairDistance
} from "stdlib/geometry"

export {
  mean,
  median,
  variance,
  stddev,
  linearRegression,
  pearsonCorrelation,
  simpsonIntegrate,
  matrixMultiply,
  gaussianElimination
} from "stdlib/stats"

export const STDLIB_MODULES = [
  "stdlib/sorting",
  "stdlib/collections",
  "stdlib/trees",
  "stdlib/graph",
  "stdlib/dp",
  "stdlib/combinatorics",
  "stdlib/number_theory",
  "stdlib/strings",
  "stdlib/bits",
  "stdlib/geometry",
  "stdlib/stats",
  "stdlib/algorithms"
]
`;
