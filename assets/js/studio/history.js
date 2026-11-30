/**
 * Undo/redo of document snapshots. Snapshots are small plain objects
 * (SVG text and eraser points), so storing whole copies is simple and safe.
 */
export function createHistory(limit = 60) {
  let past = [];
  let future = [];
  return {
    /** Record the state before a change. */
    push(snapshot) {
      past.push(structuredClone(snapshot));
      if (past.length > limit) past.shift();
      future = [];
    },
    undo(current) {
      if (!past.length) return null;
      future.push(structuredClone(current));
      return past.pop();
    },
    redo(current) {
      if (!future.length) return null;
      past.push(structuredClone(current));
      return future.pop();
    },
    clear() { past = []; future = []; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; }
  };
}
