// Scroll + mouse state shared between the DOM and the 3D scene.
// Written by App.jsx event handlers, read every frame by the 3D components.
export const scrollState = {
  progress: 0,
  section: 0,
  mouseX: 0,
  mouseY: 0,
  mouseActive: false,
  velocity: 0,
};
