import React, { useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Dimensions,
  PanResponder,
  StatusBar,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const ROWS = 16;
const COLS = 20;
const { width: SCREEN_WIDTH } = Dimensions.get('window');
const GRID_HORIZONTAL_PADDING = 32;
const CELL_GAP = 1;
const CELL_SIZE = Math.floor(
  (SCREEN_WIDTH - GRID_HORIZONTAL_PADDING - (COLS - 1) * CELL_GAP) / COLS
);

// ─── Grid helpers ────────────────────────────────────────────────────────────

type CellType = 'empty' | 'start' | 'end';
type VizState = 'open' | 'closed' | 'path' | 'linePivot' | null;
type Cell = {
  r: number;
  c: number;
  wall: boolean;
  type: CellType;
  vizState: VizState;
  g?: number;
  f?: number;
  parent?: Cell | null;
};
type Grid = Cell[][];

function createGrid(): Grid {
  const g: Grid = [];
  for (let r = 0; r < ROWS; r++) {
    g[r] = [];
    for (let c = 0; c < COLS; c++) {
      g[r][c] = { r, c, wall: false, type: 'empty', vizState: null };
    }
  }
  g[8][2].type = 'start';
  g[8][17].type = 'end';
  return g;
}

// Ready-made demo maze for the "Load Demo" button.
function createDemoGrid() {
  const g = createGrid();
  const walls: [number, number][] = [];
  // Vertical wall down column 9, with a gap near the bottom.
  for (let r = 1; r <= 12; r++) walls.push([r, 9]);
  // Short branch jutting right at the top.
  for (let c = 9; c <= 13; c++) walls.push([1, c]);
  // Box-like obstacle in the upper-left quadrant.
  for (let r = 3; r <= 5; r++) walls.push([r, 4]);
  for (let c = 4; c <= 6; c++) walls.push([5, c]);
  // L-shape on the right side that the path has to wrap around.
  for (let r = 10; r <= 14; r++) walls.push([r, 15]);
  for (let c = 12; c <= 15; c++) walls.push([14, c]);
  for (const [r, c] of walls) {
    if (g[r][c].type === 'empty') g[r][c].wall = true;
  }
  return g;
}

function heuristic(a, b) {
  return Math.abs(a.r - b.r) + Math.abs(a.c - b.c);
}

function getNeighbors(grid, cell) {
  const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  return dirs
    .map(([dr, dc]) => {
      const nr = cell.r + dr, nc = cell.c + dc;
      if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) return null;
      return grid[nr][nc];
    })
    .filter(Boolean);
}

