// Decides whether she was dropped off the edge of the screen.

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const inside = ({ x, y }, b) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;

/**
 * True when much of her window hangs outside every screen, or the mouse let go
 * of her at the outer right or bottom edge. A mouse cannot leave the screen, so
 * the second rule is what makes a drag "all the way" count wherever she is held.
 */
function offScreen(window, mouse, screens) {
  const seen = screens.reduce((sum, screen) => sum + overlap(window, screen), 0) / (window.width * window.height);
  if (seen < 0.6) return true;
  const here = screens.find((screen) => inside(mouse, screen));
  if (!here) return false;
  const pastEdge = [
    mouse.x >= here.x + here.width - 3 && { x: here.x + here.width + 5, y: mouse.y },
    mouse.y >= here.y + here.height - 3 && { x: mouse.x, y: here.y + here.height + 5 },
  ].filter(Boolean);
  return pastEdge.some((point) => !screens.some((screen) => inside(point, screen)));
}

module.exports = { offScreen };
