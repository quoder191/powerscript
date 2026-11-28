/**
 * Central Registry of Native PowerScript Algorithmic Standard Library Modules.
 * Every module here is written in 100% native PowerScript and compiled & verified
 * through the exact Lexer, Parser, Transformer, TypeChecker, SecurityAnalyzer,
 * CapabilitySecurityManager, Generator, and ASTInterpreter pipelines.
 *
 * Strictly excludes any Power Engine physics-engine features.
 */

import { SORTING_STDLIB_SOURCE } from './sorting.ts';
import { COLLECTIONS_STDLIB_SOURCE } from './collections.ts';
import { TREES_STDLIB_SOURCE } from './trees.ts';
import { GRAPH_STDLIB_SOURCE } from './graph.ts';
import { DP_STDLIB_SOURCE } from './dp.ts';
import { COMBINATORICS_STDLIB_SOURCE } from './combinatorics.ts';
import { NUMBER_THEORY_STDLIB_SOURCE } from './number_theory.ts';
import { STRINGS_STDLIB_SOURCE } from './strings.ts';
import { BITS_STDLIB_SOURCE } from './bits.ts';
import { GEOMETRY_STDLIB_SOURCE } from './geometry.ts';
import { STATS_STDLIB_SOURCE } from './stats.ts';
import { ALGORITHMS_STDLIB_SOURCE } from './algorithms.ts';

export interface NativeStdlibModuleSpec {
  key: string;
  aliases: string[];
  virtualPath: string;
  title: string;
  description: string;
  source: string;
  dependencies: string[];
}

export const NATIVE_STDLIB_SPECS: NativeStdlibModuleSpec[] = [
  {
    key: 'stdlib/sorting',
    aliases: ['stdlib/sorting', 'sorting'],
    virtualPath: 'stdlib/sorting.ejs',
    title: 'Sorting & Searching',
    description: 'Insertion, selection, bubble, merge, quick, heap, counting, radix sort; binary/exponential/ternary search, quickSelect.',
    source: SORTING_STDLIB_SOURCE,
    dependencies: [],
  },
  {
    key: 'stdlib/collections',
    aliases: ['stdlib/collections', 'collections'],
    virtualPath: 'stdlib/collections.ejs',
    title: 'Data Structures & Collections',
    description: 'Deque, LinkedList, HashMap, HashSet, PriorityQueue, and O(1) LRUCache.',
    source: COLLECTIONS_STDLIB_SOURCE,
    dependencies: [],
  },
  {
    key: 'stdlib/trees',
    aliases: ['stdlib/trees', 'trees'],
    virtualPath: 'stdlib/trees.ejs',
    title: 'Trees, Heaps & Range Structures',
    description: 'MinHeap, MaxHeap, BinarySearchTree, AVLTree, Trie, SegmentTree, FenwickTree, and DisjointSet.',
    source: TREES_STDLIB_SOURCE,
    dependencies: [],
  },
  {
    key: 'stdlib/graph',
    aliases: ['stdlib/graph', 'graph'],
    virtualPath: 'stdlib/graph.ejs',
    title: 'Graph Algorithms & Traversal',
    description: 'Graph, BFS, DFS, Dijkstra, Bellman-Ford, Floyd-Warshall, Topological Sort, Cycle/Bipartite/SCC, Kruskal & Prim MST.',
    source: GRAPH_STDLIB_SOURCE,
    dependencies: ['stdlib/trees'],
  },
  {
    key: 'stdlib/dp',
    aliases: ['stdlib/dp', 'dp'],
    virtualPath: 'stdlib/dp.ejs',
    title: 'Dynamic Programming & Optimization',
    description: 'Memoized/iterative Fibonacci, 0/1 & unbounded knapsack, coin change, LCS, LIS, edit distance, MCM, Kadane, rod cutting, weighted interval scheduling.',
    source: DP_STDLIB_SOURCE,
    dependencies: [],
  },
  {
    key: 'stdlib/combinatorics',
    aliases: ['stdlib/combinatorics', 'combinatorics'],
    virtualPath: 'stdlib/combinatorics.ejs',
    title: 'Combinatorics & Backtracking',
    description: 'Factorial, nCr, nCrMod, nPr, Catalan, derangements, Stirling numbers, permutations, combinations, subsets, N-Queens, graph coloring.',
    source: COMBINATORICS_STDLIB_SOURCE,
    dependencies: [],
  },
  {
    key: 'stdlib/number_theory',
    aliases: ['stdlib/number_theory', 'number_theory'],
    virtualPath: 'stdlib/number_theory.ejs',
    title: 'Number Theory & Modular Arithmetic',
    description: 'GCD, LCM, extended GCD, safe modular ops, modPow, modInverse, CRT, primality, Sieve of Eratosthenes, factorization, totient, fast doubling Fibonacci.',
    source: NUMBER_THEORY_STDLIB_SOURCE,
    dependencies: [],
  },
  {
    key: 'stdlib/strings',
    aliases: ['stdlib/strings', 'strings'],
    virtualPath: 'stdlib/strings.ejs',
    title: 'String Processing & Pattern Matching',
    description: 'KMP, Z-algorithm, Rabin-Karp, Manacher longest palindrome, Levenshtein, Hamming, LCP, palindrome/anagram checks, RLE, tokenizer.',
    source: STRINGS_STDLIB_SOURCE,
    dependencies: [],
  },
  {
    key: 'stdlib/bits',
    aliases: ['stdlib/bits', 'bits'],
    virtualPath: 'stdlib/bits.ejs',
    title: 'Bit Manipulation & Binary Encoding',
    description: '32-bit bitwise ops, shifts, popcount, parity, clz32, ctz32, reverseBits32, Gray code, and binary string conversion.',
    source: BITS_STDLIB_SOURCE,
    dependencies: [],
  },
  {
    key: 'stdlib/geometry',
    aliases: ['stdlib/geometry', 'geometry'],
    virtualPath: 'stdlib/geometry.ejs',
    title: 'Computational Geometry',
    description: 'Static 2D computational geometry: points, distances, cross/dot, segment intersection, Shoelace area, point-in-polygon, convex hull, closest pair.',
    source: GEOMETRY_STDLIB_SOURCE,
    dependencies: ['stdlib/sorting'],
  },
  {
    key: 'stdlib/stats',
    aliases: ['stdlib/stats', 'stats'],
    virtualPath: 'stdlib/stats.ejs',
    title: 'Statistics & Numerical Computation',
    description: 'Descriptive statistics, quantiles, z-scores, correlation, OLS linear regression, Horner polynomial, root-finding, numerical integration, matrix ops.',
    source: STATS_STDLIB_SOURCE,
    dependencies: ['stdlib/sorting'],
  },
  {
    key: 'stdlib/algorithms',
    aliases: ['stdlib/algorithms', 'algorithms'],
    virtualPath: 'stdlib/algorithms.ejs',
    title: 'Algorithms Umbrella Catalog',
    description: 'Curated umbrella re-export module spanning sorting, collections, trees, graph, dp, combinatorics, number theory, strings, bits, geometry, and stats.',
    source: ALGORITHMS_STDLIB_SOURCE,
    dependencies: [
      'stdlib/sorting',
      'stdlib/collections',
      'stdlib/trees',
      'stdlib/graph',
      'stdlib/dp',
      'stdlib/combinatorics',
      'stdlib/number_theory',
      'stdlib/strings',
      'stdlib/bits',
      'stdlib/geometry',
      'stdlib/stats',
    ],
  },
];

