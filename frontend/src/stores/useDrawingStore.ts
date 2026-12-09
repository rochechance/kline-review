import { useSyncExternalStore } from 'react';
import { DrawingItem } from '../utils/vectorSerializer';

export interface DrawingState {
  drawings: DrawingItem[];
  selectedDrawingId: string | null;
  selectedId: string | null;
  history: DrawingItem[][];
  undoStack: DrawingItem[][];
  canUndo: boolean;
}

function cloneItem(item: DrawingItem): DrawingItem {
  return {
    ...item,
    points: item.points ? item.points.map((p) => ({ ...p })) : [],
    properties: item.properties ? { ...item.properties } : undefined,
  };
}

function cloneDrawings(items: DrawingItem[]): DrawingItem[] {
  return items.map(cloneItem);
}

const MAX_HISTORY_LENGTH = 50;

export interface DrawingStore {
  getState: () => DrawingState;
  setState: (updater: Partial<DrawingState> | ((state: DrawingState) => Partial<DrawingState>)) => void;
  subscribe: (listener: () => void) => () => void;

  addDrawing: (drawing: DrawingItem) => void;
  updateDrawing: (drawing: DrawingItem) => void;
  deleteDrawing: (id: string) => void;
  deleteSelected: () => void;
  clearDrawings: () => void;
  smartDelete: () => void;
  undo: () => boolean;
  selectDrawing: (id: string | null) => void;
  setDrawings: (drawings: DrawingItem[], saveToHistory?: boolean) => void;
  clearHistory: () => void;
  reset: () => void;
}

