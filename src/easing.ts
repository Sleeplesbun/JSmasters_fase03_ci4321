// src/easing.ts
// Interpolaciones no lineales implementadas únicamente con Math y gl-matrix.
// Basadas en columnas distintas de la tabla de tweens: Cubic, Elastic, Bounce y Back.

import { vec3 } from 'gl-matrix';
import type { ReadonlyVec3 } from 'gl-matrix';

export type CurvaEasing = (t: number) => number;

export function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

export function linear(t: number): number {
  return clamp01(t);
}

// Columna Cubic: desaceleración suave (transiciones de cámara y expansión de humo/ondas)
export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

// Columna Elastic: oscilación amortiguada (retroceso del cañón al disparar)
export function easeOutElastic(t: number): number {
  const x = clamp01(t);
  if (x === 0 || x === 1) return x;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
}

// Columna Bounce: rebote físico (respuesta táctil del HUD al anotar puntos)
export function easeOutBounce(t: number): number {
  let x = clamp01(t);
  const n1 = 7.5625;
  const d1 = 2.75;

  if (x < 1 / d1) {
    return n1 * x * x;
  } else if (x < 2 / d1) {
    x -= 1.5 / d1;
    return n1 * x * x + 0.75;
  } else if (x < 2.5 / d1) {
    x -= 2.25 / d1;
    return n1 * x * x + 0.9375;
  } else {
    x -= 2.625 / d1;
    return n1 * x * x + 0.984375;
  }
}

// Columna Back: ligero sobrepaso antes de estabilizarse (aparición de partículas de energía)
export function easeOutBack(t: number): number {
  const x = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

export function interpolarNumero(a: number, b: number, t: number, curva: CurvaEasing = linear): number {
  const k = curva(t);
  return a + (b - a) * k;
}

export function interpolarVec3(
  out: vec3,
  a: ReadonlyVec3,
  b: ReadonlyVec3,
  t: number,
  curva: CurvaEasing = easeInOutCubic,
): vec3 {
  return vec3.lerp(out, a, b, curva(t));
}