function deepClone(grid) {
  return grid.map(row => row.map(cell => ({ ...cell })));
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Bresenham line between two grid cells, inclusive of both endpoints.
function bresenhamLine(r0, c0, r1, c1) {
  const points = [];
  const dr = Math.abs(r1 - r0);
  const dc = Math.abs(c1 - c0);
  const sr = r0 < r1 ? 1 : -1;
  const sc = c0 < c1 ? 1 : -1;
  let err = dc - dr;
  let r = r0, c = c0;
  while (true) {
    points.push({ r, c });
    if (r === r1 && c === c1) break;
    const e2 = 2 * err;
    if (e2 > -dr) { err -= dr; c += sc; }
    if (e2 < dc) { err += dc; r += sr; }
  }
  return points;
}

// ─── Cell colors ─────────────────────────────────────────────────────────────

const CELL_COLORS = {
  empty:     '#F1EFE8',
  wall:      '#2C2C2A',
  start:     '#1D9E75',
  end:       '#E24B4A',
  open:      '#B5D4F4',
  closed:    '#378ADD',
  path:      '#EF9F27',
  linePivot: '#FFD166',
};

// ─── Tutorial + hint copy ────────────────────────────────────────────────────

const TUTORIAL_STEPS = [
  {
    emoji: '🎯',
    title: 'Welcome to A* Pathfinder!',
    body: 'A* (A-star) is a smart pathfinding algorithm used in games, robotics, and GPS. This app lets you watch it work step by step.',
  },
  {
    emoji: '🟢  🔴',
    title: 'Start and End',
    body: 'The green cell is where the path begins. The red cell is the destination. A* finds the shortest path between them.',
  },
  {
    emoji: '🧱  📏',
    title: 'Walls and Lines',
    body: 'Black cells are walls — obstacles the path must go around. Tap or drag in Wall mode to toggle them. Switch to the Line tool to drag your finger and paint a continuous wall.',
  },
  {
    emoji: '🔵',
    title: 'Exploration',
    body: 'When you press Find Path, light-blue cells are "open" (still being considered) and dark-blue cells are "closed" (already checked). A* always picks the most promising direction first.',
  },
  {
    emoji: '🟠',
    title: 'The Optimal Path',
    body: 'Orange dots show the final shortest path. Notice it goes around walls and is never longer than it needs to be — that\'s the magic of A*.',
  },
  {
    emoji: '🚀',
    title: 'Ready to Try?',
    body: 'Press 📦 Load Demo for a ready-made maze, then ▶ Find Path. Or draw your own walls. Tap the ? button in the top corner to re-open this tutorial any time.',
  },
];

function getModeHint(mode: string) {
  switch (mode) {
    case 'wall':
      return '🧱  Tap or drag cells to toggle walls.';
    case 'line':
      return '📏  Drag your finger across the grid to draw a wall line.';
    case 'start':
      return '🟢  Tap any cell to move the start point.';
    case 'end':
      return '🔴  Tap any cell to move the end point.';
    default:
      return '';
  }
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function AStarScreen() {
  const [grid, setGrid] = useState(() => createGrid());
  const [mode, setMode] = useState('wall'); // 'wall' | 'start' | 'end' | 'line'
  const [stats, setStats] = useState('Tap 📦 Load Demo to try a ready-made maze, or draw your own.');
  const [running, setRunning] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(true);
  const [tutorialStep, setTutorialStep] = useState(0);

  const gridRef = useRef(grid);
  gridRef.current = grid;
  const runningRef = useRef(false);
  // Read latest mode from a ref so the PanResponder (created once) sees changes.
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // ── Paint a cell ──────────────────────────────────────────────────────────

  // Tracks the last cell the finger painted during a line-mode drag, so
  // Bresenham can fill any cells the finger "jumped over" between events.
  const lastDragCellRef = useRef<{ r: number; c: number } | null>(null);

  const paintCell = useCallback((r: number, c: number) => {
    if (runningRef.current) return;
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return;

    const currentMode = modeRef.current;
    if (currentMode === 'line') return; // line mode is handled by the drag helpers

    setGrid(prev => {
      const next = deepClone(prev);
      const cell = next[r][c];

      if (currentMode === 'wall') {
        if (cell.type === 'start' || cell.type === 'end') return prev;
        cell.wall = !cell.wall;
        cell.vizState = null;
      } else if (currentMode === 'start') {
        if (cell.type === 'end') return prev;
        for (const row of next) for (const cl of row) if (cl.type === 'start') cl.type = 'empty';
        next[r][c].wall = false;
        next[r][c].type = 'start';
        next[r][c].vizState = null;
      } else if (currentMode === 'end') {
        if (cell.type === 'start') return prev;
        for (const row of next) for (const cl of row) if (cl.type === 'end') cl.type = 'empty';
        next[r][c].wall = false;
        next[r][c].type = 'end';
        next[r][c].vizState = null;
      }
      return next;
    });
  }, []);

  // ── Line-mode drag handlers (continuous freehand wall drawing) ───────────

  const startLineDrag = useCallback((r: number, c: number) => {
    if (runningRef.current) return;
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return;
    lastDragCellRef.current = { r, c };
    setGrid(prev => {
      const next = deepClone(prev);
      const cell = next[r][c];
      if (cell.type !== 'start' && cell.type !== 'end') {
        cell.wall = true;
        cell.vizState = null;
      }
      return next;
    });
    setStats('Drawing line… release to finish.');
  }, []);

  const continueLineDrag = useCallback((r: number, c: number) => {
    if (runningRef.current) return;
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return;
    const last = lastDragCellRef.current;
    if (!last || (last.r === r && last.c === c)) return;
    const points = bresenhamLine(last.r, last.c, r, c);
    lastDragCellRef.current = { r, c };
    setGrid(prev => {
      const next = deepClone(prev);
      for (const p of points) {
        const cell = next[p.r][p.c];
        if (cell.type === 'start' || cell.type === 'end') continue;
        cell.wall = true;
        cell.vizState = null;
      }
      return next;
    });
  }, []);

  const endLineDrag = useCallback(() => {
    if (lastDragCellRef.current) {
      lastDragCellRef.current = null;
      setStats('Line drawn. Drag again to add another, or switch tools.');
    }
  }, []);

  // ── Touch → grid coords ───────────────────────────────────────────────────

  const paintCellRef = useRef(paintCell);
  paintCellRef.current = paintCell;
  const startLineDragRef = useRef(startLineDrag);
  startLineDragRef.current = startLineDrag;
  const continueLineDragRef = useRef(continueLineDrag);
  continueLineDragRef.current = continueLineDrag;
  const endLineDragRef = useRef(endLineDrag);
  endLineDragRef.current = endLineDrag;

  const coordsFromEvent = (evt: any) => {
    const { locationX, locationY } = evt.nativeEvent;
    return {
      r: Math.floor(locationY / (CELL_SIZE + CELL_GAP)),
      c: Math.floor(locationX / (CELL_SIZE + CELL_GAP)),
    };
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => !runningRef.current,
      onMoveShouldSetPanResponder: () => !runningRef.current,
      onPanResponderGrant: evt => {
        const { r, c } = coordsFromEvent(evt);
        if (modeRef.current === 'line') startLineDragRef.current(r, c);
        else paintCellRef.current(r, c);
      },
      onPanResponderMove: evt => {
        const { r, c } = coordsFromEvent(evt);
        if (modeRef.current === 'line') continueLineDragRef.current(r, c);
        else paintCellRef.current(r, c);
      },
      onPanResponderRelease: () => {
        if (modeRef.current === 'line') endLineDragRef.current();
      },
      onPanResponderTerminate: () => {
        if (modeRef.current === 'line') endLineDragRef.current();
      },
    })
  ).current;

  // ── Clear path ────────────────────────────────────────────────────────────

  const clearPath = useCallback(() => {
    if (runningRef.current) return;
    lastDragCellRef.current = null;
    setGrid(prev => {
      const next = deepClone(prev);
      for (let r = 0; r < ROWS; r++)
        for (let c = 0; c < COLS; c++)
          next[r][c].vizState = null;
      return next;
    });
    setStats('Path cleared. Draw more walls or find path again.');
  }, []);

  // ── Reset grid ────────────────────────────────────────────────────────────

  const resetGrid = useCallback(() => {
    if (runningRef.current) return;
    lastDragCellRef.current = null;
    setGrid(createGrid());
    setStats('Grid reset. Draw walls and find a path!');
  }, []);

  // ── Switch mode ───────────────────────────────────────────────────────────

  const switchMode = useCallback((newMode: string) => {
    if (runningRef.current) return;
    setMode(newMode);
    lastDragCellRef.current = null;
    if (newMode === 'line') setStats('Line mode: drag your finger to paint a wall.');
  }, []);

  // ── Load demo maze ────────────────────────────────────────────────────────

  const loadDemo = useCallback(() => {
    if (runningRef.current) return;
    lastDragCellRef.current = null;
    setGrid(createDemoGrid());
    setStats('Demo maze loaded! Press ▶ Find Path to watch A* solve it.');
  }, []);

  // ── Tutorial controls ─────────────────────────────────────────────────────

  const openTutorial = useCallback(() => {
    setTutorialStep(0);
    setTutorialOpen(true);
  }, []);

  const closeTutorial = useCallback(() => {
    setTutorialOpen(false);
  }, []);

  const nextTutorialStep = useCallback(() => {
    setTutorialStep(s => {
      if (s >= TUTORIAL_STEPS.length - 1) {
        setTutorialOpen(false);
        return 0;
      }
      return s + 1;
    });
  }, []);

  const prevTutorialStep = useCallback(() => {
    setTutorialStep(s => Math.max(0, s - 1));
  }, []);


  // ── A* Algorithm ─────────────────────────────────────────────────────────

  const runAStar = useCallback(async () => {
    if (runningRef.current) return;

    const snapshot = deepClone(gridRef.current);

    let startNode = null, endNode = null;
    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        if (snapshot[r][c].type === 'start') startNode = snapshot[r][c];
        if (snapshot[r][c].type === 'end') endNode = snapshot[r][c];
      }

    if (!startNode || !endNode) {
      setStats('Please set both start and end points!');
      return;
    }

    for (let r = 0; r < ROWS; r++)
      for (let c = 0; c < COLS; c++) {
        snapshot[r][c].vizState = null;
        snapshot[r][c].g = Infinity;
        snapshot[r][c].f = Infinity;
        snapshot[r][c].parent = null;
      }

    startNode.g = 0;
    startNode.f = heuristic(startNode, endNode);

    runningRef.current = true;
    setRunning(true);
    setStats('Running A* algorithm...');

    let openSet = [startNode];
    const closedSet = new Set();
    let steps = 0;
    let found = false;

    while (openSet.length > 0) {
      openSet.sort((a, b) => a.f - b.f);
      const current = openSet.shift();

      if (current.r === endNode.r && current.c === endNode.c) {
        const path = [];
        let node = endNode;
        while (node && !(node.r === startNode.r && node.c === startNode.c)) {
          path.unshift(node);
          node = node.parent;
        }

        for (let i = 0; i < path.length - 1; i++) {
          const n = path[i];
          if (snapshot[n.r][n.c].type === 'empty') {
            snapshot[n.r][n.c].vizState = 'path';
          }
          if (i % 2 === 0) {
            setGrid(deepClone(snapshot));
            await sleep(25);
          }
        }
        setGrid(deepClone(snapshot));
        setStats(`✓ Path found!  Length: ${path.length - 1} cells  |  Explored: ${steps} nodes`);
        found = true;
        break;
      }

      closedSet.add(`${current.r},${current.c}`);
      if (snapshot[current.r][current.c].type === 'empty') {
        snapshot[current.r][current.c].vizState = 'closed';
      }

      for (const nb of getNeighbors(snapshot, current)) {
        if (nb.wall || closedSet.has(`${nb.r},${nb.c}`)) continue;
        const tentG = current.g + 1;
        if (tentG < nb.g) {
          nb.parent = current;
          nb.g = tentG;
          nb.f = nb.g + heuristic(nb, endNode);
          if (!openSet.find(n => n.r === nb.r && n.c === nb.c)) {
            openSet.push(nb);
            if (snapshot[nb.r][nb.c].type === 'empty') {
              snapshot[nb.r][nb.c].vizState = 'open';
            }
          }
        }
      }

      steps++;
      if (steps % 4 === 0) {
        setGrid(deepClone(snapshot));
        await sleep(14);
      }
    }

    if (!found) {
      setStats('✗ No path found! End is blocked by walls.');
    }

    runningRef.current = false;
    setRunning(false);
  }, []);

  // ── Render ────────────────────────────────────────────────────────────────

  const getCellColor = cell => {
    if (cell.type === 'start') return CELL_COLORS.start;
    if (cell.type === 'end')   return CELL_COLORS.end;
    if (cell.wall)             return CELL_COLORS.wall;
    if (cell.vizState)         return CELL_COLORS[cell.vizState] || CELL_COLORS.empty;
    return CELL_COLORS.empty;
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />

      <View style={styles.headerRow}>
        <View style={styles.headerText}>
          <Text style={styles.title}>A* Pathfinder</Text>
          <Text style={styles.subtitle}>Artificial Intelligence · Heuristic Search</Text>
        </View>
        <TouchableOpacity
          style={styles.helpBtn}
          onPress={openTutorial}
          accessibilityLabel="Open tutorial"
        >
          <Text style={styles.helpBtnText}>?</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.hintBar}>
        <Text style={styles.hintText}>{getModeHint(mode)}</Text>
      </View>

      <View style={styles.modeRow}>
        {[
          { key: 'wall',  label: '🧱 Wall' },
          { key: 'line',  label: '📏 Line' },
          { key: 'start', label: '🟢 Start' },
          { key: 'end',   label: '🔴 End' },
        ].map(({ key, label }) => (
          <TouchableOpacity
            key={key}
            style={[styles.modeBtn, mode === key && styles.modeBtnActive]}
            onPress={() => switchMode(key)}
          >
            <Text style={[styles.modeBtnText, mode === key && styles.modeBtnTextActive]}>
              {label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.legend}>
        {[
          { color: CELL_COLORS.start,  label: 'Start' },
          { color: CELL_COLORS.end,    label: 'End' },
          { color: CELL_COLORS.wall,   label: 'Wall' },
          { color: CELL_COLORS.open,   label: 'Open' },
          { color: CELL_COLORS.closed, label: 'Closed' },
          { color: CELL_COLORS.path,   label: 'Path' },
        ].map(({ color, label }) => (
          <View key={label} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: color }]} />
            <Text style={styles.legendText}>{label}</Text>
          </View>
        ))}
      </View>

      <View style={styles.gridShadow}>
        <View
          style={styles.gridWrapper}
          pointerEvents="box-only"
          {...panResponder.panHandlers}
        >
          {grid.map((row, r) => (
            <View key={r} style={styles.row}>
              {row.map((cell, c) => (
                <View
                  key={c}
                  style={[
                    styles.cell,
                    { backgroundColor: getCellColor(cell) },
                  ]}
                >
                  {cell.vizState === 'path' && <View style={styles.pathInner} />}
                </View>
              ))}
            </View>
          ))}
        </View>
      </View>

      <Text style={styles.stats}>{stats}</Text>

      <View style={styles.primaryActionRow}>
        <TouchableOpacity
          style={[styles.btnFindBig, running && styles.btnDisabled]}
          onPress={runAStar}
          disabled={running}
          activeOpacity={0.85}
        >
          <Text style={styles.btnFindBigText}>
            {running ? '⏳  Running…' : '▶  Find Path'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.btnDemoBig, running && styles.btnDisabled]}
          onPress={loadDemo}
          disabled={running}
          activeOpacity={0.85}
        >
          <Text style={styles.btnDemoBigText}>📦  Demo</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.secondaryActionRow}>
        <TouchableOpacity
          style={[styles.ghostBtn, running && styles.btnDisabled]}
          onPress={clearPath}
          disabled={running}
        >
          <Text style={styles.ghostBtnText}>↺  Clear Path</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.ghostBtn, running && styles.btnDisabled]}
          onPress={resetGrid}
          disabled={running}
        >
          <Text style={styles.ghostBtnText}>✕  Reset Grid</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.infoBox}>
        <Text style={styles.infoTitle}>How A* Works</Text>
        <Text style={styles.infoText}>
          f(n) = g(n) + h(n){'\n'}
          g = cost from start  ·  h = Manhattan distance to end{'\n'}
          Blue = explored nodes  ·  Orange = optimal path
        </Text>
      </View>

      <Modal
        visible={tutorialOpen}
        transparent
        animationType="fade"
        onRequestClose={closeTutorial}
      >
        <View style={styles.tutorialBackdrop}>
          <View style={styles.tutorialCard}>
            <Text style={styles.tutorialStepNum}>
              STEP {tutorialStep + 1} / {TUTORIAL_STEPS.length}
            </Text>

            <View style={styles.tutorialProgress}>
              {TUTORIAL_STEPS.map((_, i) => (
                <View
                  key={i}
                  style={[
                    styles.tutorialDot,
                    i === tutorialStep && styles.tutorialDotActive,
                  ]}
                />
              ))}
            </View>

            <Text style={styles.tutorialEmoji}>{TUTORIAL_STEPS[tutorialStep].emoji}</Text>
            <Text style={styles.tutorialTitle}>{TUTORIAL_STEPS[tutorialStep].title}</Text>
            <Text style={styles.tutorialBody}>{TUTORIAL_STEPS[tutorialStep].body}</Text>

            <View style={styles.tutorialNav}>
              <TouchableOpacity
                style={[
                  styles.tutorialNavBtn,
                  tutorialStep === 0 && styles.tutorialNavBtnDisabled,
                ]}
                onPress={prevTutorialStep}
                disabled={tutorialStep === 0}
              >
                <Text style={styles.tutorialNavBtnText}>← Back</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tutorialNavBtn, styles.tutorialNavBtnPrimary]}
                onPress={nextTutorialStep}
              >
                <Text style={[styles.tutorialNavBtnText, styles.tutorialNavBtnTextPrimary]}>
                  {tutorialStep === TUTORIAL_STEPS.length - 1 ? "Got it! 🚀" : 'Next →'}
                </Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity onPress={closeTutorial} style={styles.tutorialSkip}>
              <Text style={styles.tutorialSkipText}>Skip tutorial</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FAFAF8',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 20,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  headerText: {
    flex: 1,
  },
  helpBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#E5E3DA',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  helpBtnText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#5F5E5A',
    lineHeight: 20,
  },
  hintBar: {
    backgroundColor: '#1D9E75',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    marginBottom: 12,
    shadowColor: '#1D9E75',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18,
    shadowRadius: 6,
    elevation: 2,
  },
  hintText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  btnDemo: {
    backgroundColor: '#3B82C4',
    borderColor: '#3B82C4',
  },
  btnDemoText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 13,
  },
  gridShadow: {
    alignSelf: 'center',
    borderRadius: 10,
    backgroundColor: '#D3D1C7',
    padding: 4,
    marginBottom: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 10,
    elevation: 4,
  },
  primaryActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
    marginBottom: 10,
  },
  btnFindBig: {
    flex: 2,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1D9E75',
    shadowColor: '#1D9E75',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 6,
  },
  btnFindBigText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  btnDemoBig: {
    flex: 1,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#3B82C4',
    shadowColor: '#3B82C4',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 6,
  },
  btnDemoBigText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  secondaryActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  ghostBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: '#D3D1C7',
  },
  ghostBtnText: {
    color: '#5F5E5A',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  tutorialBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  tutorialCard: {
    backgroundColor: '#FAFAF8',
    borderRadius: 16,
    padding: 24,
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
  },
  tutorialStepNum: {
    fontSize: 10,
    color: '#888780',
    letterSpacing: 1.5,
    marginBottom: 8,
    fontWeight: '600',
  },
  tutorialProgress: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 16,
  },
  tutorialDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#D3D1C7',
  },
  tutorialDotActive: {
    backgroundColor: '#1D9E75',
    width: 20,
  },
  tutorialEmoji: {
    fontSize: 56,
    marginBottom: 10,
    textAlign: 'center',
  },
  tutorialTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1a1a18',
    marginBottom: 10,
    textAlign: 'center',
  },
  tutorialBody: {
    fontSize: 14,
    color: '#5F5E5A',
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: 22,
  },
  tutorialNav: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  tutorialNavBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    backgroundColor: '#fff',
    borderWidth: 0.5,
    borderColor: '#B4B2A9',
  },
  tutorialNavBtnPrimary: {
    backgroundColor: '#1D9E75',
    borderColor: '#1D9E75',
  },
  tutorialNavBtnDisabled: {
    opacity: 0.35,
  },
  tutorialNavBtnText: {
    fontSize: 13,
    color: '#3d3d3a',
    fontWeight: '600',
  },
  tutorialNavBtnTextPrimary: {
    color: '#fff',
  },
  tutorialSkip: {
    marginTop: 14,
    paddingVertical: 4,
  },
  tutorialSkipText: {
    fontSize: 11,
    color: '#888780',
    textDecorationLine: 'underline',
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#1a1a18',
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 12,
    color: '#888780',
    marginBottom: 14,
    letterSpacing: 0.3,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 2,
    elevation: 1,
  },
  modeBtnActive: {
    backgroundColor: '#1a1a18',
    shadowColor: '#1a1a18',
    shadowOpacity: 0.28,
    shadowOffset: { width: 0, height: 3 },
    shadowRadius: 6,
    elevation: 3,
  },
  modeBtnText: {
    fontSize: 12,
    color: '#5F5E5A',
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  modeBtnTextActive: {
    color: '#fff',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 0.5,
    borderColor: '#B4B2A9',
    alignItems: 'center',
    backgroundColor: '#fff',
  },
  btnFind: {
    flex: 2,
    backgroundColor: '#1D9E75',
    borderColor: '#1D9E75',
  },
  btnFindText: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 13,
  },
  actionBtnText: {
    fontSize: 12,
    color: '#3d3d3a',
    fontWeight: '500',
  },
  btnDisabled: {
    opacity: 0.45,
  },
  stats: {
    fontSize: 11,
    color: '#5F5E5A',
    backgroundColor: '#F1EFE8',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginBottom: 10,
    minHeight: 32,
    textAlign: 'center',
    fontFamily: 'monospace',
    overflow: 'hidden',
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  legendDot: {
    width: 10,
    height: 10,
    borderRadius: 2,
    borderWidth: 0.5,
    borderColor: '#D3D1C7',
  },
  legendText: {
    fontSize: 10,
    color: '#888780',
  },
  gridWrapper: {
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#D3D1C7',
  },
  row: {
    flexDirection: 'row',
    gap: CELL_GAP,
    marginBottom: CELL_GAP,
  },
  cell: {
    width: CELL_SIZE,
    height: CELL_SIZE,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pathInner: {
    width: CELL_SIZE * 0.45,
    height: CELL_SIZE * 0.45,
    borderRadius: CELL_SIZE,
    backgroundColor: '#BA7517',
  },
  infoBox: {
    marginTop: 14,
    padding: 12,
    backgroundColor: '#F1EFE8',
    borderRadius: 8,
    borderWidth: 0.5,
    borderColor: '#D3D1C7',
  },
  infoTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: '#3d3d3a',
    marginBottom: 4,
  },
  infoText: {
    fontSize: 11,
    color: '#5F5E5A',
    lineHeight: 17,
    fontFamily: 'monospace',
  },
});
