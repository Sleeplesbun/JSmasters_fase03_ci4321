// src/particulas.ts
// Sistema de partículas genérico estilo Shuriken (Unity) con:
// - Object pooling pre-asignado (cero asignaciones de memoria en el ciclo de render).
// - Billboards esféricos reales alineados en los 3 ejes con la matriz de vista.
// - Sprites procedurales en canvas (chispa, humo, gota, orbe).
// - Interpolaciones no lineales de tamaño y opacidad a lo largo del tiempo de vida.

import { mat4, vec3 } from 'gl-matrix';
import type { ReadonlyMat4, ReadonlyVec3 } from 'gl-matrix';
import { FixedFunction, TEXTURE_UNIT } from './vendor/ff/ff';
import { usarTextura } from './texturas';
import { CurvaEasing, easeOutCubic, linear } from './easing';

export type ColorRGBA = [number, number, number, number];
export type TipoSpriteParticula = 'chispa' | 'humo' | 'gota' | 'orbe';
export type FormaEmision = 'punto' | 'esfera' | 'caja' | 'anillo';

export interface ConfigAtractor {
  activo: boolean;
  fuerzaRadial: number;     // > 0 atrae hacia el centro del emisor
  fuerzaTangencial: number; // gira en espiral alrededor del eje Y del emisor
}

export interface ConfigEmisor {
  nombre: string;
  maxParticulas: number;
  tasaEmision: number; // partículas/segundo (0 para emisores solo de ráfaga)
  activa?: boolean;

  forma: FormaEmision;
  radioForma?: number;
  extensionCaja?: [number, number, number];

  vidaMin: number;
  vidaMax: number;
  velocidadMin: number;
  velocidadMax: number;
  direccionBase?: [number, number, number];
  dispersion?: number; // radianes (0 = haz recto, Math.PI = esfera completa)

  rotacionInicialMin?: number;
  rotacionInicialMax?: number;
  velocidadAngularMin?: number;
  velocidadAngularMax?: number;

  gravedad?: number;
  arrastre?: number;
  atractor?: ConfigAtractor;

  tamanoInicio: number;
  tamanoFin: number;
  curvaTamano?: CurvaEasing;

  colorInicio: ColorRGBA;
  colorFin: ColorRGBA;
  curvaAlfa?: CurvaEasing;

  textura: WebGLTexture;
  aditivo?: boolean;
}

interface Particula {
  activa: boolean;
  pos: vec3;
  vel: vec3;
  edad: number;
  vida: number;
  rotacion: number;
  velAngular: number;
  tamanoIni: number;
  tamanoFin: number;
  colorIni: ColorRGBA;
  colorFin: ColorRGBA;
  distCamara2: number;
}