const BY_SPECIFIER = new Map<string, NativeStdlibModuleSpec>();
const BY_VIRTUAL_PATH = new Map<string, NativeStdlibModuleSpec>();

for (const spec of NATIVE_STDLIB_SPECS) {
  BY_SPECIFIER.set(spec.key, spec);
  BY_VIRTUAL_PATH.set(spec.virtualPath, spec);
  for (const alias of spec.aliases) {
    BY_SPECIFIER.set(alias, spec);
  }
}

export function resolveNativeStdlib(specifier: string): NativeStdlibModuleSpec | undefined {
  const cleaned = String(specifier).trim().replace(/^(\.\/|@)/, '');
  return BY_SPECIFIER.get(cleaned) ?? BY_VIRTUAL_PATH.get(cleaned);
}

export function isNativeStdlibVirtualPath(virtualPath: string): boolean {
  return BY_VIRTUAL_PATH.has(virtualPath);
}

export function getAllNativeStdlibSpecs(): NativeStdlibModuleSpec[] {
  return [...NATIVE_STDLIB_SPECS];
}

export function collectTransitiveNativeStdlib(initialSpecifiers: Iterable<string>): NativeStdlibModuleSpec[] {
  const ordered: NativeStdlibModuleSpec[] = [];
  const visited = new Set<string>();

  const visit = (specKey: string) => {
    const spec = resolveNativeStdlib(specKey);
    if (!spec || visited.has(spec.key)) return;
    visited.add(spec.key);
    for (const dep of spec.dependencies) {
      visit(dep);
    }
    ordered.push(spec);
  };

  for (const s of initialSpecifiers) {
    visit(s);
  }
  return ordered;
}