export function createDrawingStore(initialDrawings: DrawingItem[] = []): DrawingStore {
  let state: DrawingState = {
    drawings: cloneDrawings(initialDrawings),
    selectedDrawingId: null,
    selectedId: null,
    history: [],
    undoStack: [],
    canUndo: false,
  };

  const listeners = new Set<() => void>();

  const notify = () => {
    listeners.forEach((listener) => {
      try {
        listener();
      } catch (err) {
        console.error('Error in drawingStore listener:', err);
      }
    });
  };

  const pushHistory = (currentDrawings: DrawingItem[]) => {
    const nextHistory = [...state.history, cloneDrawings(currentDrawings)];
    if (nextHistory.length > MAX_HISTORY_LENGTH) {
      nextHistory.shift();
    }
    return nextHistory;
  };

  const store: DrawingStore = {
    getState: () => state,

    setState: (updater) => {
      const partial = typeof updater === 'function' ? updater(state) : updater;
      const hasHistory =
        Object.prototype.hasOwnProperty.call(partial, 'history') && partial.history !== undefined;
      const hasUndoStack =
        Object.prototype.hasOwnProperty.call(partial, 'undoStack') && partial.undoStack !== undefined;
      let history = state.history;
      if (hasHistory && hasUndoStack) {
        const historyChanged = partial.history !== state.history;
        const undoStackChanged = partial.undoStack !== state.undoStack;
        history = undoStackChanged && !historyChanged ? [...partial.undoStack!] : [...partial.history!];
      } else if (hasHistory) {
        history = [...partial.history!];
      } else if (hasUndoStack) {
        history = [...partial.undoStack!];
      }

      const hasSelectedId =
        Object.prototype.hasOwnProperty.call(partial, 'selectedId') && partial.selectedId !== undefined;
      const hasSelectedDrawingId =
        Object.prototype.hasOwnProperty.call(partial, 'selectedDrawingId') &&
        partial.selectedDrawingId !== undefined;
      let selectedId = state.selectedId;
      if (hasSelectedId && hasSelectedDrawingId) {
        const selectedIdChanged = partial.selectedId !== state.selectedId;
        const selectedDrawingIdChanged = partial.selectedDrawingId !== state.selectedDrawingId;
        selectedId =
          selectedDrawingIdChanged && !selectedIdChanged
            ? partial.selectedDrawingId!
            : partial.selectedId!;
      } else if (hasSelectedId) {
        selectedId = partial.selectedId!;
      } else if (hasSelectedDrawingId) {
        selectedId = partial.selectedDrawingId!;
      }

      state = {
        ...state,
        ...partial,
        selectedId,
        selectedDrawingId: selectedId,
        history,
        undoStack: history,
        canUndo: history.length > 0,
      };
      notify();
    },

    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    addDrawing: (drawing: DrawingItem) => {
      const nextHistory = pushHistory(state.drawings);
      const nextDrawings = [...state.drawings, cloneItem(drawing)];
      state = {
        ...state,
        drawings: nextDrawings,
        history: nextHistory,
        undoStack: nextHistory,
        canUndo: nextHistory.length > 0,
      };
      notify();
    },

    updateDrawing: (drawing: DrawingItem) => {
      const exists = state.drawings.some((d) => d.id === drawing.id);
      if (!exists) return;

      const nextHistory = pushHistory(state.drawings);
      const nextDrawings = state.drawings.map((d) => (d.id === drawing.id ? cloneItem(drawing) : d));
      state = {
        ...state,
        drawings: nextDrawings,
        history: nextHistory,
        undoStack: nextHistory,
        canUndo: nextHistory.length > 0,
      };
      notify();
    },

    deleteDrawing: (id: string) => {
      const exists = state.drawings.some((d) => d.id === id);
      if (!exists) return;

      const nextHistory = pushHistory(state.drawings);
      const nextDrawings = state.drawings.filter((d) => d.id !== id);
      const clearSelection = state.selectedDrawingId === id || state.selectedId === id;

      state = {
        ...state,
        drawings: nextDrawings,
        selectedDrawingId: clearSelection ? null : state.selectedDrawingId,
        selectedId: clearSelection ? null : state.selectedId,
        history: nextHistory,
        undoStack: nextHistory,
        canUndo: nextHistory.length > 0,
      };
      notify();
    },

    deleteSelected: () => {
      const targetId = state.selectedDrawingId || state.selectedId;
      if (targetId) {
        store.deleteDrawing(targetId);
      }
    },

    clearDrawings: () => {
      if (state.drawings.length === 0) return;

      const nextHistory = pushHistory(state.drawings);
      state = {
        ...state,
        drawings: [],
        selectedDrawingId: null,
        selectedId: null,
        history: nextHistory,
        undoStack: nextHistory,
        canUndo: nextHistory.length > 0,
      };
      notify();
    },

    smartDelete: () => {
      const targetId = state.selectedDrawingId || state.selectedId;
      if (targetId && state.drawings.some((d) => d.id === targetId)) {
        store.deleteDrawing(targetId);
      } else {
        store.clearDrawings();
      }
    },

    undo: () => {
      if (state.history.length === 0) {
        return false;
      }

      const nextHistory = [...state.history];
      const previousDrawings = nextHistory.pop() || [];

      // Check if selected drawing still exists in restored drawings
      const selectedId = state.selectedDrawingId || state.selectedId;
      const keepSelected = selectedId ? previousDrawings.some((d) => d.id === selectedId) : false;

      state = {
        ...state,
        drawings: cloneDrawings(previousDrawings),
        selectedDrawingId: keepSelected ? selectedId : null,
        selectedId: keepSelected ? selectedId : null,
        history: nextHistory,
        undoStack: nextHistory,
        canUndo: nextHistory.length > 0,
      };
      notify();
      return true;
    },

    selectDrawing: (id: string | null) => {
      state = {
        ...state,
        selectedDrawingId: id,
        selectedId: id,
      };
      notify();
    },

    setDrawings: (newDrawings: DrawingItem[], saveToHistory = false) => {
      const nextHistory = saveToHistory ? pushHistory(state.drawings) : state.history;
      const cloned = cloneDrawings(newDrawings);
      const selectedId = state.selectedDrawingId || state.selectedId;
      const keepSelected = selectedId ? cloned.some((d) => d.id === selectedId) : false;

      state = {
        ...state,
        drawings: cloned,
        selectedDrawingId: keepSelected ? selectedId : null,
        selectedId: keepSelected ? selectedId : null,
        history: nextHistory,
        undoStack: nextHistory,
        canUndo: nextHistory.length > 0,
      };
      notify();
    },

    clearHistory: () => {
      state = {
        ...state,
        history: [],
        undoStack: [],
        canUndo: false,
      };
      notify();
    },

    reset: () => {
      state = {
        drawings: [],
        selectedDrawingId: null,
        selectedId: null,
        history: [],
        undoStack: [],
        canUndo: false,
      };
      notify();
    },
  };

  return store;
}

export const drawingStore = createDrawingStore();

export function useDrawingStore<T = DrawingState>(
  selector: (state: DrawingState) => T = (s) => s as unknown as T,
  store: DrawingStore = drawingStore
): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState())
  );
}

// Convenience bindings on useDrawingStore
useDrawingStore.getState = drawingStore.getState;
useDrawingStore.setState = drawingStore.setState;
useDrawingStore.subscribe = drawingStore.subscribe;
useDrawingStore.addDrawing = drawingStore.addDrawing;
useDrawingStore.updateDrawing = drawingStore.updateDrawing;
useDrawingStore.deleteDrawing = drawingStore.deleteDrawing;
useDrawingStore.deleteSelected = drawingStore.deleteSelected;
useDrawingStore.clearDrawings = drawingStore.clearDrawings;
useDrawingStore.smartDelete = drawingStore.smartDelete;
useDrawingStore.undo = drawingStore.undo;
useDrawingStore.selectDrawing = drawingStore.selectDrawing;
useDrawingStore.setDrawings = drawingStore.setDrawings;
useDrawingStore.clearHistory = drawingStore.clearHistory;
useDrawingStore.reset = drawingStore.reset;
