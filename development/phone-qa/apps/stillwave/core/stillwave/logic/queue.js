// Pure playback-queue rules. A queue is { order, index, upNext }:
// order is the play context (library or shuffled), index is the position in it,
// upNext holds songs the listener queued by hand, which play first.

export function shuffleOrder(ids, firstId, rand = Math.random) {
  const rest = ids.filter(id => id !== firstId);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return firstId && ids.includes(firstId) ? [firstId, ...rest] : rest;
}

export function contextFor(ids, currentId, shuffled) {
  const order = shuffled ? shuffleOrder(ids, currentId) : ids;
  return { order, index: Math.max(0, order.indexOf(currentId)) };
}

// Songs that will play after the current one, in order.
export function upcoming(queue, repeat) {
  const after = queue.order.slice(queue.index + 1);
  const wrap = repeat === 'all' ? queue.order.slice(0, queue.index + 1) : [];
  return [...queue.upNext.map(id => ({ id, queued: true })), ...[...after, ...wrap].map(id => ({ id, queued: false }))];
}

// Next step, or null at the end of the queue.
export function advance(queue, repeat) {
  if (queue.upNext.length) {
    return { currentId: queue.upNext[0], queue: { ...queue, upNext: queue.upNext.slice(1) } };
  }
  const index = queue.index + 1;
  if (index < queue.order.length) return { currentId: queue.order[index], queue: { ...queue, index } };
  if (repeat === 'all' && queue.order.length) return { currentId: queue.order[0], queue: { ...queue, index: 0 } };
  return null;
}

export function retreat(queue, repeat) {
  const index = queue.index - 1;
  if (index >= 0) return { currentId: queue.order[index], queue: { ...queue, index } };
  if (repeat === 'all' && queue.order.length) {
    const last = queue.order.length - 1;
    return { currentId: queue.order[last], queue: { ...queue, index: last } };
  }
  return null;
}

// Jump to an entry shown in the queue sheet.
export function jumpTo(queue, entry, position) {
  if (entry.queued) {
    return { currentId: entry.id, queue: { ...queue, upNext: queue.upNext.filter((_, i) => i !== position) } };
  }
  return { currentId: entry.id, queue: { ...queue, upNext: queue.upNext, index: queue.order.indexOf(entry.id) } };
}

export const REPEAT_CYCLE = { off: 'all', all: 'one', one: 'off' };
