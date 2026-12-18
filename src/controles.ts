// src/controles.ts
// Manejo del teclado.
// - Mantenidas: WASD (chasis del tanque) y flechas (torreta y elevación del cañón).
// - Pulsadas: Space (disparar), 1/2/3/F (fuerza), R (reiniciar), C (cámara), V (color), X (centrar torreta),
//   y las pruebas de la Fase 3: G (explosión), T (turbo), P (lluvia), B (vórtice), I (IA de drones).

export const teclado = {
  W: false,
  A: false,
  S: false,
  D: false,
  Izquierda: false,
  Derecha: false,
  Arriba: false,
  Abajo: false,
};

// Teclas presionadas desde el cuadro anterior (se vacía al final de cada cuadro).
const pulsadas = new Set<string>();

// Teclas que hacen scroll en el navegador y debemos bloquear mientras se juega.
const TECLAS_BLOQUEAR_SCROLL = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space',
]);

export function iniciarControles() {
  window.addEventListener('keydown', (e) => {
    // No interferir con atajos del navegador/sistema (Ctrl+R, Ctrl+C, Ctrl+V, etc.)
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (TECLAS_BLOQUEAR_SCROLL.has(e.code)) e.preventDefault();

    if (e.code === 'KeyW') teclado.W = true;
    if (e.code === 'KeyA') teclado.A = true;
    if (e.code === 'KeyS') teclado.S = true;
    if (e.code === 'KeyD') teclado.D = true;

    if (e.code === 'ArrowLeft') teclado.Izquierda = true;
    if (e.code === 'ArrowRight') teclado.Derecha = true;
    if (e.code === 'ArrowUp') teclado.Arriba = true;
    if (e.code === 'ArrowDown') teclado.Abajo = true;

    if (!e.repeat) pulsadas.add(e.code);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'KeyW') teclado.W = false;
    if (e.code === 'KeyA') teclado.A = false;
    if (e.code === 'KeyS') teclado.S = false;
    if (e.code === 'KeyD') teclado.D = false;

    if (e.code === 'ArrowLeft') teclado.Izquierda = false;
    if (e.code === 'ArrowRight') teclado.Derecha = false;
    if (e.code === 'ArrowUp') teclado.Arriba = false;
    if (e.code === 'ArrowDown') teclado.Abajo = false;
  });

  // Al cambiar de ventana, soltar todas las teclas para que no queden pegadas.
  window.addEventListener('blur', () => {
    teclado.W = teclado.A = teclado.S = teclado.D = false;
    teclado.Izquierda = teclado.Derecha = teclado.Arriba = teclado.Abajo = false;
    pulsadas.clear();
  });
}

export function sePresiono(code: string): boolean {
  return pulsadas.has(code);
}

export function finDeCuadro() {
  pulsadas.clear();
}