// src/particulas.ts
// Sistema de partículas genérico estilo Shuriken (Unity) con:
// - Object pooling: las partículas se crean una sola vez y se reutilizan.
// - Billboards esféricos reales alineados con la matriz de vista.
// - Dibujo por lotes: todas las partículas van en un solo buffer dinámico.
// - Sprites procedurales en un atlas (chispa, humo, gota, orbe).
// - Interpolaciones no lineales de tamaño y opacidad a lo largo del tiempo de vida.

import { mat4, vec3 } from 'gl-matrix';
import type { ReadonlyMat4, ReadonlyVec3 } from 'gl-matrix';
import { ATTRIB, FixedFunction, TEXTURE_UNIT } from './vendor/ff/ff';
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
  // true: reparte las partículas entre la posición anterior del emisor y la actual, para que
  // un emisor rápido deje una estela continua y no grupos separados en cada cuadro
  interpolarMovimiento?: boolean;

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

  sprite: TipoSpriteParticula;
  aditivo?: boolean;
}

interface Particula {
  readonly cfg: ConfigEmisor;
  activa: boolean;
  pos: vec3;
  vel: vec3;
  edad: number;
  vida: number;
  rotacion: number;
  velAngular: number;
  colorIni: ColorRGBA;
  colorFin: ColorRGBA;
  escalaTamano: number;
  distCamara2: number;
}

function rangoAleatorio(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

// ─── Atlas de sprites ───────────────────────────────────────────────
// Los 4 sprites comparten una sola textura de 2×2 celdas. Así todas las partículas se pueden
// dibujar juntas sin cambiar de textura entre un emisor y otro.
const TAMANO_CELDA = 64;
const CELDA_SPRITE: Record<TipoSpriteParticula, [number, number]> = {
  chispa: [0, 0],
  humo: [1, 0],
  gota: [0, 1],
  orbe: [1, 1],
};

/** Dibuja un sprite blanco en el canvas, dentro del cuadro que empieza en (x0, y0). */
function dibujarSprite(ctx: CanvasRenderingContext2D, tipo: TipoSpriteParticula, x0: number, y0: number): void {
  const size = TAMANO_CELDA;
  const half = size / 2;
  const cx = x0 + half;
  const cy = y0 + half;

  if (tipo === 'gota') {
    const grad = ctx.createLinearGradient(cx, y0, cx, y0 + size);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
    grad.addColorStop(0.3, 'rgba(255, 255, 255, 0.75)');
    grad.addColorStop(0.85, 'rgba(255, 255, 255, 0.95)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 2, y0 + 2, 4, size - 4);
    return;
  }

  const grad = ctx.createRadialGradient(cx, cy, tipo === 'chispa' ? 0 : 2, cx, cy, half);
  if (tipo === 'chispa') {
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.25, 'rgba(255, 255, 255, 0.9)');
    grad.addColorStop(0.6, 'rgba(255, 255, 255, 0.25)');
  } else if (tipo === 'humo') {
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.75)');
    grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.35)');
  } else {
    // 'orbe': anillo energético con núcleo brillante
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.2)');
    grad.addColorStop(0.68, 'rgba(255, 255, 255, 0.85)');
    grad.addColorStop(0.85, 'rgba(255, 255, 255, 0.2)');
  }
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(x0, y0, size, size);
}

/**
 * Genera el atlas en un canvas 2D y lo sube a la GPU con alfa premultiplicado
 * (rgb ya multiplicado por alfa), que es lo que necesita la mezcla de SistemaParticulas.
 */
