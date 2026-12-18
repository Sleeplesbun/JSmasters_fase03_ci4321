// src/steering.ts
// Steering behaviors cinemáticos (IA de juegos) para los drones objetivo:
// 1. Kinematic Wander: patrullaje autónomo suave sobre el mapa.
// 2. Kinematic Evade: evasión predictiva ante el tanque y los proyectiles en vuelo.
// 3. Kinematic Arrive: estabilización suave hacia la altitud de crucero.

import { vec3 } from 'gl-matrix';
import type { ReadonlyVec3 } from 'gl-matrix';
import { NodoEscena } from './arbol';
import { AABB, colisionEsferaAABB } from './colisiones';

export interface DronIA {
  posBase: [number, number, number];
  pos: [number, number, number];
  vel: vec3;
  anguloWander: number;
  orientacionY: number;
  vivo: boolean;
  nodo: NodoEscena;
}

export interface ContextoSteering {
  posTanque: ReadonlyVec3;
  posBala: ReadonlyVec3;
  velBala: ReadonlyVec3;
  balaActiva: boolean;
  radioDron: number;
  limiteArena: number;
  obstaculos: { activo: boolean; caja: AABB }[];
  iaActiva: boolean;
  reloj: number;
}

const vecDeseada = vec3.create();
const vecPrediccion = vec3.create();
const vecEmpuje = vec3.create();

// Perturbación binomial en [-1, 1] para giros naturales de Wander
function aleatorioBinomial(): number {
  return Math.random() - Math.random();
}