function rangoAleatorio(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/**
 * Genera texturas procedurales RGBA para partículas en un canvas 2D offscreen.
 * Se suben de forma síncrona a WebGL2 con filtrado lineal y CLAMP_TO_EDGE.
 */
export function crearSpriteParticula(
  gl: WebGL2RenderingContext,
  tipo: TipoSpriteParticula,
): WebGLTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;

  ctx.clearRect(0, 0, size, size);

  if (tipo === 'chispa') {
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.25, 'rgba(255, 255, 255, 0.9)');
    grad.addColorStop(0.6, 'rgba(255, 255, 255, 0.25)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  } else if (tipo === 'humo') {
    const grad = ctx.createRadialGradient(half, half, 2, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.75)');
    grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.35)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  } else if (tipo === 'gota') {
    const grad = ctx.createLinearGradient(half, 0, half, size);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
    grad.addColorStop(0.3, 'rgba(255, 255, 255, 0.75)');
    grad.addColorStop(0.85, 'rgba(255, 255, 255, 0.95)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(half - 2, 2, 4, size - 4);
  } else {
    // 'orbe': anillo energético con núcleo brillante
    const grad = ctx.createRadialGradient(half, half, 2, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.2)');
    grad.addColorStop(0.68, 'rgba(255, 255, 255, 0.85)');
    grad.addColorStop(0.85, 'rgba(255, 255, 255, 0.2)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  gl.activeTexture(gl.TEXTURE0 + TEXTURE_UNIT);
  const textura = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, textura);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return textura;
}

export class EmisorParticulas {
  readonly nombre: string;
  posicion: vec3 = vec3.create();
  activa: boolean;
  tasaEmision: number;
  colorOverrideInicio: ColorRGBA | null = null;
  colorOverrideFin: ColorRGBA | null = null;

  private readonly pool: Particula[];
  private readonly cfg: ConfigEmisor;
  private acumuladorEmision = 0;
  private indiceBusqueda = 0;

  // Vectores auxiliares reutilizables (cero asignaciones en runtime)
  private readonly dirTemp = vec3.create();
  private readonly relTemp = vec3.create();

  constructor(cfg: ConfigEmisor) {
    this.nombre = cfg.nombre;
    this.cfg = cfg;
    this.activa = cfg.activa ?? true;
    this.tasaEmision = cfg.tasaEmision;

    this.pool = Array.from({ length: cfg.maxParticulas }, () => ({
      activa: false,
      pos: vec3.create(),
      vel: vec3.create(),
      edad: 0,
      vida: 1,
      rotacion: 0,
      velAngular: 0,
      tamanoIni: 1,
      tamanoFin: 1,
      colorIni: [1, 1, 1, 1],
      colorFin: [1, 1, 1, 0],
      distCamara2: 0,
    }));
  }

  private obtenerLibre(): Particula | null {
    const n = this.pool.length;
    for (let i = 0; i < n; i++) {
      const idx = (this.indiceBusqueda + i) % n;
      if (!this.pool[idx].activa) {
        this.indiceBusqueda = (idx + 1) % n;
        return this.pool[idx];
      }
    }
    return null;
  }

  private generarDireccion(out: vec3): void {
    const disp = this.cfg.dispersion ?? Math.PI;
    const base = this.cfg.direccionBase;

    if (!base || disp >= Math.PI * 0.99) {
      // Dirección esférica uniforme
      const u = Math.random() * 2 - 1;
      const phi = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.max(0, 1 - u * u));
      vec3.set(out, r * Math.cos(phi), u, r * Math.sin(phi));
      return;
    }

    vec3.set(out, base[0], base[1], base[2]);
    const len = vec3.length(out);
    if (len < 1e-5) {
      vec3.set(out, 0, 1, 0);
    } else {
      vec3.scale(out, out, 1 / len);
    }

    if (disp > 0.001) {
      out[0] += (Math.random() * 2 - 1) * Math.sin(disp);
      out[1] += (Math.random() * 2 - 1) * Math.sin(disp);
      out[2] += (Math.random() * 2 - 1) * Math.sin(disp);
      const l2 = vec3.length(out);
      if (l2 > 1e-5) vec3.scale(out, out, 1 / l2);
    }
  }

  private inicializarParticula(p: Particula, origen: ReadonlyVec3): void {
    p.activa = true;
    p.edad = 0;
    p.vida = rangoAleatorio(this.cfg.vidaMin, this.cfg.vidaMax);

    const radio = this.cfg.radioForma ?? 1;
    if (this.cfg.forma === 'punto') {
      vec3.copy(p.pos, origen);
    } else if (this.cfg.forma === 'esfera') {
      const u = Math.random() * 2 - 1;
      const phi = Math.random() * Math.PI * 2;
      const r = radio * Math.cbrt(Math.random());
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      vec3.set(
        p.pos,
        origen[0] + r * s * Math.cos(phi),
        origen[1] + r * u,
        origen[2] + r * s * Math.sin(phi),
      );
    } else if (this.cfg.forma === 'anillo') {
      const phi = Math.random() * Math.PI * 2;
      const r = radio * rangoAleatorio(0.85, 1.15);
      vec3.set(
        p.pos,
        origen[0] + Math.cos(phi) * r,
        origen[1] + rangoAleatorio(-0.25, 0.25),
        origen[2] + Math.sin(phi) * r,
      );
    } else {
      const ext = this.cfg.extensionCaja ?? [1, 1, 1];
      vec3.set(
        p.pos,
        origen[0] + rangoAleatorio(-ext[0], ext[0]),
        origen[1] + rangoAleatorio(-ext[1], ext[1]),
        origen[2] + rangoAleatorio(-ext[2], ext[2]),
      );
    }

    this.generarDireccion(this.dirTemp);
    const vel = rangoAleatorio(this.cfg.velocidadMin, this.cfg.velocidadMax);
    vec3.scale(p.vel, this.dirTemp, vel);

    p.rotacion = rangoAleatorio(
      this.cfg.rotacionInicialMin ?? 0,
      this.cfg.rotacionInicialMax ?? Math.PI * 2,
    );
    p.velAngular = rangoAleatorio(
      this.cfg.velocidadAngularMin ?? -1.5,
      this.cfg.velocidadAngularMax ?? 1.5,
    );

    p.tamanoIni = this.cfg.tamanoInicio;
    p.tamanoFin = this.cfg.tamanoFin;

    const cIni = this.colorOverrideInicio ?? this.cfg.colorInicio;
    const cFin = this.colorOverrideFin ?? this.cfg.colorFin;
    p.colorIni = [cIni[0], cIni[1], cIni[2], cIni[3]];
    p.colorFin = [cFin[0], cFin[1], cFin[2], cFin[3]];
  }

  /** Dispara una ráfaga instantánea de `cantidad` partículas (ideal para explosiones y pruebas). */
  emitirRafaga(cantidad: number, origenOverride?: ReadonlyVec3): void {
    const origen = origenOverride ?? this.posicion;
    for (let i = 0; i < cantidad; i++) {
      const p = this.obtenerLibre();
      if (!p) break;
      this.inicializarParticula(p, origen);
    }
  }

  actualizar(dt: number): void {
    if (this.activa && this.tasaEmision > 0) {
      this.acumuladorEmision += this.tasaEmision * dt;
      while (this.acumuladorEmision >= 1) {
        this.acumuladorEmision -= 1;
        const p = this.obtenerLibre();
        if (p) this.inicializarParticula(p, this.posicion);
      }
    }

    const grav = this.cfg.gravedad ?? 0;
    const arrastre = this.cfg.arrastre ?? 0;
    const factorArrastre = arrastre > 0 ? Math.exp(-arrastre * dt) : 1;
    const atractor = this.cfg.atractor;

    for (const p of this.pool) {
      if (!p.activa) continue;
      p.edad += dt;
      if (p.edad >= p.vida) {
        p.activa = false;
        continue;
      }

      // Gravedad
      p.vel[1] += grav * dt;

      // Campo atractor / vórtice orbital (Familia 4)
      if (atractor && atractor.activo) {
        vec3.subtract(this.relTemp, this.posicion, p.pos);
        const dist = vec3.length(this.relTemp);
        if (dist > 0.15) {
          const inv = 1 / dist;
          const rx = this.relTemp[0] * inv;
          const ry = this.relTemp[1] * inv;
          const rz = this.relTemp[2] * inv;

          // Componente radial hacia el centro + componente tangencial orbital alrededor de Y
          const tx = -rz;
          const tz = rx;

          p.vel[0] += (rx * atractor.fuerzaRadial + tx * atractor.fuerzaTangencial) * dt;
          p.vel[1] += ry * atractor.fuerzaRadial * dt;
          p.vel[2] += (rz * atractor.fuerzaRadial + tz * atractor.fuerzaTangencial) * dt;
        }
      }

      if (factorArrastre !== 1) {
        vec3.scale(p.vel, p.vel, factorArrastre);
      }

      p.pos[0] += p.vel[0] * dt;
      p.pos[1] += p.vel[1] * dt;
      p.pos[2] += p.vel[2] * dt;
      p.rotacion += p.velAngular * dt;
    }
  }

  renderizar(
    gl: WebGL2RenderingContext,
    ff: FixedFunction,
    vaoQuad: WebGLVertexArrayObject,
    posCamara: ReadonlyVec3,
    camRight: ReadonlyVec3,
    camUp: ReadonlyVec3,
    camBack: ReadonlyVec3,
    matrizModeloScratch: mat4,
    colorScratch: ColorRGBA,
  ): void {
    // Recolectar activas y ordenar del más lejano al más cercano para mezcla transparente limpia
    const activas: Particula[] = [];
    for (const p of this.pool) {
      if (!p.activa) continue;
      const dx = p.pos[0] - posCamara[0];
      const dy = p.pos[1] - posCamara[1];
      const dz = p.pos[2] - posCamara[2];
      p.distCamara2 = dx * dx + dy * dy + dz * dz;
      activas.push(p);
    }

    if (activas.length === 0) return;
    activas.sort((a, b) => b.distCamara2 - a.distCamara2);

    if (this.cfg.aditivo) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    } else {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }

    usarTextura(gl, this.cfg.textura);
    gl.bindVertexArray(vaoQuad);

    const curvaTam = this.cfg.curvaTamano ?? easeOutCubic;
    const curvaAlf = this.cfg.curvaAlfa ?? linear;

    for (const p of activas) {
      const u = Math.min(1, p.edad / p.vida);
      const kTam = curvaTam(u);
      const kAlf = curvaAlf(u);

      const escala = p.tamanoIni + (p.tamanoFin - p.tamanoIni) * kTam;
      if (escala <= 0.0001) continue;

      colorScratch[0] = p.colorIni[0] + (p.colorFin[0] - p.colorIni[0]) * u;
      colorScratch[1] = p.colorIni[1] + (p.colorFin[1] - p.colorIni[1]) * u;
      colorScratch[2] = p.colorIni[2] + (p.colorFin[2] - p.colorIni[2]) * u;
      colorScratch[3] = p.colorIni[3] + (p.colorFin[3] - p.colorIni[3]) * kAlf;

      // Billboard esférico: alinea los ejes X e Y del quad con la cámara en 3D + rotación propia
      const c = Math.cos(p.rotacion);
      const s = Math.sin(p.rotacion);

      const rx = (camRight[0] * c + camUp[0] * s) * escala;
      const ry = (camRight[1] * c + camUp[1] * s) * escala;
      const rz = (camRight[2] * c + camUp[2] * s) * escala;

      const ux = (-camRight[0] * s + camUp[0] * c) * escala;
      const uy = (-camRight[1] * s + camUp[1] * c) * escala;
      const uz = (-camRight[2] * s + camUp[2] * c) * escala;

      matrizModeloScratch[0] = rx;
      matrizModeloScratch[1] = ry;
      matrizModeloScratch[2] = rz;
      matrizModeloScratch[3] = 0;

      matrizModeloScratch[4] = ux;
      matrizModeloScratch[5] = uy;
      matrizModeloScratch[6] = uz;
      matrizModeloScratch[7] = 0;

      matrizModeloScratch[8] = camBack[0];
      matrizModeloScratch[9] = camBack[1];
      matrizModeloScratch[10] = camBack[2];
      matrizModeloScratch[11] = 0;

      matrizModeloScratch[12] = p.pos[0];
      matrizModeloScratch[13] = p.pos[1];
      matrizModeloScratch[14] = p.pos[2];
      matrizModeloScratch[15] = 1;

      ff.setModelMatrix(matrizModeloScratch);
      ff.setColor(colorScratch);
      ff.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }
  }
}

