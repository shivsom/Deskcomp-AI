// Works out where she can sit: the top edge of a window, or the taskbar.

const inside = (x, y, r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
// Far enough from the corner to leave the minimise, maximise and close buttons free.
const FROM_RIGHT = 270;
const SMALLEST = 0.5;

/**
 * @param {object} spot {windows, size, seat, screens, at}
 *   windows: front to back, {id, rect, minimized, maximized, popup}
 *   size: her full window size, seat: how far down it her seat is, 0 to 1
 *   at: {x, id?} where she was put, if she was
 * @returns {{id, scale, x, y, seatX}|null}
 */
function onWindow({ windows, size, seat, screens, at = {} }) {
  for (const { id, rect, minimized, maximized, popup } of windows) {
    // Notifications and the like are gone again in seconds.
    if (popup || minimized || maximized || rect.width < 260 || (at.id !== undefined && at.id !== id)) continue;
    const seatX = Math.min(rect.x + rect.width - 60, Math.max(rect.x + 60, at.x ?? rect.x + rect.width - FROM_RIGHT));
    const screen = screens.find((area) => inside(seatX, rect.y + 2, area));
    if (!screen) continue;
    // Something in front of that edge would leave her sitting on air.
    const front = windows.find((other) => !other.minimized && inside(seatX, rect.y + 2, other.rect));
    if (front?.id !== id) continue;
    const scale = Math.min(1, (rect.y - screen.y) / (size.height * seat.top));
    if (scale < SMALLEST) continue;
    const width = Math.round(size.width * scale);
    const height = Math.round(size.height * scale);
    return { id, scale, seatX: seatX - rect.x, x: Math.round(seatX - width / 2), y: Math.round(rect.y - height * seat.line) };
  }
  return null;
}

/** The window whose top edge she was dropped on, if any. */
function droppedOn(windows, seat, reach = 45) {
  return windows.find(({ rect, minimized, maximized, popup }) => !popup && !minimized && !maximized && seat.x > rect.x && seat.x < rect.x + rect.width && Math.abs(seat.y - rect.y) < reach) ?? null;
}

module.exports = { onWindow, droppedOn };