export function actualizarSteeringDrones(
  drones: DronIA[],
  ctx: ContextoSteering,
  dt: number,
): void {
  const VEL_PATRULLA = 4.2;
  const VEL_MAXIMA = 11.5;
  const GIRO_MAX_WANDER = 10;
  const RADIO_DETECCION_TANQUE = 15.0;
  const RADIO_DETECCION_BALA = 14.0;

  drones.forEach((dron, idx) => {
    if (!dron.vivo) return;

    // Modo estático opcional (alternable con tecla I durante la defensa)
    if (!ctx.iaActiva) {
      dron.pos[1] = dron.posBase[1] + Math.sin(ctx.reloj * 2.2 + idx * 1.7) * 0.4;
      dron.nodo.posicion[0] = dron.pos[0];
      dron.nodo.posicion[1] = dron.pos[1];
      dron.nodo.posicion[2] = dron.pos[2];
      dron.nodo.rotacion[1] = ctx.reloj * 1.2 + idx;
      return;
    }

    // ─── 1. KINEMATIC WANDER (patrullaje autónomo en XZ) ───
    dron.anguloWander += aleatorioBinomial() * GIRO_MAX_WANDER * dt;
    let vx = -Math.sin(dron.anguloWander) * VEL_PATRULLA;
    let vz = -Math.cos(dron.anguloWander) * VEL_PATRULLA;
    let evadiendo = false;

    // Contención suave dentro de los límites de la arena
    const margen = ctx.limiteArena - 6;
    if (Math.abs(dron.pos[0]) > margen || Math.abs(dron.pos[2]) > margen) {
      // El frente del dron es (-sin, -cos), así que el rumbo hacia el centro (-x, -z) es atan2(x, z)
      const angCentro = Math.atan2(dron.pos[0], dron.pos[2]);
      dron.anguloWander = angCentro;
      vx = -Math.sin(angCentro) * VEL_PATRULLA * 1.3;
      vz = -Math.cos(angCentro) * VEL_PATRULLA * 1.3;
    }

    // ─── 2. KINEMATIC EVADE (evasión del tanque y de proyectiles en vuelo) ───
    const dxTanque = dron.pos[0] - ctx.posTanque[0];
    const dzTanque = dron.pos[2] - ctx.posTanque[2];
    const distTanque = Math.hypot(dxTanque, dzTanque);

    if (distTanque < RADIO_DETECCION_TANQUE && distTanque > 0.001) {
      evadiendo = true;
      const urgencia = 1 - distTanque / RADIO_DETECCION_TANQUE;
      vx += (dxTanque / distTanque) * VEL_MAXIMA * urgencia;
      vz += (dzTanque / distTanque) * VEL_MAXIMA * urgencia;
    }

    if (ctx.balaActiva) {
      const distBala = vec3.distance(dron.pos, ctx.posBala);
      if (distBala < RADIO_DETECCION_BALA) {
        evadiendo = true;
        const rapidezBala = vec3.length(ctx.velBala);
        const tiempoPred = rapidezBala > 0.1 ? Math.min(0.6, distBala / rapidezBala) : 0.2;
        vec3.scaleAndAdd(vecPrediccion, ctx.posBala, ctx.velBala, tiempoPred);

        const ex = dron.pos[0] - vecPrediccion[0];
        const ez = dron.pos[2] - vecPrediccion[2];
        const lenE = Math.hypot(ex, ez);
        if (lenE > 0.001) {
          // 0.2: esquivan, pero un tiro bien apuntado puede acertar (con 1.4 eran casi imposibles)
          const factorEvasion = (1 - distBala / RADIO_DETECCION_BALA) * 0.2;
          vx += (ex / lenE) * VEL_MAXIMA * factorEvasion;
          vz += (ez / lenE) * VEL_MAXIMA * factorEvasion;
        }
      }
    }

    // ─── 3. KINEMATIC ARRIVE (control suave de altitud de crucero) ───
    const alturaObjetivo = dron.posBase[1] + Math.sin(ctx.reloj * 2.0 + idx * 1.9) * 0.55;
    const errorY = alturaObjetivo - dron.pos[1];
    const radioFrenadoY = 2.5;
    const factorArriveY = Math.min(1, Math.abs(errorY) / radioFrenadoY);
    const vy = Math.sign(errorY) * 4.5 * factorArriveY;

    // Suavizado cinemático de la velocidad
    vec3.set(vecDeseada, vx, vy, vz);
    const rapidez = vec3.length(vecDeseada);
    if (rapidez > VEL_MAXIMA) {
      vec3.scale(vecDeseada, vecDeseada, VEL_MAXIMA / rapidez);
    }
    vec3.lerp(dron.vel, dron.vel, vecDeseada, Math.min(1, dt * 5.0));

    // Integración de posición
    dron.pos[0] += dron.vel[0] * dt;
    dron.pos[1] += dron.vel[1] * dt;
    dron.pos[2] += dron.vel[2] * dt;

    // Evitar atravesar muros altos
    for (const obs of ctx.obstaculos) {
      if (!obs.activo) continue;
      if (colisionEsferaAABB(dron.pos, ctx.radioDron + 0.3, obs.caja)) {
        const cx = (obs.caja.minX + obs.caja.maxX) * 0.5;
        const cz = (obs.caja.minZ + obs.caja.maxZ) * 0.5;
        vec3.set(vecEmpuje, dron.pos[0] - cx, 0, dron.pos[2] - cz);
        const l = vec3.length(vecEmpuje);
        if (l > 0.001) {
          vec3.scale(vecEmpuje, vecEmpuje, 1 / l);
          dron.pos[0] += vecEmpuje[0] * 0.25;
          dron.pos[2] += vecEmpuje[2] * 0.25;
          dron.anguloWander = Math.atan2(-vecEmpuje[0], -vecEmpuje[2]);
        }
      }
    }

    // Orientar el dron hacia su vector de movimiento
    const velHoriz = Math.hypot(dron.vel[0], dron.vel[2]);
    if (velHoriz > 0.25) {
      dron.orientacionY = Math.atan2(-dron.vel[0], -dron.vel[2]);
      // Tras evadir, el patrullaje sigue en la dirección de escape. En patrullaje normal NO se
      // copia: la velocidad va suavizada y borraría casi todo el giro aleatorio de Wander.
      if (evadiendo) dron.anguloWander = dron.orientacionY;
    }

    dron.nodo.posicion[0] = dron.pos[0];
    dron.nodo.posicion[1] = dron.pos[1];
    dron.nodo.posicion[2] = dron.pos[2];
    dron.nodo.rotacion[1] = dron.orientacionY;
  });
}