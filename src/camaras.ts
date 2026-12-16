// src/camaras.ts
// Gestión de las 3 cámaras del juego: Tercera Persona, Cenital (GTA I) y Primera Persona (cañón),
// con transición no lineal (easeInOutCubic) al alternar vistas.

import { mat4, vec3 } from 'gl-matrix';
import { interpolarVec3, easeInOutCubic } from './easing';

export type TipoCamara = 'TERCERA_PERSONA' | 'CENITAL' | 'PRIMERA_PERSONA';

export const ORDEN_CAMARAS: TipoCamara[] = [
  'TERCERA_PERSONA',
  'CENITAL',
  'PRIMERA_PERSONA',
];

export const NOMBRE_CAMARA: Record<TipoCamara, string> = {
  TERCERA_PERSONA: 'CAM: 3RA PERSONA',
  CENITAL: 'CAM: CENITAL',
  PRIMERA_PERSONA: 'CAM: 1RA PERSONA',
};

export interface EstadoTanqueCamara {
  x: number;
  y: number;
  z: number;
  anguloCuerpo: number;
}

export function siguienteCamara(actual: TipoCamara): TipoCamara {
  const idx = ORDEN_CAMARAS.indexOf(actual);
  return ORDEN_CAMARAS[(idx + 1) % ORDEN_CAMARAS.length];
}

// Estado interno para interpolar suavemente al cambiar de cámara
let tipoAnterior: TipoCamara | null = null;
let progresoTransicion = 1;
const DURACION_TRANSICION = 0.5;

const eyeOrigen = vec3.create();
const targetOrigen = vec3.create();
const upOrigen = vec3.fromValues(0, 1, 0);

const eyeObjetivo = vec3.create();
const targetObjetivo = vec3.create();
const upObjetivo = vec3.fromValues(0, 1, 0);

const targetActual = vec3.create();
const upActual = vec3.fromValues(0, 1, 0);
const forwardTemp = vec3.create();
const crossTemp = vec3.create();

function calcularPoseObjetivo(
  tipo: TipoCamara,
  tanque: EstadoTanqueCamara,
  matrizPuntaCanon: mat4,
  outEye: vec3,
  outTarget: vec3,
  outUp: vec3,
): void {
  if (tipo === 'TERCERA_PERSONA') {
    const distAtras = 14;
    const altura = 7;

    vec3.set(
      outEye,
      tanque.x + Math.sin(tanque.anguloCuerpo) * distAtras,
      Math.max(2, tanque.y + altura),
      tanque.z + Math.cos(tanque.anguloCuerpo) * distAtras,
    );

    vec3.set(
      outTarget,
      tanque.x - Math.sin(tanque.anguloCuerpo) * 4,
      tanque.y + 1.8,
      tanque.z - Math.cos(tanque.anguloCuerpo) * 4,
    );
    vec3.set(outUp, 0, 1, 0);
  } else if (tipo === 'CENITAL') {
    vec3.set(outEye, tanque.x, Math.max(20, tanque.y + 38), tanque.z);
    vec3.set(outTarget, tanque.x, tanque.y, tanque.z);
    vec3.set(outUp, 0, 0, -1);
  } else {
    mat4.getTranslation(outEye, matrizPuntaCanon);

    const forward = vec3.fromValues(
      -matrizPuntaCanon[8],
      -matrizPuntaCanon[9],
      -matrizPuntaCanon[10],
    );
    vec3.normalize(forward, forward);

    vec3.set(outUp, matrizPuntaCanon[4], matrizPuntaCanon[5], matrizPuntaCanon[6]);
    vec3.normalize(outUp, outUp);

    vec3.scaleAndAdd(outTarget, outEye, forward, 10);
  }
}

export function calcularVistaCamara(
  tipo: TipoCamara,
  tanque: EstadoTanqueCamara,
  matrizPuntaCanon: mat4,
  outView: mat4,
  outPosicion: vec3,
  dt = 0.016,
): void {
  calcularPoseObjetivo(tipo, tanque, matrizPuntaCanon, eyeObjetivo, targetObjetivo, upObjetivo);

  if (tipoAnterior === null) {
    tipoAnterior = tipo;
    vec3.copy(outPosicion, eyeObjetivo);
    vec3.copy(targetActual, targetObjetivo);
    vec3.copy(upActual, upObjetivo);
  } else if (tipo !== tipoAnterior) {
    vec3.copy(eyeOrigen, outPosicion);
    vec3.copy(targetOrigen, targetActual);
    vec3.copy(upOrigen, upActual);
    tipoAnterior = tipo;
    progresoTransicion = 0;
  }

  if (progresoTransicion < 1) {
    progresoTransicion = Math.min(1, progresoTransicion + dt / DURACION_TRANSICION);
    interpolarVec3(outPosicion, eyeOrigen, eyeObjetivo, progresoTransicion, easeInOutCubic);
    interpolarVec3(targetActual, targetOrigen, targetObjetivo, progresoTransicion, easeInOutCubic);
    interpolarVec3(upActual, upOrigen, upObjetivo, progresoTransicion, easeInOutCubic);

    if (vec3.length(upActual) < 1e-4) {
      vec3.set(upActual, 0, 1, 0);
    } else {
      vec3.normalize(upActual, upActual);
    }
  } else {
    vec3.copy(outPosicion, eyeObjetivo);
    vec3.copy(targetActual, targetObjetivo);
    vec3.copy(upActual, upObjetivo);
  }

  // Protección contra colinealidad entre forward y up durante transiciones
  vec3.subtract(forwardTemp, targetActual, outPosicion);
  if (vec3.length(forwardTemp) < 1e-4) {
    vec3.add(targetActual, outPosicion, [0, 0, -1]);
  }
  vec3.cross(crossTemp, forwardTemp, upActual);
  if (vec3.length(crossTemp) < 1e-4) {
    vec3.set(upActual, 0, 0, -1);
  }

  mat4.lookAt(outView, outPosicion, targetActual, upActual);
}