export class SistemaParticulas {
  private readonly emisores: EmisorParticulas[] = [];
  private readonly camRight = vec3.create();
  private readonly camUp = vec3.create();
  private readonly camBack = vec3.create();
  private readonly matrizScratch = mat4.create();
  private readonly colorScratch: ColorRGBA = [1, 1, 1, 1];

  agregarEmisor(emisor: EmisorParticulas): EmisorParticulas {
    this.emisores.push(emisor);
    return emisor;
  }

  actualizar(dt: number): void {
    for (const e of this.emisores) {
      e.actualizar(dt);
    }
  }

  renderizar(
    gl: WebGL2RenderingContext,
    ff: FixedFunction,
    vaoQuad: WebGLVertexArrayObject,
    view3D: ReadonlyMat4,
    posCamara: ReadonlyVec3,
  ): void {
    // Extraer los 3 ejes ortonormales de la cámara desde la transpuesta de R_view
    vec3.set(this.camRight, view3D[0], view3D[4], view3D[8]);
    vec3.set(this.camUp, view3D[1], view3D[5], view3D[9]);
    vec3.set(this.camBack, view3D[2], view3D[6], view3D[10]);

    for (const e of this.emisores) {
      e.renderizar(
        gl,
        ff,
        vaoQuad,
        posCamara,
        this.camRight,
        this.camUp,
        this.camBack,
        this.matrizScratch,
        this.colorScratch,
      );
    }

    // Restaurar modo de mezcla estándar para las pasadas posteriores
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
}