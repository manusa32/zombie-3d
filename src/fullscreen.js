// Full screen: the game covers the whole display with the browser's bars hidden.
// Browsers that allow it get a button that enters and leaves full screen. iPhone
// Safari allows no full screen for a page, so there the button is left out; the
// game already covers the panel, and an app added to the home screen runs full
// screen by itself (see the web app meta tags in index.html).

import { addButton } from './hud.js';
import { registerIcons } from './icons.js';

const root = () => document.documentElement;

function supported() {
  return !!(root().requestFullscreen || root().webkitRequestFullscreen);
}

export function isFullscreen() {
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

export function toggleFullscreen() {
  if (isFullscreen()) {
    const exit = document.exitFullscreen ?? document.webkitExitFullscreen;
    exit?.call(document)?.catch?.(() => {});
  } else {
    const enter = root().requestFullscreen ?? root().webkitRequestFullscreen;
    enter?.call(root())?.catch?.(() => {});
  }
}

/// A button that enters and leaves full screen, showing the matching symbol.
/// Returns a function that removes its listeners, for the scene's dispose().
export function addFullscreenButton(style) {
  if (!supported()) return () => {};
  registerIcons(['maximize', 'minimize']);

  const button = addButton({
    icon: 'maximize',
    label: 'Full screen',
    onPress: toggleFullscreen,
    style
  });
  const sync = () => {
    button.style.backgroundImage = `var(--icon-${isFullscreen() ? 'minimize' : 'maximize'})`;
  };
  document.addEventListener('fullscreenchange', sync);
  document.addEventListener('webkitfullscreenchange', sync);
  sync();

  return () => {
    document.removeEventListener('fullscreenchange', sync);
    document.removeEventListener('webkitfullscreenchange', sync);
    button.remove();
  };
}