function crearAtlasSprites(gl: WebGL2RenderingContext): WebGLTexture {
  const canvas = document.createElement('canvas');
  canvas.width = TAMANO_CELDA * 2;
  canvas.height = TAMANO_CELDA * 2;
  const ctx = canvas.getContext('2d')!;
  for (const tipo of Object.keys(CELDA_SPRITE) as TipoSpriteParticula[]) {
    const [col, fila] = CELDA_SPRITE[tipo];
    dibujarSprite(ctx, tipo, col * TAMANO_CELDA, fila * TAMANO_CELDA);
  }

  gl.activeTexture(gl.TEXTURE0 + TEXTURE_UNIT);
  const textura = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, textura);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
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
  // Reemplaza a cfg.direccionBase en emisores que giran (p. ej. los propulsores del tanque)
  direccionOverride: vec3 | null = null;
  // Multiplicadores para las partículas nuevas: permiten intensificar un efecto (p. ej. el turbo)
  escalaVelocidad = 1;
  escalaTamano = 1;

  private readonly pool: Particula[];
  private readonly cfg: ConfigEmisor;
  private acumuladorEmision = 0;
  private indiceBusqueda = 0;

  private readonly posAnterior = vec3.create();

  // Vectores auxiliares reutilizables
  private readonly origenTemp = vec3.create();
  private readonly dirTemp = vec3.create();
  private readonly relTemp = vec3.create();

  constructor(cfg: ConfigEmisor) {
    this.nombre = cfg.nombre;
    this.cfg = cfg;
    this.activa = cfg.activa ?? true;
    this.tasaEmision = cfg.tasaEmision;

    this.pool = Array.from({ length: cfg.maxParticulas }, () => ({
      cfg,
      activa: false,
      pos: vec3.create(),
      vel: vec3.create(),
      edad: 0,
      vida: 1,
      rotacion: 0,
      velAngular: 0,
      colorIni: [1, 1, 1, 1],
      colorFin: [1, 1, 1, 0],
      escalaTamano: 1,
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
    const base = this.direccionOverride ?? this.cfg.direccionBase;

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
    vec3.scale(p.vel, this.dirTemp, vel * this.escalaVelocidad);
    p.escalaTamano = this.escalaTamano;

    p.rotacion = rangoAleatorio(
      this.cfg.rotacionInicialMin ?? 0,
      this.cfg.rotacionInicialMax ?? Math.PI * 2,
    );
    p.velAngular = rangoAleatorio(
      this.cfg.velocidadAngularMin ?? -1.5,
      this.cfg.velocidadAngularMax ?? 1.5,
    );

    const cIni = this.colorOverrideInicio ?? this.cfg.colorInicio;
    const cFin = this.colorOverrideFin ?? this.cfg.colorFin;
    for (let i = 0; i < 4; i++) {
      p.colorIni[i] = cIni[i];
      p.colorFin[i] = cFin[i];
    }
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

  /** Mueve el emisor sin dejar estela entre su posición anterior y la nueva. */
  reubicar(posicion: ReadonlyVec3): void {
    vec3.copy(this.posicion, posicion);
    vec3.copy(this.posAnterior, posicion);
  }

  actualizar(dt: number): void {
    if (this.activa && this.tasaEmision > 0) {
      this.acumuladorEmision += this.tasaEmision * dt;
      const total = Math.floor(this.acumuladorEmision);
      this.acumuladorEmision -= total;
      for (let i = 1; i <= total; i++) {
        const p = this.obtenerLibre();
        if (!p) break;
        if (this.cfg.interpolarMovimiento) {
          vec3.lerp(this.origenTemp, this.posAnterior, this.posicion, i / total);
          this.inicializarParticula(p, this.origenTemp);
        } else {
          this.inicializarParticula(p, this.posicion);
        }
      }
    }
    vec3.copy(this.posAnterior, this.posicion);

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

  /** Agrega a `lista` las partículas vivas, con su distancia horizontal a la cámara. */
  recolectar(lista: Particula[], posCamara: ReadonlyVec3): void {
    for (const p of this.pool) {
      if (!p.activa) continue;
      const dx = p.pos[0] - posCamara[0];
      const dz = p.pos[2] - posCamara[2];
      p.distCamara2 = dx * dx + dz * dz;
      lista.push(p);
    }
  }
}

// Vértice intercalado: posición (3) + UV (2) + color RGBA (4), todo en floats
const FLOATS_POR_VERTICE = 9;
const BYTES_POR_VERTICE = FLOATS_POR_VERTICE * 4;
const VERTICES_POR_PARTICULA = 4;
const INDICES_POR_PARTICULA = 6;
// Esquinas del quad en el mismo orden que buildQuad
const ESQUINAS: [number, number][] = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
const MATRIZ_IDENTIDAD = mat4.create();

function masLejanaPrimero(a: Particula, b: Particula): number {
  return b.distCamara2 - a.distCamara2;
}

/**
 * Administra los emisores y los dibuja por lotes: en cada cuadro, todas las partículas vivas se
 * escriben en un único buffer dinámico y se dibujan con muy pocos draw calls.
 *
 * Mezcla: gl.blendFunc(ONE, ONE_MINUS_SRC_ALPHA) con colores premultiplicados por su alfa.
 *   resultado = rgb·a + fondo·(1 − alfaSalida)
 * Con alfaSalida = a es transparencia normal; con alfaSalida = 0 es mezcla aditiva. Así los dos
 * tipos de partículas conviven en el mismo lote sin cambiar el estado de WebGL.
 */
export class SistemaParticulas {
  private readonly emisores: EmisorParticulas[] = [];
  private readonly atlas: WebGLTexture;
  private readonly vao: WebGLVertexArrayObject;
  private readonly bufferVertices: WebGLBuffer;
  private readonly datos: Float32Array;

  // Partículas vivas del cuadro, de la más lejana a la más cercana (el arreglo se reutiliza)
  private readonly vivas: Particula[] = [];
  private siguiente = 0; // primera partícula de `vivas` que aún no se ha dibujado en este cuadro

  constructor(gl: WebGL2RenderingContext, private readonly capacidad = 2000) {
    this.atlas = crearAtlasSprites(gl);
    this.datos = new Float32Array(capacidad * VERTICES_POR_PARTICULA * FLOATS_POR_VERTICE);

    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);

    this.bufferVertices = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufferVertices);
    gl.bufferData(gl.ARRAY_BUFFER, this.datos.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(ATTRIB.POSITION);
    gl.vertexAttribPointer(ATTRIB.POSITION, 3, gl.FLOAT, false, BYTES_POR_VERTICE, 0);
    gl.enableVertexAttribArray(ATTRIB.UV);
    gl.vertexAttribPointer(ATTRIB.UV, 2, gl.FLOAT, false, BYTES_POR_VERTICE, 3 * 4);
    gl.enableVertexAttribArray(ATTRIB.COLOR);
    gl.vertexAttribPointer(ATTRIB.COLOR, 4, gl.FLOAT, false, BYTES_POR_VERTICE, 5 * 4);

    // Los índices nunca cambian: dos triángulos por partícula
    const indices = new Uint16Array(capacidad * INDICES_POR_PARTICULA);
    for (let i = 0; i < capacidad; i++) {
      const v = i * VERTICES_POR_PARTICULA;
      indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i * INDICES_POR_PARTICULA);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()!);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  agregarEmisor(emisor: EmisorParticulas): EmisorParticulas {
    this.emisores.push(emisor);
    return emisor;
  }

  actualizar(dt: number): void {
    for (const e of this.emisores) {
      e.actualizar(dt);
    }
  }

  /**
   * Primer paso del dibujo: junta las partículas vivas, las ordena de lejos a cerca, arma sus
   * billboards y sube todo a la GPU en una sola operación.
   */
  preparar(gl: WebGL2RenderingContext, view3D: ReadonlyMat4, posCamara: ReadonlyVec3): void {
    this.vivas.length = 0;
    this.siguiente = 0;
    for (const e of this.emisores) e.recolectar(this.vivas, posCamara);
    this.vivas.sort(masLejanaPrimero);
    if (this.vivas.length > this.capacidad) this.vivas.length = this.capacidad;
    if (this.vivas.length === 0) return;

    for (let i = 0; i < this.vivas.length; i++) this.escribirBillboard(this.vivas[i], i, view3D);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.bufferVertices);
    gl.bufferSubData(
      gl.ARRAY_BUFFER, 0, this.datos, 0,
      this.vivas.length * VERTICES_POR_PARTICULA * FLOATS_POR_VERTICE,
    );
  }

  /**
   * Billboard esférico: el quad se arma sobre los ejes X (derecha) e Y (arriba) de la cámara, que
   * son las dos primeras filas de la matriz de vista, y por eso siempre la mira de frente.
   * Luego se suma la rotación propia de la partícula dentro de ese plano.
   */
  private escribirBillboard(p: Particula, indice: number, view: ReadonlyMat4): void {
    const cfg = p.cfg;
    const u = Math.min(1, p.edad / p.vida);
    const kTam = (cfg.curvaTamano ?? easeOutCubic)(u);
    const kAlfa = (cfg.curvaAlfa ?? linear)(u);

    const tamano = cfg.tamanoInicio + (cfg.tamanoFin - cfg.tamanoInicio) * kTam;
    const escala = Math.max(0, tamano * p.escalaTamano);
    const c = Math.cos(p.rotacion) * escala;
    const s = Math.sin(p.rotacion) * escala;

    // derecha = (view[0], view[4], view[8]), arriba = (view[1], view[5], view[9])
    const rx = view[0] * c + view[1] * s;
    const ry = view[4] * c + view[5] * s;
    const rz = view[8] * c + view[9] * s;
    const ux = view[1] * c - view[0] * s;
    const uy = view[5] * c - view[4] * s;
    const uz = view[9] * c - view[8] * s;

    // Color premultiplicado; el alfa de salida decide entre mezcla normal y aditiva
    const alfa = p.colorIni[3] + (p.colorFin[3] - p.colorIni[3]) * kAlfa;
    const r = (p.colorIni[0] + (p.colorFin[0] - p.colorIni[0]) * u) * alfa;
    const g = (p.colorIni[1] + (p.colorFin[1] - p.colorIni[1]) * u) * alfa;
    const b = (p.colorIni[2] + (p.colorFin[2] - p.colorIni[2]) * u) * alfa;
    const alfaSalida = cfg.aditivo ? 0 : alfa;

    // La textura se sube volteada: la fila 0 del canvas (arriba) queda en la mitad superior de v
    const [col, fila] = CELDA_SPRITE[cfg.sprite];
    const u0 = col * 0.5;
    const v0 = (1 - fila) * 0.5;

    let k = indice * VERTICES_POR_PARTICULA * FLOATS_POR_VERTICE;
    const d = this.datos;
    for (const [ex, ey] of ESQUINAS) {
      d[k++] = p.pos[0] + rx * ex + ux * ey;
      d[k++] = p.pos[1] + ry * ex + uy * ey;
      d[k++] = p.pos[2] + rz * ex + uz * ey;
      d[k++] = u0 + (ex + 0.5) * 0.5;
      d[k++] = v0 + (ey + 0.5) * 0.5;
      d[k++] = r;
      d[k++] = g;
      d[k++] = b;
      d[k++] = alfaSalida;
    }
  }

  /**
   * Dibuja, en un solo draw call, las partículas pendientes que están más lejos que
   * `distancia2` (distancia horizontal a la cámara, al cuadrado). Permite intercalarlas con las
   * palmeras en orden de lejos a cerca. Con -1 dibuja todas las que falten.
   */
  dibujarMasLejanas(gl: WebGL2RenderingContext, ff: FixedFunction, distancia2: number): void {
    const inicio = this.siguiente;
    let fin = inicio;
    while (fin < this.vivas.length && this.vivas[fin].distCamara2 > distancia2) fin++;
    if (fin === inicio) return;
    this.siguiente = fin;

    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    usarTextura(gl, this.atlas);
    ff.setModelMatrix(MATRIZ_IDENTIDAD); // los vértices ya están en coordenadas del mundo
    gl.bindVertexArray(this.vao);
    ff.drawElements(
      gl.TRIANGLES,
      (fin - inicio) * INDICES_POR_PARTICULA,
      gl.UNSIGNED_SHORT,
      inicio * INDICES_POR_PARTICULA * 2, // bytes: cada índice ocupa 2
    );
    // Se restaura la mezcla estándar para lo que se dibuje después
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }
}
